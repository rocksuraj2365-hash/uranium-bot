const fs = require('fs');
const path = require('path');
const { normalizeRemotePayload } = require('./db-state');
const createWriteQueue = require('./write-queue');
const dir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const file = path.join(dir, 'db.json');
const sqliteFile = path.join(dir, 'state.sqlite');
const defaults = { guilds: {}, schedules: [], nextSchedule: 1 };
let data = { ...defaults };
try {
  fs.mkdirSync(dir, { recursive: true });
  data = { ...defaults, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
} catch { /* first run */ }

let timer = null;
let sql = null;
let sqlite = null;
const simulatorMode = () => process.env.URANIUM_SIMULATOR_DB === '1';
let dirtyVersion = 0;
let savedVersion = 0;
const enqueueWrite = createWriteQueue();

function hasState(value) {
  return !!value && (Object.keys(value.guilds || {}).length > 0 || (value.schedules || []).length > 0 || Number(value.nextSchedule || 1) > 1);
}

async function writeLocal(snapshot) {
  fs.mkdirSync(dir, { recursive: true });
  const temp = file + '.tmp';
  const content = JSON.stringify(snapshot);
  fs.writeFileSync(temp, content, { mode: 0o600 });
  // Rename is atomic on the same filesystem, so a crash cannot leave half a JSON file.
  fs.renameSync(temp, file);
}

function openSqlite() {
  fs.mkdirSync(dir, { recursive: true });
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(sqliteFile);
  try { db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;'); } catch { /* defaults are safe */ }
  db.exec(`CREATE TABLE IF NOT EXISTS state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    payload TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`);
  return db;
}

function writeSqliteSync(snapshot) {
  if (!sqlite) return false;
  sqlite.prepare(`INSERT INTO state (id, payload, updated_at) VALUES (1, ?, ?)
    ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`)
    .run(JSON.stringify(snapshot), Date.now());
  return true;
}

async function writeRemote(snapshot) {
  if (!sql) return false;
  // Use Postgres.js's typed JSONB parameter so PostgreSQL stores an object,
  // not a JSON string scalar. `sql.json()` serializes with OID 3802 (jsonb).
  await sql`insert into uranium.state (id, payload, updated_at)
    values (1, ${sql.json(snapshot)}, now())
    on conflict (id) do update set payload = excluded.payload, updated_at = now()`;
  return true;
}

async function init() {
  if (simulatorMode()) { sqlite = null; return true; }
  if (!process.env.DATABASE_URL) {
    try {
      const db = openSqlite();
      const row = db.prepare('SELECT payload FROM state WHERE id = 1').get();
      let stored = null;
      if (row?.payload) {
        try { stored = JSON.parse(row.payload); } catch { stored = null; }
        if (!stored || typeof stored !== 'object' || Array.isArray(stored)) stored = null;
      }
      if (stored && stored.guilds && typeof stored.guilds === 'object' && !Array.isArray(stored.guilds)) {
        data = { ...defaults, ...stored };
      } else if (hasState(data)) {
        data = { ...defaults, ...data };
        writeSqliteSync(data);
        console.log('[db] Migrated existing local JSON state into SQLite.');
      } else {
        data = { ...defaults, ...(stored || {}) };
        writeSqliteSync(data);
      }
      sqlite = db;
      console.log('[db] Local SQLite storage ready: ' + sqliteFile);
      return true;
    } catch (error) {
      sqlite = null;
      console.log('[db] Local SQLite unavailable (' + error.message + '); using local JSON storage.');
      return false;
    }
  }
  const postgres = require('postgres');
  sql = postgres(process.env.DATABASE_URL, {
    max: 2, idle_timeout: 20, connect_timeout: 12, prepare: false,
    ssl: 'require', connection: { application_name: 'uranium-bot' }
  });
  const rows = await sql`select payload from uranium.state where id = 1`;
  const rawRemote = rows[0]?.payload;
  const remote = rawRemote == null ? null : normalizeRemotePayload(rawRemote);
  if (rawRemote != null && !remote) throw new Error('PostgreSQL state payload is malformed; refusing to overwrite it.');
  const local = data;
  const remoteHasData = hasState(remote);
  const localHasData = hasState(local);
  if (remoteHasData) data = { ...defaults, ...remote };
  else if (localHasData) {
    data = { ...defaults, ...local };
    await writeRemote(data);
    console.log('[db] Migrated existing local JSON state into PostgreSQL.');
  } else if (remote) data = { ...defaults, ...remote };
  else await writeRemote(data);
  console.log('[db] Connected to PostgreSQL; persistent state loaded.');
  return true;
}
const ready = init();

async function flush() {
  if (simulatorMode()) return true;
  if (timer) { clearTimeout(timer); timer = null; }
  const version = dirtyVersion;
  if (version <= savedVersion) return true;
  // Capture an immutable snapshot before queueing. Writes are serialized so an
  // older snapshot can never finish after and overwrite a newer one.
  const snapshot = JSON.parse(JSON.stringify(data));
  return enqueueWrite(async () => {
    if (version <= savedVersion) return true;
    try {
      if (sql) {
        try { await writeRemote(snapshot); }
        catch (error) {
          try { await writeLocal(snapshot); } catch (localError) { console.error('[db] Local recovery snapshot also failed:', localError.message); }
          throw error;
        }
        savedVersion = version;
        try { await writeLocal(snapshot); } catch (error) { console.warn('[db] Remote save succeeded but local backup failed:', error.message); }
        return true;
      }
      if (sqlite) {
        writeSqliteSync(snapshot);
        savedVersion = version;
        try { await writeLocal(snapshot); } catch (error) { console.warn('[db] SQLite save succeeded but JSON backup failed:', error.message); }
        return true;
      }
      await writeLocal(snapshot);
      savedVersion = version;
      return true;
    } catch (error) {
      console.error('[db] Save failed; the state remains dirty and can be retried:', error.message);
      if (!timer) {
        timer = setTimeout(() => { timer = null; void flush(); }, 5000);
        timer.unref?.();
      }
      return false;
    }
  });
}
function save() {
  if (simulatorMode()) { dirtyVersion += 1; return; }
  dirtyVersion += 1;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { timer = null; void flush(); }, 500);
  timer.unref?.();
}
function g(id) {
  return (data.guilds[id] ||= { cases: [], warns: [], notes: [], watch: [], config: {}, nextCase: 1, nextWarn: 1, nextNote: 1 });
}
function add(gid, list, ctr, x) {
  const d = g(gid); const o = { id: d[ctr]++, at: Date.now(), ...x };
  d[list].push(o); save(); return o;
}
const addCase = (gid, x) => add(gid, 'cases', 'nextCase', x);
const addWarn = (gid, x) => add(gid, 'warns', 'nextWarn', x);
const addNote = (gid, x) => add(gid, 'notes', 'nextNote', x);
const getCase = (gid, id) => g(gid).cases.find((c) => c.id === id);
function remove(gid, list, id) {
  const d = g(gid); const n = d[list].length;
  d[list] = d[list].filter((x) => x.id !== id); save(); return n !== d[list].length;
}
function removeWhere(gid, list, fn) {
  const d = g(gid); const n = d[list].length;
  d[list] = d[list].filter((x) => !fn(x)); save(); return n - d[list].length;
}
function schedule(x) {
  const s = { id: data.nextSchedule++, ...x }; data.schedules.push(s); save(); return s;
}
function schedules() { return data.schedules; }
function dueSchedules() { const now = Date.now(); return data.schedules.filter((s) => s.at <= now); }
function dropSchedule(id) { data.schedules = data.schedules.filter((s) => s.id !== id); save(); }
function retrySchedule(id, error) {
  const task = data.schedules.find((s) => s.id === id);
  if (!task) return false;
  task.attempts = (task.attempts || 0) + 1;
  task.lastError = String(error?.message || error || 'Unknown error').slice(0, 300);
  const delay = Math.min(60 * 60 * 1000, 30 * 1000 * (2 ** Math.min(task.attempts - 1, 7)));
  task.at = Date.now() + delay; save(); return true;
}
async function close() {
  if (timer) { clearTimeout(timer); timer = null; }
  await flush();
  // Drain all queued snapshots before closing database connections.
  await enqueueWrite(async () => true);
  if (sql) { const client = sql; sql = null; await client.end({ timeout: 5 }).catch(() => {}); }
  if (sqlite) { const db = sqlite; sqlite = null; try { db.close(); } catch { /* already closed */ } }
}
module.exports = { g, save, flush, ready, close, addCase, addWarn, addNote, getCase, remove, removeWhere, schedule, schedules, dueSchedules, dropSchedule, retrySchedule };

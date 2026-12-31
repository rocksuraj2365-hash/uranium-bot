// Persistent payment orders and entitlements.
// Storage: SQLite tables `payments` and `entitlements` in DATA_DIR/state.sqlite,
// or the same tables in the `uranium` schema when DATABASE_URL is configured.
// These tables are owned by the web process; the bot is notified through its
// control API (and reconciles on startup), so the bot's JSON state blob never
// overwrites payment rows.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const dir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const sqliteFile = path.join(dir, 'state.sqlite');
let sqlite = null;
let sql = null;
let ready = null;

function openSqlite() {
  fs.mkdirSync(dir, { recursive: true });
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(sqliteFile);
  try { db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;'); } catch { /* defaults */ }
  db.exec(`CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    guild_id TEXT,
    plan TEXT NOT NULL,
    amount_inr INTEGER NOT NULL,
    status TEXT NOT NULL,
    utr TEXT,
    provider TEXT NOT NULL DEFAULT 'upi',
    provider_order_id TEXT,
    provider_payment_id TEXT,
    created_at INTEGER NOT NULL,
    verified_at INTEGER,
    granted INTEGER NOT NULL DEFAULT 0,
    verified_by TEXT,
    note TEXT
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_payments_user ON payments(user_id, created_at)');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_utr ON payments(utr) WHERE utr IS NOT NULL');
  db.exec(`CREATE TABLE IF NOT EXISTS entitlements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    guild_id TEXT,
    plan TEXT NOT NULL,
    grants TEXT NOT NULL,
    payment_id TEXT,
    source TEXT NOT NULL DEFAULT 'payment',
    active INTEGER NOT NULL DEFAULT 1,
    expires_at INTEGER,
    created_at INTEGER NOT NULL,
    revoked_at INTEGER
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_entitlements_user ON entitlements(user_id, active)');
  return db;
}

async function init() {
  if (sqlite || sql) return;
  if (process.env.DATABASE_URL) {
    const postgres = require('postgres');
    sql = postgres(process.env.DATABASE_URL, { max: 2, idle_timeout: 20, connect_timeout: 12, prepare: false, ssl: 'require', connection: { application_name: 'uranium-payments' } });
    await sql`create schema if not exists uranium`;
    await sql`create table if not exists uranium.payments (
      id text primary key, user_id text not null, guild_id text, plan text not null, amount_inr integer not null,
      status text not null, utr text, provider text not null default 'upi', provider_order_id text, provider_payment_id text,
      created_at bigint not null, verified_at bigint, granted integer not null default 0, verified_by text, note text)`;
    await sql`create unique index if not exists idx_payments_utr on uranium.payments(utr) where utr is not null`;
    await sql`create table if not exists uranium.entitlements (
      id bigserial primary key, user_id text not null, guild_id text, plan text not null, grants text not null,
      payment_id text, source text not null default 'payment', active integer not null default 1,
      expires_at bigint, created_at bigint not null, revoked_at bigint)`;
    return;
  }
  sqlite = openSqlite();
}

const rowToOrder = (r) => r ? ({
  id: r.id, userId: r.user_id, guildId: r.guild_id || null, plan: r.plan, amountInr: Number(r.amount_inr),
  status: r.status, utr: r.utr || null, provider: r.provider, providerOrderId: r.provider_order_id || null,
  providerPaymentId: r.provider_payment_id || null, createdAt: Number(r.created_at), verifiedAt: r.verified_at == null ? null : Number(r.verified_at),
  granted: !!Number(r.granted), verifiedBy: r.verified_by || null, note: r.note || null,
}) : null;
const rowToEnt = (r) => ({
  id: Number(r.id), userId: r.user_id, guildId: r.guild_id || null, plan: r.plan,
  grants: String(r.grants || '').split(',').filter(Boolean), paymentId: r.payment_id || null, source: r.source,
  active: !!Number(r.active), expiresAt: r.expires_at == null ? null : Number(r.expires_at), createdAt: Number(r.created_at), revokedAt: r.revoked_at == null ? null : Number(r.revoked_at),
});

function newOrderId() {
  return 'UR' + Date.now().toString(36).toUpperCase() + crypto.randomBytes(3).toString('hex').toUpperCase();
}

async function createOrder({ userId, guildId, plan, amountInr, provider = 'upi', providerOrderId = null }) {
  await init();
  const order = { id: newOrderId(), userId: String(userId), guildId: guildId ? String(guildId) : null, plan, amountInr, status: 'pending', utr: null, provider, providerOrderId, providerPaymentId: null, createdAt: Date.now(), verifiedAt: null, granted: false, verifiedBy: null, note: null };
  if (sql) {
    await sql`insert into uranium.payments (id, user_id, guild_id, plan, amount_inr, status, provider, provider_order_id, created_at)
      values (${order.id}, ${order.userId}, ${order.guildId}, ${order.plan}, ${order.amountInr}, ${order.status}, ${order.provider}, ${order.providerOrderId}, ${order.createdAt})`;
  } else {
    sqlite.prepare(`INSERT INTO payments (id, user_id, guild_id, plan, amount_inr, status, provider, provider_order_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(order.id, order.userId, order.guildId, order.plan, order.amountInr, order.status, order.provider, order.providerOrderId, order.createdAt);
  }
  return order;
}

async function getOrder(id) {
  await init();
  const r = sql ? (await sql`select * from uranium.payments where id = ${String(id)}`)[0] : sqlite.prepare('SELECT * FROM payments WHERE id = ?').get(String(id));
  return rowToOrder(r);
}
async function findOrderByUtr(utr) {
  await init();
  const r = sql ? (await sql`select * from uranium.payments where utr = ${utr}`)[0] : sqlite.prepare('SELECT * FROM payments WHERE utr = ?').get(utr);
  return rowToOrder(r);
}
async function ordersByUser(userId, limit = 25) {
  await init();
  const rows = sql
    ? await sql`select * from uranium.payments where user_id = ${String(userId)} order by created_at desc limit ${limit}`
    : sqlite.prepare('SELECT * FROM payments WHERE user_id = ? ORDER BY created_at DESC LIMIT ?').all(String(userId), limit);
  return rows.map(rowToOrder);
}
async function allOrders(limit = 200) {
  await init();
  const rows = sql
    ? await sql`select * from uranium.payments order by created_at desc limit ${limit}`
    : sqlite.prepare('SELECT * FROM payments ORDER BY created_at DESC LIMIT ?').all(limit);
  return rows.map(rowToOrder);
}
async function updateOrder(id, patch) {
  await init();
  const allowed = ['status', 'utr', 'provider_order_id', 'provider_payment_id', 'verified_at', 'granted', 'verified_by', 'note'];
  const keys = Object.keys(patch).filter((k) => allowed.includes(k));
  if (!keys.length) return getOrder(id);
  if (sql) {
    const map = { status: 'status', utr: 'utr', provider_order_id: 'provider_order_id', provider_payment_id: 'provider_payment_id', verified_at: 'verified_at', granted: 'granted', verified_by: 'verified_by', note: 'note' };
    const values = {}; for (const k of keys) values[map[k]] = patch[k];
    await sql`update uranium.payments set ${sql(values, Object.keys(values))} where id = ${String(id)}`;
  } else {
    const sets = keys.map((k) => `${k} = ?`).join(', ');
    sqlite.prepare(`UPDATE payments SET ${sets} WHERE id = ?`).run(...keys.map((k) => patch[k]), String(id));
  }
  return getOrder(id);
}

async function addEntitlement({ userId, guildId = null, plan, grants = [], paymentId = null, source = 'payment', expiresAt = null }) {
  await init();
  const now = Date.now();
  const grantsCsv = grants.join(',');
  if (sql) {
    const [row] = await sql`insert into uranium.entitlements (user_id, guild_id, plan, grants, payment_id, source, active, expires_at, created_at)
      values (${String(userId)}, ${guildId ? String(guildId) : null}, ${plan}, ${grantsCsv}, ${paymentId}, ${source}, 1, ${expiresAt}, ${now}) returning *`;
    return rowToEnt(row);
  }
  const info = sqlite.prepare('INSERT INTO entitlements (user_id, guild_id, plan, grants, payment_id, source, active, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)')
    .run(String(userId), guildId ? String(guildId) : null, plan, grantsCsv, paymentId, source, expiresAt, now);
  const row = sqlite.prepare('SELECT * FROM entitlements WHERE id = ?').get(Number(info.lastInsertRowid));
  return rowToEnt(row);
}
async function entitlementsForUser(userId) {
  await init();
  const rows = sql
    ? await sql`select * from uranium.entitlements where user_id = ${String(userId)} order by created_at desc limit 100`
    : sqlite.prepare('SELECT * FROM entitlements WHERE user_id = ? ORDER BY created_at DESC LIMIT 100').all(String(userId));
  return rows.map(rowToEnt);
}
async function allActiveEntitlements() {
  await init();
  const now = Date.now();
  const rows = sql
    ? await sql`select * from uranium.entitlements where active = 1 and (expires_at is null or expires_at > ${now})`
    : sqlite.prepare('SELECT * FROM entitlements WHERE active = 1 AND (expires_at IS NULL OR expires_at > ?)').all(now);
  return rows.map(rowToEnt);
}
async function revokeEntitlement(id) {
  await init();
  if (sql) await sql`update uranium.entitlements set active = 0, revoked_at = ${Date.now()} where id = ${Number(id)}`;
  else sqlite.prepare('UPDATE entitlements SET active = 0, revoked_at = ? WHERE id = ?').run(Date.now(), Number(id));
}
async function revokeForPayment(paymentId) {
  await init();
  if (sql) await sql`update uranium.entitlements set active = 0, revoked_at = ${Date.now()} where payment_id = ${paymentId} and active = 1`;
  else sqlite.prepare('UPDATE entitlements SET active = 0, revoked_at = ? WHERE payment_id = ? AND active = 1').run(Date.now(), paymentId);
}
async function close() {
  if (sql) { const s = sql; sql = null; await s.end({ timeout: 3 }).catch(() => {}); }
  if (sqlite) { try { sqlite.close(); } catch { /* ignore */ } sqlite = null; }
}

module.exports = { init, createOrder, getOrder, findOrderByUtr, ordersByUser, allOrders, updateOrder, addEntitlement, entitlementsForUser, allActiveEntitlements, revokeEntitlement, revokeForPayment, close };

'use strict';
// Zero-config persistent session store backed by Node's built-in SQLite module.
// Used when no PostgreSQL connection string is configured so dashboard sessions
// survive restarts without any external credentials or services.
const fs = require('node:fs');
const path = require('node:path');
const session = require('express-session');

class SqliteSessionStore extends session.Store {
  constructor(options = {}) {
    super();
    this.ttlMs = options.ttlMs || 7 * 24 * 60 * 60 * 1000;
    const dir = options.dir || process.env.DATA_DIR || path.join(__dirname, '..', 'data');
    this.file = options.file || process.env.SESSION_SQLITE_PATH || path.join(dir, 'sessions.sqlite');
    this.db = null;
  }

  init() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const { DatabaseSync } = require('node:sqlite');
    this.db = new DatabaseSync(this.file);
    try { this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;'); } catch { /* defaults are safe */ }
    this.db.exec(`CREATE TABLE IF NOT EXISTS web_sessions (
      sid TEXT PRIMARY KEY,
      sess TEXT NOT NULL,
      expire INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS web_sessions_expire_idx ON web_sessions (expire);`);
    this.pruneExpired();
    return this;
  }

  ensureDb() {
    if (!this.db) this.init();
    return this.db;
  }

  expiry(sess) {
    const explicit = sess?.cookie?.expires ? new Date(sess.cookie.expires).getTime() : 0;
    const maxAge = Number(sess?.cookie?.maxAge);
    const value = explicit || (Number.isFinite(maxAge) && maxAge > 0 ? Date.now() + maxAge : Date.now() + this.ttlMs);
    return Math.max(Date.now() + 1000, value);
  }

  get(sid, callback) {
    try {
      const db = this.ensureDb();
      const row = db.prepare('SELECT sess, expire FROM web_sessions WHERE sid = ?').get(String(sid));
      if (!row || Number(row.expire) <= Date.now()) {
        if (row) db.prepare('DELETE FROM web_sessions WHERE sid = ?').run(String(sid));
        callback(null, null);
        return;
      }
      let value = null;
      try { value = JSON.parse(row.sess); } catch { value = null; }
      if (!value || typeof value !== 'object') {
        db.prepare('DELETE FROM web_sessions WHERE sid = ?').run(String(sid));
        callback(null, null);
        return;
      }
      callback(null, value);
    } catch (error) { callback(error); }
  }

  set(sid, sess, callback = () => {}) {
    try {
      const db = this.ensureDb();
      db.prepare(`INSERT INTO web_sessions (sid, sess, expire) VALUES (?, ?, ?)
        ON CONFLICT(sid) DO UPDATE SET sess = excluded.sess, expire = excluded.expire`)
        .run(String(sid), JSON.stringify(sess), this.expiry(sess));
      callback(null);
    } catch (error) { callback(error); }
  }

  touch(sid, sess, callback = () => {}) {
    try {
      const db = this.ensureDb();
      db.prepare('UPDATE web_sessions SET expire = ? WHERE sid = ?').run(this.expiry(sess), String(sid));
      callback(null);
    } catch (error) { callback(error); }
  }

  destroy(sid, callback = () => {}) {
    try {
      const db = this.ensureDb();
      db.prepare('DELETE FROM web_sessions WHERE sid = ?').run(String(sid));
      callback(null);
    } catch (error) { callback(error); }
  }

  pruneExpired() {
    try {
      const db = this.ensureDb();
      db.prepare('DELETE FROM web_sessions WHERE expire <= ?').run(Date.now());
    } catch { /* pruning is best-effort */ }
  }

  close() {
    if (!this.db) return;
    try { this.db.close(); } catch { /* already closed */ }
    this.db = null;
  }
}

module.exports = SqliteSessionStore;

'use strict';
const assert = require('node:assert/strict');
const PostgresSessionStore = require('../lib/postgres-session-store');
const SqliteSessionStore = require('../lib/sqlite-session-store');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

async function main() {
  const calls = [];
  const expected = { user: { id: '123' }, cookie: { maxAge: 60000 } };
  function sql(strings, ...values) {
    calls.push({ query: strings.join('?'), values });
    if (strings.join('?').includes('SELECT sess')) return Promise.resolve([{ sess: expected }]);
    return Promise.resolve([]);
  }
  sql.json = value => value;
  const store = new PostgresSessionStore(sql);
  await store.init();
  assert.equal(calls.length, 4, 'Initialization creates the schema, session table, index and removes expired rows');
  assert.match(calls[0].query, /CREATE SCHEMA IF NOT EXISTS uranium/);
  await new Promise((resolve, reject) => store.set('session-1', expected, error => error ? reject(error) : resolve()));
  assert.equal(calls.length, 5, 'Session writes are persisted');
  const loaded = await new Promise((resolve, reject) => store.get('session-1', (error, value) => error ? reject(error) : resolve(value)));
  assert.equal(loaded.user.id, '123', 'Session reads return the stored session');
  await new Promise((resolve, reject) => store.touch('session-1', expected, error => error ? reject(error) : resolve()));
  await new Promise((resolve, reject) => store.destroy('session-1', error => error ? reject(error) : resolve()));
  assert.equal(calls.length, 8, 'Session touch and destroy execute');
  console.log('PostgreSQL session-store smoke checks passed.');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uranium-sessions-'));
  const file = path.join(dir, 'sessions.sqlite');
  try {
    const store = new SqliteSessionStore({ file });
    store.init();
    const sessionValue = { user: { id: '42' }, cookie: { maxAge: 60000 } };
    await new Promise((resolve, reject) => store.set('sqlite-1', sessionValue, error => error ? reject(error) : resolve()));
    const loaded = await new Promise((resolve, reject) => store.get('sqlite-1', (error, value) => error ? reject(error) : resolve(value)));
    assert.equal(loaded.user.id, '42', 'SQLite session reads return the stored session');
    await new Promise((resolve, reject) => store.touch('sqlite-1', sessionValue, error => error ? reject(error) : resolve()));
    await new Promise((resolve, reject) => store.destroy('sqlite-1', error => error ? reject(error) : resolve()));
    const gone = await new Promise((resolve, reject) => store.get('sqlite-1', (error, value) => error ? reject(error) : resolve(value)));
    assert.equal(gone, null, 'Destroyed SQLite sessions are removed');
    await new Promise((resolve, reject) => store.set('sqlite-persist', sessionValue, error => error ? reject(error) : resolve()));
    store.close();

    const reopened = new SqliteSessionStore({ file });
    reopened.init();
    const persisted = await new Promise((resolve, reject) => reopened.get('sqlite-persist', (error, value) => error ? reject(error) : resolve(value)));
    assert.equal(persisted.user.id, '42', 'SQLite sessions survive a store restart');
    reopened.close();
    console.log('SQLite session-store persistence checks passed.');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
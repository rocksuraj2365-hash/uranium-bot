'use strict';
const assert = require('node:assert/strict');
const createWriteQueue = require('../lib/write-queue');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

async function main() {
  const enqueue = createWriteQueue();
  const order = [];
  let releaseFirst;
  const gate = new Promise(resolve => { releaseFirst = resolve; });
  const first = enqueue(async () => {
    order.push('first-start');
    await gate;
    order.push('first-end');
  });
  const second = enqueue(async () => { order.push('second'); });
  await Promise.resolve();
  assert.deepEqual(order, ['first-start'], 'A later snapshot must wait for the active write');
  releaseFirst();
  await Promise.all([first, second]);
  assert.deepEqual(order, ['first-start', 'first-end', 'second'], 'Writes must complete in enqueue order');

  const third = enqueue(async () => { throw new Error('simulated storage failure'); });
  const fourth = enqueue(async () => { order.push('after-failure'); return true; });
  await assert.rejects(third, /simulated storage failure/);
  assert.equal(await fourth, true, 'A failed write must not poison the queue');
  assert.equal(order.at(-1), 'after-failure');
  console.log('Serialized database persistence queue checks passed.');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uranium-db-'));
  const oldDataDir = process.env.DATA_DIR;
  const oldDatabaseUrl = process.env.DATABASE_URL;
  process.env.DATA_DIR = dir;
  delete process.env.DATABASE_URL;
  try {
    const dbPath = require.resolve('../lib/db');
    delete require.cache[dbPath];
    const db = require('../lib/db');
    assert.equal(await db.ready, true, 'Local SQLite state storage initializes without DATABASE_URL');
    db.g('123456789012345678').config.prefix = '?';
    db.addCase('123456789012345678', { type: 'warn', userId: '111111111111111111', modId: '222222222222222222', reason: 'persistence check' });
    await db.flush();
    await db.close();

    delete require.cache[dbPath];
    const reopened = require('../lib/db');
    assert.equal(await reopened.ready, true, 'Local SQLite state reopens cleanly');
    assert.equal(reopened.g('123456789012345678').config.prefix, '?', 'Guild config persists in SQLite');
    assert.equal(reopened.getCase('123456789012345678', 1).reason, 'persistence check', 'Moderation cases persist in SQLite');
    await reopened.close();
    console.log('Local SQLite state persistence checks passed.');
  } finally {
    if (oldDataDir === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = oldDataDir;
    if (oldDatabaseUrl !== undefined) process.env.DATABASE_URL = oldDatabaseUrl;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

const assert = require('assert');
const t = require('../lib/ai-owner');

(async () => {
  // what counts as an owner-tool message
  assert(t.matches('github commits') && t.matches('Render logs') && t.matches('run ban @x') && t.matches('tools'));
  assert(!t.matches('how do I ban someone') && !t.matches('hello'));

  // parsing
  assert.deepStrictEqual(t.parse('github read lib/ai.js'), { kind: 'read', path: 'lib/ai.js' });
  assert.strictEqual(t.parse('github commits').kind, 'commits');
  assert.deepStrictEqual(t.parse('render logs ai'), { kind: 'logs', service: 'uranium-ai' });
  assert.deepStrictEqual(t.parse('render deploys web'), { kind: 'deploys', service: 'uranium-web' });
  assert.deepStrictEqual(t.parse('render deploy'), { kind: 'deploy', service: 'uranium-bot' });
  assert.deepStrictEqual(t.parse('run ban @user spam'), { kind: 'run', body: 'ban @user spam' });
  assert.strictEqual(t.parse('github kya hai'), null);

  const deps = { ownerSessionActive: () => false, runCommand: async () => { throw new Error('must not run'); } };
  // non-owners never reach any tool
  assert.strictEqual(await t.handle({ owner: false, user: { id: '1' } }, 'render deploy', deps), null);
  // owner with a locked session is refused before anything runs
  const locked = await t.handle({ owner: true, user: { id: '1' } }, 'run ban @x', deps);
  assert(/locked/i.test(locked.title));
  // help needs no session
  assert(/Owner tools/.test((await t.handle({ owner: true, user: { id: '1' } }, 'tools', deps)).title));
  console.log('ai-owner smoke passed');
})().catch((e) => { console.error(e); process.exit(1); });

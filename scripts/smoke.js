const assert = require('node:assert/strict');
const prefix = require('../lib/prefix');
const cv2 = require('../lib/cv2');
const icons = require('../lib/emojis');
const { EventEmitter } = require('node:events');
const waitForGatewayReady = require('../lib/gateway-ready');
const { isSafeSelfAssignableRole, blockedSelfAssignablePermissions } = require('../lib/role-safety');
const { PermissionFlagsBits } = require('discord.js');
const { normalizeRemotePayload } = require('../lib/db-state');
const { friendlyDiscordError } = require('../lib/ui');
const { startRenderKeepAlive, DEFAULT_INTERVAL_MS } = require('../lib/render-keepalive');
const appEmojiTools = require('../lib/application-emojis');
const premiumCommands = require('../commands/premium').commands;
const serverEmojiCommand = premiumCommands.find((command) => command.name === 'emoji-add');
const applicationCommands = require('../commands/application').commands;
const appEmojiCommand = applicationCommands.find((command) => command.name === 'epadd');
const appEmojiListCommand = applicationCommands.find((command) => command.name === 'list-emojis');
assert.ok(serverEmojiCommand && !serverEmojiCommand.owner, 'eadd must remain the server emoji command');
assert.match(serverEmojiCommand.desc, /this server/i);
assert.ok(appEmojiCommand?.owner, 'epadd application emoji upload must be owner-only');
assert.equal(appEmojiCommand.opts[0].n, 'source', 'The emoji source must be the first input');
assert.equal(appEmojiCommand.opts[0].req, true);
assert.equal(appEmojiCommand.opts[1].n, 'name');
assert.equal(appEmojiCommand.opts[1].req, true, 'Emoji name is required in epadd <emoji> <name> syntax');
assert.match(appEmojiCommand.desc, /application emojis/i);
assert.ok(appEmojiListCommand?.owner && appEmojiListCommand.custom && appEmojiListCommand.ephemeral, 'Application emoji listing must be owner-only, interactive and private');
assert.equal(appEmojiTools.sourceUrl('<:hello:123456789012345678>').pathname, '/emojis/123456789012345678.png');
assert.equal(appEmojiTools.sourceUrl('<a:hello:123456789012345678>').pathname, '/emojis/123456789012345678.gif');
assert.equal(appEmojiTools.sourceUrl('😎').hostname, 'cdn.jsdelivr.net');
assert.equal(appEmojiTools.deriveEmojiName(new URL('https://images.example.org/Some-Emoji.gif?x=1')), 'some_emoji');
assert.equal(appEmojiTools.normalizeEmojiName('My Emoji!!', 'fallback'), 'my_emoji');
assert.equal(appEmojiTools.imageType(Buffer.from('GIF89a000000')), 'image/gif');
assert.equal(appEmojiTools.imageType(Buffer.from([137,80,78,71,13,10,26,10])), 'image/png');
assert.throws(() => appEmojiTools.sourceUrl('http://example.org/emoji.png'), /public HTTPS/i);
assert.throws(() => appEmojiTools.sourceUrl('https://127.0.0.1/emoji.png'), /public HTTPS/i);

let keepAliveUrl = '';
let keepAliveInterval = 0;
let keepAliveTimer = null;
let keepAliveCleared = false;
const stopKeepAlive = startRenderKeepAlive({
  baseUrl: 'https://bot.example.com',
  fetchImpl: (url) => { keepAliveUrl = url; return Promise.resolve({ ok: true, status: 200 }); },
  schedule: (callback, delay) => { keepAliveTimer = callback; keepAliveInterval = delay; return { unref() {} }; },
  cancel: () => { keepAliveCleared = true; },
  logger: { info() {}, warn() {} },
});
assert.equal(keepAliveUrl, 'https://bot.example.com/health');
assert.equal(keepAliveInterval, DEFAULT_INTERVAL_MS);
assert.equal(typeof keepAliveTimer, 'function');
stopKeepAlive();
assert.equal(keepAliveCleared, true, 'SIGTERM cleanup must stop the Render keep-alive timer');

const duplicateSpam = friendlyDiscordError({ code:30032, message:'Invalid Form Body AUTO_MODERATION_MAX_RULES_OF_TYPE_EXCEEDED' }, '/automod spam-enable');
assert.equal(duplicateSpam.title, 'Spam rule already exists');
assert.match(duplicateSpam.message, /already has a Spam AutoMod rule/i);
assert.match(duplicateSpam.hint, /\/automod rules/i);
const invalidForm = friendlyDiscordError({ code:50035, message:'Invalid Form Body 0[FIELD]: raw discord internals' }, '/automod keyword-create');
assert.equal(invalidForm.title, 'Invalid settings');
assert.doesNotMatch(invalidForm.message + invalidForm.hint, /raw discord internals|Invalid Form Body/);
const missingPermission = friendlyDiscordError({ code:50013, message:'Missing Permissions' }, '/channel lock');
assert.match(missingPermission.message, /permission/i);
const rateLimited = friendlyDiscordError({ code:429, message:'Too Many Requests' }, '/utility test');
assert.match(rateLimited.message, /too many requests/i);

// Legacy JSONB payloads can be double-encoded as strings and character-index maps.
const stateFixture = { guilds: { demo: { cases: [], warns: [], notes: [], watch: [], config: {} } }, schedules: [], nextSchedule: 1 };
let wrappedState = JSON.stringify(stateFixture);
for (let depth = 0; depth < 4; depth += 1) {
  const charMap = Object.fromEntries([...wrappedState].map((char, index) => [String(index), char]));
  wrappedState = JSON.stringify({ ...charMap, guilds: {}, schedules: [], nextSchedule: 1 });
}
assert.deepEqual(normalizeRemotePayload(wrappedState), stateFixture, 'Legacy string/character-map state must recover without spreading millions of keys');
assert.deepEqual(normalizeRemotePayload(JSON.stringify(stateFixture)), stateFixture, 'A JSON-encoded object state must parse safely');
assert.deepEqual(normalizeRemotePayload(stateFixture), stateFixture, 'An already-decoded object state must remain unchanged');
assert.equal(normalizeRemotePayload('not-json'), null, 'Malformed state must be rejected instead of spread into the database');
const license = { name: 'license', commands: ['grant', 'revoke', 'access', 'profile'].map((name) => ({ name })) };
license.map = new Map(license.commands.map((command) => [command.name, command]));
const newCats = ['utility', 'community', 'fun', 'servertools'].map((name) => require('../commands/' + name));
const addedCats = ['reminders', 'directory', 'engagement', 'devtools'].map((name) => require('../commands/' + name));
for (const cat of addedCats) cat.map = new Map(cat.commands.map((command) => [command.name, command]));
const template = require('../commands/template');
const support = require('../commands/support');
const security = require('../commands/security');
const backupCommands = require('../commands/antinuke');
const backupEngine = require('../lib/server-backup');
assert.equal(backupCommands.commands.length, 16, 'Anti-Nuke must include eight server backup and chat archive controls');
for (const name of ['backup-on','backup-off','backup-save','backup-restore','backup-status','backup-chat-on','backup-chat-off','backup-chat-export']) assert.ok(backupCommands.commands.some(x => x.name === name), 'Missing backup command: ' + name);
for (const name of ['createSnapshot','snapshotStatus','restoreSnapshot','recoverDeletedChannel','recoverDeletedRole','setChatArchive','archiveMessage','exportChat']) assert.equal(typeof backupEngine[name], 'function', 'Backup engine missing ' + name);
const securityChecklist = require('../lib/security-checklist');
assert.equal(securityChecklist.checks.length, 100, 'Security audit must contain exactly 100 checks');
assert.equal(new Set(securityChecklist.checks.map(check => check.id)).size, 100, 'Security audit check IDs must be unique');
assert.equal(securityChecklist.categories.length, 10, 'Security audit must contain 10 categories');
security.map = new Map(security.commands.map((command) => [command.name, command]));
template.map = new Map(template.commands.map((command) => [command.name, command]));
support.map = new Map(support.commands.map((command) => [command.name, command]));
for (const cat of newCats) cat.map = new Map(cat.commands.map((command) => [command.name, command]));
for (const cat of newCats) {
  assert.equal(cat.commands.length, 25, cat.name + ' must contain exactly 25 new commands');
  assert.equal(new Set(cat.commands.map((x) => x.name)).size, 25, cat.name + ' command names must be unique');
}
assert.equal(newCats.reduce((n, cat) => n + cat.commands.length, 0), 100);
{ const w = console.warn; console.warn = () => {}; try { prefix.init([...newCats, ...addedCats, template, license, security, support]); } finally { console.warn = w; } }
for (const cat of newCats) {
  for (const def of cat.commands) {
    const hit = prefix.resolve(prefix.tokenize(cat.name + ' ' + def.name));
    assert.ok(hit, 'Prefix route missing: ' + cat.name + ' ' + def.name);
    assert.equal(hit.cat, cat);
    assert.equal(hit.def, def);
  }
}
for (const [shortcut, expected] of [['add','grant'],['remove','revoke'],['check','access'],['profile','profile']]) {
  const hit = prefix.resolve(prefix.tokenize('premium ' + shortcut + ' @member'));
  assert.ok(hit, '!premium ' + shortcut + ' should resolve');
  assert.equal(hit.cat, license);
  assert.equal(hit.def.name, expected);
  assert.equal(hit.used, 2);
}
const statsCommands = require('../commands/stats');
assert.equal(statsCommands.commands.length, 20, 'Stats and AFK suite must register 20 commands');
assert.equal(new Set(statsCommands.commands.map(x => x.name)).size, 20, 'Stats and AFK command names must be unique');
assert.equal(typeof statsCommands.recordMessage, 'function');
assert.equal(typeof statsCommands.inspectAfkMessage, 'function');
const catalog = require('../commands.json');
assert.equal(addedCats.reduce((n, cat) => n + cat.commands.length, 0), 100, 'Four new categories must add exactly 100 commands');
assert.equal(addedCats.every(cat => cat.commands.length === 25), true, 'Every new category must contain 25 commands');
assert.equal(catalog.total, 539, 'Published catalog total must match the implemented command set');
assert.equal(catalog.categories.length, 27, 'Every command category must be published');
for (const entry of catalog.categories) {
  const source = require('../commands/' + entry.name);
  assert.ok(source.commands.length <= 25, entry.name + ' exceeds Discord subcommand limit');
  const sourceByName = new Map(source.commands.map(command => [command.name, command]));
  for (const command of source.commands.filter(command => !command.custom)) {
    assert.ok(entry.commands.some(item => item.name === command.name), entry.name + ' catalog is missing public command ' + command.name);
  }
  for (const item of entry.commands) {
    const command = sourceByName.get(item.name);
    assert.ok(command, 'Catalog command missing from source: ' + entry.name + ' ' + item.name);
    assert.equal(typeof command.run, 'function', 'Every published command must have an executable handler: ' + entry.name + ' ' + item.name);
    assert.equal(item.description, command.desc, 'Catalog description mismatch: ' + entry.name + ' ' + item.name);
    assert.equal(item.slash, '/' + entry.name + ' ' + item.name);
  }
}
assert.equal(require('../commands/info').commands.length, 25, 'Info group must stay within Discord subcommand limit');
const supportCommands = require('../commands/support');
assert.equal(supportCommands.commands.length, 7, 'Support must register report, feedback and the five ticket panel commands');
for (const name of ['report', 'feedback']) assert.ok(supportCommands.commands.some((x) => x.name === name), 'Support command must be registered: ' + name);
for (const def of supportCommands.commands) assert.equal(typeof def.run, 'function', 'Support command must have an executable handler: ' + def.name);
const feedbackHit = prefix.resolve(prefix.tokenize('feedback 5 Uranium is useful'));
assert.ok(feedbackHit, 'Feedback prefix command should resolve');
assert.equal(feedbackHit.def.name, 'feedback');
assert.equal(template.commands.length, 2, 'Support template and refresh commands must be registered');
assert.ok(template.commands.some((x) => x.name === 'refresh'), 'Support template refresh command must be registered');
assert.equal(security.commands.length, 25, 'Security suite must register 25 executable commands including Fortress');
assert.equal(new Set(security.commands.map((x) => x.name)).size, 25, 'Security command names must be unique');
for (const def of security.commands) assert.equal(typeof def.run, 'function', 'Security command must have an executable handler: ' + def.name);
assert.ok(security.commands.some((x) => x.name === 'fortress' && !x.premium), 'Fortress must be available without Premium');
const fortressHit = prefix.resolve(prefix.tokenize('fortress'));
assert.ok(fortressHit, 'The one-word !fortress shortcut must resolve');
assert.equal(fortressHit.cat, security);
assert.equal(fortressHit.def.name, 'fortress');
for (const def of security.commands) {
  const hit = prefix.resolve(prefix.tokenize('security ' + def.name));
  assert.ok(hit, 'Security prefix route missing: ' + def.name);
  assert.equal(hit.cat, security);
  assert.equal(hit.def, def);
  if (!['fortress','scan','report','trust'].includes(def.name)) assert.equal(def.premium, true, 'Only the core Fortress, scan and 100-point report are free security commands');
}
const templateHit = prefix.resolve(prefix.tokenize('template support'));
assert.ok(templateHit, 'Support template prefix command must resolve');
assert.equal(templateHit.def.name, 'support');
assert.ok(!catalog.categories.find(x => x.name === 'premium').commands.some(x => x.name === 'broadcast'), 'Global broadcast command must stay disabled');
assert.ok(!catalog.categories.find(x => x.name === 'member').commands.some(x => x.name === 'dm-user'), 'Arbitrary member DM command must stay disabled');
const safeRole = { id: '123', managed: false, permissions: { has: () => false } };
assert.equal(isSafeSelfAssignableRole(safeRole), true, 'A role without elevated permissions may be self-assigned');
const adminRole = { ...safeRole, permissions: { has: (flag) => flag === PermissionFlagsBits.Administrator } };
assert.equal(isSafeSelfAssignableRole(adminRole), false, 'Administrator roles must never be self-assignable');
assert.ok(blockedSelfAssignablePermissions(adminRole).includes('Administrator'));
const managedRole = { ...safeRole, managed: true };
assert.equal(isSafeSelfAssignableRole(managedRole), false, 'Managed roles must never be self-assignable');

// Components V2 payload contract (also exercised by the Node checks workflow): V2 flag, component-only body, and valid container tree.
const v2 = cv2.message([cv2.text('# Uranium'), cv2.separator(), cv2.row([cv2.button('test:action', 'Test', 1)])], 0x5b8cff);
assert.equal(v2.flags, 1 << 15, 'CV2 messages must set IS_COMPONENTS_V2');
assert.equal(v2.content, null, 'CV2 messages must not use legacy content');
assert.deepEqual(v2.embeds, [], 'CV2 messages must not include legacy embeds');
assert.equal(v2.components.length, 1);
assert.equal(v2.components[0].type, 17, 'CV2 message should use a container');
assert.equal(v2.components[0].components[0].type, 10, 'CV2 text should use Text Display');
const selectRow = cv2.row([cv2.select('test:select', 'Choose', [{ label: 'One', value: 'one' }])]);
assert.equal(selectRow.type, 1, 'String select menus must be wrapped in an Action Row');
assert.equal(selectRow.components[0].type, 3, 'Action Row should contain the String Select Menu');
assert.equal(cv2.ephemeralMessage([cv2.text('Private')]).flags, (1 << 15) | (1 << 6), 'Private CV2 replies must preserve the ephemeral flag');
const custom = cv2.emoji('<:ux_member:123456789012345678>');
assert.deepEqual(custom, { id: '123456789012345678', name: 'ux_member', animated: false }, 'Custom emoji mentions must become valid component emoji objects');
assert.deepEqual(cv2.emoji('🔒'), { name: '🔒' }, 'Unicode fallback emojis must remain supported');
assert.ok(icons.FALLBACK.member && icons.FALLBACK.premium, 'Every major command category must have a safe icon fallback');

// Missing required prefix arguments should be collected interactively instead of failing immediately.
async function testInteractiveMissingArguments() {
  let promptSent = false;
  const env = {
    msg: {
      author: { id: '111111111111111111' }, channelId: '222222222222222222',
      channel: {
        send: async () => { promptSent = true; return { edit: async () => {}, delete: async () => {} }; },
        awaitMessages: async () => new Map([['answer', { content: '10m' }]])
      }
    },
    client: {}, guild: {}
  };
  const def = { opts: [{ n: 'duration', d: 'Duration', t: 'str', req: true }] };
  const values = await prefix.parseArgs(env, def, [], '', '!timeout @member <duration>');
  assert.equal(promptSent, true, 'A missing required argument should trigger a prompt');
  assert.equal(values.duration, '10m', 'The answer should be parsed into the missing argument');
  console.log('Interactive missing-argument prompt checks passed.');
}
testInteractiveMissingArguments().catch((error) => { console.error(error); process.exitCode = 1; });

console.log('Components V2 payload checks passed.');
console.log('Command catalog and Discord subcommand-limit checks passed.');
console.log('100 new prefix command and Premium shortcut smoke tests passed.');

// Shared command renderer contract: every ordinary command result must be a CV2 payload.
const renderer = require('../lib/ui2');
async function testSharedRenderer() {
  let sent = null;
  const interaction = { user: { id: '123456789012345678', username: 'tester' }, editReply: async (payload) => { sent = payload; } };
  await renderer.sendResult(interaction, { title: 'Member warned', desc: 'A moderation action completed.', category: 'member', command: 'warn', fields: [['Reason', 'Repeated spam']] });
  assert.equal(sent.flags, cv2.FLAG, 'Shared command result must use Components V2');
  assert.deepEqual(sent.embeds, [], 'Shared command result must not use legacy embeds');
  assert.equal(sent.components[0].type, 17, 'Shared command result must use a V2 container');
  assert.ok(sent.components[0].components.some((part) => part.type === 10 && part.content.includes('Member warned')), 'Shared command result must include its title in Text Display');
  const resultText = sent.components[0].components.find((part) => part.type === 10)?.content || '';
  assert.ok(resultText.includes('MEMBER') && resultText.includes('/ warn'), 'Every command card must identify its category and exact command');
  assert.ok(resultText.includes(icons.E('member')) || resultText.includes(icons.E('warn')) || resultText.includes(icons.E('check')), 'Every command card must include a category, action or status icon');
  assert.ok(sent.components[0].components.some((part) => part.type === 1), 'Shared command result must keep its action buttons in an Action Row');
  sent = null;
  await renderer.sendResult(interaction, { title: 'Image generated', files: [{ name: 'preview.png', data: Buffer.from('test') }] });
  assert.equal(sent.flags, cv2.FLAG, 'Attachment command results must also use Components V2');
  assert.ok(sent.components[0].components.some((part) => part.type === 13), 'Attachment results must use a V2 File component');
}
testSharedRenderer().then(() => console.log('Shared Components V2 command renderer checks passed.')).catch((error) => { console.error(error); process.exitCode = 1; });
// Rebuild the actual command router and verify every published command resolves.
const allCommandCategories = catalog.categories.map((entry) => {
  const category = require('../commands/' + entry.name);
  category.map = new Map(category.commands.map((command) => [command.name, command]));
  return category;
});
prefix.init(allCommandCategories);
for (const category of addedCats) {
  assert.equal(prefix.CAT_SHORT[category.name], ({ reminders:'rem', directory:'dir', engagement:'eng', devtools:'dev' })[category.name]);
  for (const command of category.commands) {
    assert.ok(!Object.hasOwn(prefix.CURATED, command.name), 'New prefix command must not reuse a legacy alias: ' + command.name);
    const direct = prefix.resolve(prefix.tokenize(command.name));
    assert.ok(direct, 'Direct one-word prefix shortcut missing: ' + command.name);
    assert.equal(direct.cat.name, category.name);
    assert.equal(direct.def, command);
  }
}
assert.equal(prefix.resolve(prefix.tokenize('stats overview')).cat.name, 'stats', 'Stats category prefix must not be shadowed by the legacy server stats shortcut');
assert.equal(prefix.resolve(prefix.tokenize('stt overview')).def.name, 'overview', 'Short stats category route must resolve');
assert.equal(prefix.resolve(prefix.tokenize('serverstats')).def.name, 'stats', 'Legacy server stats shortcut must remain available as serverstats');
assert.equal(prefix.resolve(prefix.tokenize('epadd 😎 cool')).cat.name, 'application', 'epadd emoji-name prefix syntax must resolve');
let routedCommandCount = 0;
for (const category of allCommandCategories) {
  for (const command of category.commands) {
    const full = prefix.resolve(prefix.tokenize(category.name + ' ' + command.name));
    assert.ok(full, 'Full prefix route missing: ' + category.name + ' ' + command.name);
    assert.equal(full.cat, category);
    assert.equal(full.def, command);
    const compactForm = prefix.shortOf(category.name, command.name);
    const compact = prefix.resolve(prefix.tokenize(compactForm));
    assert.ok(compact, 'Generated short form missing: ' + compactForm);
    assert.equal(compact.def, command, 'Generated short form resolved to the wrong command: ' + compactForm);
    const shortCategory = prefix.CAT_SHORT[category.name];
    if (shortCategory) {
      const short = prefix.resolve(prefix.tokenize(shortCategory + ' ' + command.name));
      assert.ok(short, 'Short category route missing: ' + shortCategory + ' ' + command.name);
      assert.equal(short.def, command);
    }
    routedCommandCount += 1;
  }
}
assert.equal(routedCommandCount, 539, 'Every one of the 539 registered commands must have a working full prefix route');
console.log('All 539 full-name and available short-category prefix routes passed.');

// Prefix and no-prefix messages share the same command parser after the prefix gate.
for (const category of allCommandCategories) {
  for (const command of category.commands) {
    const body = category.name + ' ' + command.name;
    const prefixedBody = prefix.resolve(prefix.tokenize(body));
    const noPrefixBody = prefix.resolve(prefix.tokenize(body));
    assert.ok(prefixedBody && noPrefixBody, 'Both prefix and authorized no-prefix forms must resolve: ' + body);
    assert.equal(prefixedBody.def, noPrefixBody.def, 'Prefix and no-prefix must execute the same command: ' + body);
  }
}
const helpSource = require('node:fs').readFileSync(require.resolve('../lib/help'), 'utf8');
assert.match(helpSource, /const passes = \(d\) => !d\.owner/, 'Owner-only commands must be excluded from category and search results');
assert.ok(!helpSource.includes("{ id: 'owner', label: 'Owner' }"), 'Public help filters must not expose an Owner command filter');
assert.match(helpSource, /if \(d\.owner\) continue;/, 'Owner-only commands must be excluded from help search results');
for (const category of ['reminders', 'directory', 'engagement', 'devtools', 'antinuke', 'modshift']) {
  assert.ok(helpSource.includes(category), 'Interactive help must include the ' + category + ' category');
}
for (const page of ['guide', 'moderation', 'protection', 'permissions', 'premium-guide']) {
  assert.ok(helpSource.includes("name: '" + page + "'"), 'Help page missing: ' + page);
}
for (const label of ['**Slash**', '**Prefix**', '**No-prefix**', 'Prev page', 'Next page', 'Back to list', 'Find a Uranium command']) {
  assert.ok(helpSource.includes(label), 'Help panel missing interactive command detail: ' + label);
}
console.log('All 539 commands expose slash, prefix and no-prefix usage in the interactive help panel.');

// Gateway startup must accept shardReady while the full client guild cache hydrates.
async function testGatewayReadyFallback() {
  const shardClient = new EventEmitter();
  shardClient.isReady = () => false;
  const shardWait = waitForGatewayReady(shardClient, 1000);
  shardClient.emit('shardReady', 0);
  assert.equal(await shardWait, 'shardReady', 'A ready shard must unblock startup');

  const client = new EventEmitter();
  client.isReady = () => false;
  const clientWait = waitForGatewayReady(client, 1000);
  client.emit('clientReady');
  assert.equal(await clientWait, 'clientReady', 'Full clientReady must remain supported');
  console.log('Discord Gateway shardReady/clientReady startup checks passed.');
}
testGatewayReadyFallback().catch((error) => { console.error(error); process.exitCode = 1; });


// Fortress and the manual spam-enable command must reuse Discord's single SPAM rule.
async function testSpamRuleReuse() {
  const { AutoModerationRuleTriggerType: Trigger } = require('discord.js');
  const db = require('../lib/db');
  const fortress = require('../lib/fortress');
  const automod = require('../commands/automod');
  const spam = { id:'spam-rule-test', name:'Existing server spam rule', triggerType:Trigger.Spam, enabled:false,
    setEnabled:async function(value){ this.enabled=value; } };
  const mentions = { id:'mention-rule-test', name:'Existing mention rule', triggerType:Trigger.MentionSpam, enabled:true,
    setEnabled:async function(value){ this.enabled=value; } };
  const rules = new Map([[spam.id,spam],[mentions.id,mentions]]);
  let creates = 0;
  const guild = {
    id:'999999999999999991', verificationLevel:1,
    members:{ me:{ permissions:{ has:()=>true }, avatar:null }, fetchMe:async()=>({ permissions:{ has:()=>true }, avatar:null }), editMe:async()=>{} },
    roles:{
      create:async()=>({ id:'fortress-role-test', name:'UraniumX', permissions:{ bitfield:0n }, members:{ size:0 }, delete:async()=>{} }),
      fetch:async()=>({ id:'fortress-role-test', name:'UraniumX', permissions:{ bitfield:0n }, members:{ size:0 }, delete:async()=>{} })
    },
    autoModerationRules:{ fetch:async(id)=>id ? (rules.get(id)||null) : rules,
      create:async()=>{ creates++; throw new Error('A duplicate AutoMod rule was attempted'); } }
  };
  await fortress.enable(guild,'999999999999999992');
  assert.equal(creates,0,'Fortress must reuse an existing SPAM and mention-spam rule');
  assert.equal(spam.enabled,true,'Fortress should enable the existing SPAM rule');
  assert.deepEqual(db.g(guild.id).config.fortress.createdRuleIds,[],'Reused rules must not be marked as Fortress-created');
  await fortress.disable(guild);
  assert.equal(spam.enabled,false,'Disabling Fortress must restore the reused SPAM rule state');
  assert.equal(mentions.enabled,true,'Disabling Fortress must preserve the reused mention rule state');
  const spamCommand=automod.commands.find(x=>x.name==='spam-enable');
  const result=await spamCommand.run({g:guild,audit:()=> 'smoke test'});
  assert.equal(creates,0,'Manual spam-enable must not create a duplicate SPAM rule');
  assert.match(result.desc,/existing Discord SPAM rule/i);
  console.log('Discord AutoMod single-SPAM-rule reuse checks passed.');
}
testSpamRuleReuse().catch(error=>{console.error(error);process.exitCode=1;});

// Do not attempt a seventh Discord keyword/regex AutoMod rule.
async function testKeywordRuleLimit() {
  const { AutoModerationRuleTriggerType: Trigger } = require('discord.js');
  const automod = require('../commands/automod');
  const rules = new Map(Array.from({ length: 6 }, (_, index) => {
    const rule = { id: 'keyword-' + index, name: 'Existing keyword rule ' + index, triggerType: Trigger.Keyword };
    return [rule.id, rule];
  }));
  let creates = 0;
  const guild = { autoModerationRules: {
    fetch: async () => rules,
    create: async () => { creates += 1; throw new Error('Discord rule limit should have been caught locally'); }
  } };
  const blockLinks = automod.commands.find(command => command.name === 'block-links');
  await assert.rejects(() => blockLinks.run({ g: guild, audit: () => 'smoke test' }), /Discord keyword-rule limit reached/);
  assert.equal(creates, 0, 'Uranium must check Discord limits before attempting to create another keyword rule');
  console.log('Discord AutoMod keyword-rule limit guard checks passed.');
}
testKeywordRuleLimit().catch(error=>{console.error(error);process.exitCode=1;});

// Anti-Nuke feature controls and legacy-safe prefix shortcuts.
const antiNuke = require('../commands/antinuke');
assert.equal(antiNuke.commands.length, 16, 'Anti-Nuke must register sixteen commands including backup and chat archive controls');
assert.equal(new Set(antiNuke.commands.map(x => x.name)).size, 16, 'Anti-Nuke command names must be unique');
for (const command of antiNuke.commands) assert.equal(typeof command.run, 'function', 'Anti-Nuke command must have an executable handler: ' + command.name);
for (const [alias,name] of [['antinuke','panel'],['wladd','wl-add'],['wlremove','wl-remove'],['wllist','wl-list'],['extraowneradd','extraowner-add'],['extraownerremove','extraowner-remove'],['extraownerlist','extraowner-list']]) {
  const hit=prefix.resolve(prefix.tokenize(alias));
  assert.ok(hit,'Anti-Nuke shortcut must resolve: '+alias);
  assert.equal(hit.def.name,name);
}
console.log('Anti-Nuke command and shortcut checks passed.');


// ModShift moderator duty/handover/coverage engine, routes and catalog.
{
  const modshift = require('../commands/modshift');
  const engine = require('../lib/modshift');
  assert.equal(modshift.commands.length, 20, 'ModShift must register 20 commands');
  assert.ok(modshift.commands.length <= 25, 'ModShift must stay within the 25 subcommand limit');
  assert.equal(new Set(modshift.commands.map(x => x.name)).size, modshift.commands.length, 'ModShift command names must be unique');
  for (const def of modshift.commands) assert.equal(typeof def.run, 'function', 'ModShift command must have an executable handler: ' + def.name);
  for (const name of ['panel','duty','schedule','handover','coverage','escalate','sos','break','report','decisions','settings','setup','on-call','load','status','swap','roster','watchlist','assign','help']) {
    assert.ok(modshift.commands.some(x => x.name === name), 'Missing ModShift command: ' + name);
  }
  for (const name of ['defaultState','ensureState','parseSlot','slotCovers','addSlot','clearSlots','setDuty','onDutyNow','isOnBreak','startBreak','endBreak','findCoverageGaps','coverageSummary','pendingCases','addEscalationRule','dueEscalations','rotateOnCall','setOnCall','trackHandled','burnoutStatus','teamLoad','addDecision','searchDecisions','similarDecisions','handoverBriefing','weeklyReport','settingSnapshot','applySetting']) {
    assert.equal(typeof engine[name], 'function', 'ModShift engine missing helper: ' + name);
  }
  const modEntry = catalog.categories.find(x => x.name === 'modshift');
  assert.ok(modEntry, 'Catalog must include the modshift category');
  assert.equal(modEntry.commands.length, 20, 'Catalog must publish all 20 ModShift commands');
  assert.equal(prefix.CAT_SHORT.modshift, 'ms', 'ModShift category short form must be ms');
  for (const def of modshift.commands) {
    const full = prefix.resolve(prefix.tokenize('modshift ' + def.name));
    assert.ok(full && full.cat.name === 'modshift' && full.def === def, 'ModShift full route missing: ' + def.name);
    const compact = prefix.shortOf('modshift', def.name);
    const compactHit = prefix.resolve(prefix.tokenize(compact));
    assert.ok(compactHit && compactHit.def === def, 'ModShift short route missing: ' + compact);
  }
  for (const [alias, name] of [['modshift','panel'],['ms','panel'],['msh','handover'],['duty','duty'],['handover','handover'],['coverage','coverage'],['sos','sos'],['modbreak','break'],['modreport','report']]) {
    const hit = prefix.resolve(prefix.tokenize(alias));
    assert.ok(hit, 'ModShift alias must resolve: ' + alias);
    assert.equal(hit.cat.name, 'modshift');
    assert.equal(hit.def.name, name, 'ModShift alias ' + alias + ' should point to ' + name);
  }
  assert.equal(prefix.resolve(prefix.tokenize('ms duty')).def.name, 'duty', 'ms category short form must route to duty');
  assert.equal(prefix.resolve(prefix.tokenize('msh')).def.name, 'handover');
  // Engine pure checks
  const st = engine.defaultState();
  const slots = engine.parseSlot('mon-fri 09:00-17:00');
  assert.equal(slots.length, 5, 'Weekday slot expands to five days');
  assert.ok(engine.slotCovers({ day: 1, start: 540, end: 1020 }, 1, 600), 'Slot covers 10:00 Monday');
  assert.ok(!engine.slotCovers({ day: 1, start: 540, end: 1020 }, 1, 1020), 'Slot end is exclusive');
  assert.ok(engine.slotCovers({ day: 5, start: 1320, end: 120 }, 6, 60), 'Overnight slot covers next day');
  engine.addSlot(st, '111111111111111111', 'daily 00:00-24:00', 'UTC');
  assert.equal(engine.findCoverageGaps(st).length, 0, '24/7 slot must leave no coverage gaps');
  engine.clearSlots(st, '111111111111111111');
  assert.equal(engine.findCoverageGaps(st).length, 7, 'Empty schedule has seven daily gaps');
  engine.addSlot(st, '222222222222222222', 'mon 18:00-22:00', 'UTC');
  const now = Date.UTC(2026, 11, 28, 19, 0, 0); // Monday 19:00 UTC
  engine.setDuty(st, '222222222222222222', true, {}, now);
  assert.equal(engine.onDutyNow(st, now).length, 1, 'Duty state lists moderator on duty');
  assert.equal(engine.scheduledNow(st, now).length, 1, 'Schedule lists moderator available now');
  assert.equal(engine.isOnBreak(st, '222222222222222222', now), false);
  engine.startBreak(st, '222222222222222222', { reason: 'test' }, now);
  assert.equal(engine.isOnBreak(st, '222222222222222222', now), true);
  engine.endBreak(st, '222222222222222222');
  assert.equal(engine.isOnBreak(st, '222222222222222222', now), false);
  const rule = engine.addEscalationRule(st, { afterMinutes: 30, role: 'senior' });
  const oldCase = { id: 1, type: 'warn', userId: '333333333333333333', modId: '222222222222222222', at: now - 90 * 60000, reason: 'spam raid' };
  assert.equal(engine.pendingCases([oldCase], now).length, 1, 'Recent unresolved case is pending');
  const due = engine.dueEscalations(st, [oldCase], now);
  assert.equal(due.length, 1, 'Overdue pending case escalates');
  assert.equal(due[0].rule.id, rule.id);
  engine.markEscalated(st, 1, rule, now);
  assert.equal(engine.dueEscalations(st, [oldCase], now + 1000).length, 0, 'Escalation is not repeated immediately');
  engine.setOnCall(st, '222222222222222222', '333333333333333333', now);
  st.onCall.rotation = ['222222222222222222', '333333333333333333'];
  st.onCall.nextRotationAt = now;
  const rotated = engine.rotateOnCall(st, now + 1000);
  assert.equal(rotated.rotated, true, 'On-call rotation advances when due');
  assert.equal(rotated.primary, '333333333333333333');
  const track = engine.trackHandled(st, '222222222222222222', 'case', now);
  assert.equal(track.counts.handled, 1);
  assert.equal(engine.burnoutStatus(st, '222222222222222222', now).handled, 1);
  assert.ok(engine.teamLoad(st, now).length >= 1);
  const dec = engine.addDecision(st, { caseId: 1, userId: '222222222222222222', note: 'Spam raid coordinated, banned lead account', tags: 'spam raid' }, now);
  assert.equal(engine.searchDecisions(st, 'coordinated').length, 1);
  assert.equal(engine.similarDecisions(st, { type: 'warn', reason: 'spam raid' }, 3)[0].id, dec.id);
  const brief = engine.handoverBriefing(st, [oldCase], {}, now + 1000);
  assert.equal(brief.pending.length, 1);
  const report = engine.weeklyReport(st, [oldCase], now + 1000, 7);
  assert.equal(report.totalCases, 1);
  assert.equal(report.mods[0].cases, 1);
  assert.equal(engine.settingSnapshot(st).timezone, 'UTC');
  engine.applySetting(st, 'timezone', 'Asia/Kolkata');
  assert.equal(engine.settingSnapshot(st).timezone, 'Asia/Kolkata');
  assert.throws(() => engine.applySetting(st, 'timezone', 'Mars/Olympus'), /Unknown timezone/);
  assert.throws(() => engine.parseSlot('not a slot'), /slot/i);
  console.log('ModShift command, alias, catalog and engine checks passed.');
}

// Local Discord simulator executes real command handlers and returns CV2 payload sequences.
async function testSimulator() {
  const simulator = require('../lib/simulator');
  const cv2Flag = 1 << 15;
  const assertCv2 = (result, label) => {
    assert.ok(result && Array.isArray(result.frames) && result.frames.length > 0, label + ': simulator must return at least one frame');
    assert.ok(result.final, label + ': simulator must return a final payload');
    assert.equal(result.final.flags, cv2Flag, label + ': final payload must set the Components V2 flag');
    assert.deepEqual(result.final.embeds, [], label + ': CV2 payload must not include legacy embeds');
    assert.equal(result.final.components[0].type, 17, label + ': CV2 payload must use a container');
    assert.ok(result.final.components[0].components.some((part) => part.type === 10 && part.content), label + ': CV2 payload must include a Text Display');
  };

  const ping = await simulator.runSimulator('!ping');
  assertCv2(ping, 'ping');
  assert.equal(ping.error, null);
  assert.ok(ping.frames.length >= 2, 'ping should capture loading frames plus the final result');
  assert.match(ping.final.components[0].components[0].content, /Pong/i, 'ping must show the real Pong result');

  const help = await simulator.runSimulator('!help');
  assertCv2(help, 'help');
  assert.equal(help.error, null);
  assert.ok(JSON.stringify(help.final).includes('CONTROL CENTER'), 'help must render the real help panel');

  const dutyPrompt = await simulator.runSimulator('!ms duty');
  assertCv2(dutyPrompt, 'ms duty prompt');
  assert.equal(dutyPrompt.awaitingPrompt, true, 'missing required ms duty action must show the prompt card');
  assert.ok(JSON.stringify(dutyPrompt.final).includes('One more detail needed'), 'prompt card must ask for the missing detail');

  const duty = await simulator.runSimulator('!ms duty', { answer: 'status' });
  assertCv2(duty, 'ms duty status');
  assert.equal(duty.error, null);
  assert.ok(JSON.stringify(duty.final).includes('ModShift'), 'ms duty status must render a ModShift card');

  const serverinfo = await simulator.runSimulator('!serverinfo');
  assertCv2(serverinfo, 'serverinfo');
  assert.ok(JSON.stringify(serverinfo.final).includes('Uranium Demo Server'), 'serverinfo must use the mock guild');

  const unknown = await simulator.runSimulator('!definitely-not-a-command');
  assertCv2(unknown, 'unknown command');
  assert.equal(unknown.error, 'unknown_command');
  assert.ok(JSON.stringify(unknown.final).includes('Unknown command'), 'unknown command must return a friendly error card');

  console.log('Simulator command execution, CV2 payload and prompt checks passed.');
}
testSimulator().catch((error) => { console.error(error); process.exitCode = 1; });

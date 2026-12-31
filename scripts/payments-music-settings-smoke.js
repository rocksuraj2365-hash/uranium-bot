// Smoke tests for the payment store, automod engine, guild settings and music helpers.
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'uranium-pay-'));
process.env.DATA_DIR = tmp;
process.env.UPI_ID = 'test@upi';
process.env.UPI_PAYEE_NAME = 'Uranium';
process.env.URANIUM_SIMULATOR_DB = '0';

const payments = require('../lib/payments');
const store = require('../lib/payment-store');
const automod = require('../lib/automod');
const music = require('../lib/music');
const db = require('../lib/db');

(async () => {
  // Plans & UPI helpers
  assert.strictEqual(payments.PLAN_LIST.length, 4);
  assert.strictEqual(payments.getPlan('premium_monthly').price, 39);
  assert.strictEqual(payments.getPlan('nope'), null);
  const link = payments.upiLink({ upiId: 'test@upi', payeeName: 'Uranium', amount: 39, orderId: 'UR123' });
  assert.ok(link.startsWith('upi://pay?') && link.includes('pa=test%40upi') && link.includes('am=39.00') && link.includes('cu=INR'));
  assert.strictEqual(payments.validUtr('4023 1234 5678'), true);
  assert.strictEqual(payments.validUtr('abc'), false);
  assert.strictEqual(payments.validUtr('123456789012'), true);
  assert.strictEqual(payments.gatewayEnabled(), false);

  // Payment store: order lifecycle + entitlement
  await store.init();
  const order = await store.createOrder({ userId: '111111111111111111', guildId: '222222222222222222', plan: 'premium_monthly', amountInr: 39 });
  assert.ok(order.id.startsWith('UR') && order.status === 'pending');
  let updated = await store.updateOrder(order.id, { utr: '402312345678', status: 'awaiting_verification' });
  assert.strictEqual(updated.status, 'awaiting_verification');
  assert.strictEqual((await store.findOrderByUtr('402312345678')).id, order.id);
  let dupBlocked = false;
  try { await store.createOrder({ userId: '111111111111111112', plan: 'noprefix', amountInr: 20 }); } catch { /* ok */ }
  const o2 = await store.createOrder({ userId: '111111111111111112', plan: 'noprefix', amountInr: 20 });
  dupBlocked = false;
  try { await store.updateOrder(o2.id, { utr: '402312345678' }); } catch { dupBlocked = true; }
  assert.strictEqual(dupBlocked, true, 'duplicate UTR must be rejected by the unique index');
  const ent = await store.addEntitlement({ userId: order.userId, guildId: order.guildId, plan: order.plan, grants: ['premium', 'noprefix'], paymentId: order.id, expiresAt: Date.now() + 86400000 });
  assert.deepStrictEqual(ent.grants, ['premium', 'noprefix']);
  updated = await store.updateOrder(order.id, { status: 'verified', verified_at: Date.now(), granted: 1 });
  assert.strictEqual(updated.status, 'verified'); assert.strictEqual(updated.granted, true);
  assert.strictEqual((await store.ordersByUser(order.userId)).length, 1);
  assert.strictEqual((await store.allActiveEntitlements()).length, 1);
  await store.revokeForPayment(order.id);
  assert.strictEqual((await store.allActiveEntitlements()).length, 0);

  // Automod engine
  const rec = { id: 'g1', config: { automod: { ...automod.DEFAULTS, enabled: true, blockInvites: true, blockLinks: true, capsEnabled: true, capsPercent: 70, badWordsEnabled: true, badWords: ['scam'], mentionSpamEnabled: true, mentionLimit: 3, spamEnabled: false } } };
  const member = { id: 'u1', permissions: { has: () => false }, roles: { cache: new Map() } };
  assert.strictEqual(automod.evaluate({ content: 'hello there', member, channelId: 'c1', guildRecord: rec }), null);
  assert.strictEqual(automod.evaluate({ content: 'join discord.gg/abc123', member, channelId: 'c1', guildRecord: rec }).rule, 'invites');
  assert.strictEqual(automod.evaluate({ content: 'see https://example.com', member, channelId: 'c1', guildRecord: rec }).rule, 'links');
  assert.strictEqual(automod.evaluate({ content: 'THIS IS ALL CAPS MESSAGE', member, channelId: 'c1', guildRecord: rec }).rule, 'caps');
  assert.strictEqual(automod.evaluate({ content: 'this is a scam link', member, channelId: 'c1', guildRecord: rec }).rule, 'bad-words');
  assert.strictEqual(automod.evaluate({ content: '<@111111111111111111> <@222222222222222222> <@333333333333333333> hi', member, channelId: 'c1', guildRecord: rec }).rule, 'mention-spam');
  assert.strictEqual(automod.evaluate({ content: 'discord.gg/abc', member, channelId: 'c1', guildRecord: { id: 'g2', config: { automod: { ...rec.config.automod, enabled: false } } } }), null);
  const spamRec = { id: 'g3', config: { automod: { ...automod.DEFAULTS, enabled: true, blockInvites: false, spamEnabled: true, spamThreshold: 3, spamWindowSec: 10, capsEnabled: false, badWordsEnabled: false, mentionSpamEnabled: false } } };
  const t = Date.now();
  assert.strictEqual(automod.evaluate({ content: 'a', member, channelId: 'c1', guildRecord: spamRec, now: t, userKey: 'spam1' }), null);
  assert.strictEqual(automod.evaluate({ content: 'b', member, channelId: 'c1', guildRecord: spamRec, now: t + 100, userKey: 'spam1' }), null);
  assert.strictEqual(automod.evaluate({ content: 'c', member, channelId: 'c1', guildRecord: spamRec, now: t + 200, userKey: 'spam1' }).rule, 'spam');

  // Guild settings (bot side)
  const gs = require('../lib/guild-settings');
  const fakeGuild = { id: '333333333333333333', channels: { cache: new Map([['444444444444444444', { id: '444444444444444444' }]]) } };
  let res = gs.applySettings(fakeGuild, {
    prefix: '?', welcome: { enabled: true, channel: '444444444444444444', message: 'Hi {user} on {server}' },
    automod: { enabled: true, blockInvites: true, badWords: ['bad', 'worse'], action: 'timeout', timeoutMinutes: 15, spamThreshold: 4 },
    logs: { modlog: '444444444444444444', messageLog: '444444444444444444' },
    modshift: { timezone: 'Asia/Kolkata', alertsChannel: '444444444444444444', escalationEnabled: true },
    music: { defaultStation: 'lush', defaultVolume: 35, djRole: '555555555555555555' },
    tickets: { panelChannelId: '444444444444444444', panelTitle: 'Need help?' },
  }, '999999999999999999');
  assert.ok(res.changed.includes('prefix') && res.changed.includes('automod'));
  const cfg = db.g(fakeGuild.id).config;
  assert.strictEqual(cfg.prefix, '?'); assert.strictEqual(cfg.welcomeChannel, '444444444444444444'); assert.strictEqual(cfg.automod.action, 'timeout');
  assert.deepStrictEqual(cfg.automod.badWords, ['bad', 'worse']); assert.strictEqual(cfg.music.defaultVolume, 35);
  assert.strictEqual(db.g(fakeGuild.id).modshift.timezone, 'Asia/Kolkata');
  assert.strictEqual(db.g(fakeGuild.id).settingsAudit.slice(-1)[0].by, '999999999999999999');
  const read = gs.readSettings(fakeGuild);
  assert.strictEqual(read.prefix, '?'); assert.strictEqual(read.automod.timeoutMinutes, 15); assert.strictEqual(read.music.defaultStation, 'lush');
  assert.strictEqual(read.logs.messageLog, '444444444444444444'); assert.strictEqual(read.modshift.timezone, 'Asia/Kolkata');
  let bad = false; try { gs.applySettings(fakeGuild, { prefix: 'toolongprefix' }); } catch { bad = true; } assert.strictEqual(bad, true);
  bad = false; try { gs.applySettings(fakeGuild, { automod: { action: 'nuke' } }); } catch { bad = true; } assert.strictEqual(bad, true);
  bad = false; try { gs.applySettings(fakeGuild, { welcome: { channel: 'not-a-snowflake' } }); } catch { bad = true; } assert.strictEqual(bad, true);

  // Music helpers
  assert.ok(music.STATIONS.length >= 12);
  assert.strictEqual(music.byKey('lush')[0], 'lush');
  assert.strictEqual(music.nextStation({ url: music.byKey('lush')[2] }).key, music.byKey(music.STATIONS[music.STATIONS.findIndex((s) => s[0] === 'lush') + 1][0])[0]);
  assert.strictEqual(music.musicDefaults(fakeGuild.id).station, 'lush');
  assert.strictEqual(music.musicDefaults(fakeGuild.id).volume, 35);
  assert.strictEqual(music.canControl({ permissions: { has: () => false }, roles: { cache: new Map([['555555555555555555', {}]]) } }, fakeGuild.id), true);
  assert.strictEqual(music.canControl({ permissions: { has: () => false }, roles: { cache: new Map() } }, fakeGuild.id), false);
  assert.strictEqual(music.canControl({ permissions: { has: (p) => p === 'ManageGuild' }, roles: { cache: new Map() } }, fakeGuild.id), true);
  assert.strictEqual(typeof music.ytdlp.available(), 'boolean');
  const panel = music.panel({ id: 'nope' });
  assert.ok(panel && Array.isArray(panel.components));

  // Invite URL + guild join welcome card
  process.env.DISCORD_CLIENT_ID = '1566388346723242024';
  process.env.PUBLIC_BASE_URL = 'https://uranium.go.altare.global';
  const invite = require('../lib/invite');
  const inv = invite.inviteUrl();
  assert.ok(inv.startsWith('https://discord.com/oauth2/authorize?client_id=1566388346723242024'));
  assert.ok(inv.includes('scope=bot+applications.commands') && inv.includes('permissions='));
  const welcome = require('../lib/welcome');
  const card = welcome.buildGuildWelcome({ id: fakeGuild.id, name: 'Test Server' }, false);
  const cardJson = JSON.stringify(card);
  assert.ok(card.flags && Array.isArray(card.components));
  assert.ok(cardJson.includes('oauth2/authorize') && cardJson.includes('Open Dashboard') && cardJson.includes('Support Server'));
  assert.ok(cardJson.includes('Test Server') && cardJson.includes('check'));
  const dm = JSON.stringify(welcome.buildGuildWelcome({ id: fakeGuild.id, name: 'Test Server' }, true));
  assert.ok(dm.includes('Thanks for adding Uranium, Test Server'));

  await store.close();
  await db.close().catch(() => {});
  console.log('Payments, automod, guild settings and music helper smoke tests passed.');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

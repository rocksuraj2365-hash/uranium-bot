// Automated all-commands harness. Executes every Uranium command handler against a rich,
// fully local mock Discord interaction. No Discord, HTTP, voice or filesystem side effects.
process.env.URANIUM_SIMULATOR_DB = '1';
process.env.AI_ENABLED = 'false';
process.env.DATA_DIR = `/tmp/uranium-command-harness-${process.pid}`;
process.env.OWNER_IDS = '200000000000000001';
process.env.BOT_REPORT_CHANNEL_ID = '400000000000000001';
process.env.BOT_FEEDBACK_CHANNEL_ID = '400000000000000001';
delete process.env.DATABASE_URL;
delete process.env.LAVALINK_HOST;
delete process.env.LAVALINK_PASSWORD;
delete process.env.PUBLIC_BASE_URL;

const fs = require('node:fs');
const { EventEmitter } = require('node:events');
const { Collection, PermissionsBitField, ChannelType, EmbedBuilder, AutoModerationRuleTriggerType: TT } = require('discord.js');

const GUILD_ID = '100000000000000001';
const USER_ID = '200000000000000001';
const TARGET_ID = '200000000000000002';
const BOT_ID = '300000000000000001';
const APP_ID = '300000000000000002';
const CHANNEL_ID = '400000000000000001';
const SECOND_CHANNEL_ID = '400000000000000002';
const VOICE1_ID = '400000000000000003';
const VOICE2_ID = '400000000000000004';
const CATEGORY_ID = '400000000000000005';
const THREAD_ID = '400000000000000006';
const ROLE_TARGET_ID = '500000000000000001';
const ROLE_MOD_ID = '500000000000000002';
const ROLE_BOT_ID = '500000000000000003';
const MESSAGE_ID = '600000000000000001';
const RULE_ID = '700000000000000001';
const EVENT_ID = '800000000000000001';
const WEBHOOK_ID = '900000000000000001';
const EMOJI_ID = '900000000000000002';
const AVATAR = 'https://cdn.discordapp.com/embed/avatars/0.png';
const BOT_AVATAR = 'https://cdn.discordapp.com/embed/avatars/5.png';
const CDN_IMAGE = 'https://cdn.discordapp.com/avatars/200000000000000002/a.png';
const FULL_PERMS = new PermissionsBitField(PermissionsBitField.All);
const PNG_BYTES = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);

// Block all network access; return a tiny valid PNG for image-fetching code paths.
function fakeResponse(bytes = PNG_BYTES, status = 200, type = 'image/png') {
  const body = {
    getReader() {
      let sent = false;
      return {
        async read() { if (sent) return { done: true, value: undefined }; sent = true; return { done: false, value: new Uint8Array(bytes) }; },
        async cancel() {}, releaseLock() {},
      };
    },
  };
  return {
    ok: status >= 200 && status < 300, status,
    headers: { get: (name) => { const key = String(name).toLowerCase(); if (key === 'content-type') return type; if (key === 'content-length') return String(bytes.length); return null; } },
    async arrayBuffer() { return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); },
    async text() { return ''; }, body,
  };
}
global.fetch = async (url) => {
  const value = String(url || '');
  if (value.includes('api.iconify.design')) return fakeResponse(Buffer.from(''), 404, 'text/plain');
  return fakeResponse();
};

// The restart command schedules process.exit(0); record it instead of ending the harness early.
const realExit = process.exit.bind(process);
const exitCalls = [];
process.exit = (code) => { exitCalls.push(code); };

const prefix = require('../lib/prefix');
const ui = require('../lib/ui');
require('../lib/ui2');
const db = require('../lib/db');
const { UserError } = require('../lib/util');
const music = require('../lib/music');

const CAT_NAMES = ['member', 'message', 'channel', 'role', 'voice', 'server', 'automod', 'info', 'music', 'ai', 'premium', 'license', 'utility', 'community', 'fun', 'servertools', 'support', 'template', 'security', 'application', 'stats', 'reminders', 'directory', 'engagement', 'devtools', 'antinuke', 'modshift'];
const cats = CAT_NAMES.map((name) => require('../commands/' + name));
Object.assign(prefix.CAT_SHORT, { stats: 'stt', utility: 'ut', community: 'cm', fun: 'fn', servertools: 'st', support: 'sp', template: 'tpl', security: 'sec', reminders: 'rem', directory: 'dir', engagement: 'eng', devtools: 'dev', antinuke: 'an', modshift: 'ms' });
for (const cat of cats) {
  for (const command of cat.commands) for (const option of command.opts || []) if (option.n === 'reason') option.req = false;
  cat.map = new Map(cat.commands.map((command) => [command.name, command]));
}
const byName = new Map(cats.map((cat) => [cat.name, cat]));
require('../lib/patch')(byName);
Object.assign(prefix.CURATED, { ai: 'ai ask', aichan: 'ai channel', aion: 'ai toggle', aistatus: 'ai status', aireset: 'ai reset' });
prefix.CAT_SHORT.ai = 'ai';
Object.assign(prefix.CURATED, { play: 'music play', stop: 'music stop', pause: 'music pause', resume: 'music resume', vol: 'music volume', now: 'music nowplaying', radio: 'music stations', mpanel: 'music panel', mjoin: 'music join', mleave: 'music leave', m247: 'music twentyfour7', mstatus: 'music status', mskip: 'music skip', mqueue: 'music queue' });
prefix.CAT_SHORT.music = 'mu';
prefix.init(cats);
const premium = byName.get('premium');
const np = require('../lib/np');
const npDef = premium.map.get('noprefix');
npDef.opts = np.opts; npDef.run = np.run; npDef.desc = 'Premium: give or remove no-prefix access';

// External voice/Lavalink service stubs. Commands still run their real handlers and payloads.
music.join = async (guild, channelId) => ({ guildId: guild.id, channelId, station: null, conn: { state: { status: 'READY' } }, player: { state: { status: 0 }, stop() {}, pause() {}, unpause() {}, play() {} } });
music.play = async (guild, channelId, station) => ({ ...(await music.join(guild, channelId)), station });

const permsCache = new Map();
function permsForTarget(target, guild) {
  if (!target) return FULL_PERMS;
  if (target === guild || target.id === guild.id) return new PermissionsBitField(['SendMessages', 'ReadMessageHistory']);
  return FULL_PERMS;
}
function timeoutError() { const e = new Error('time'); e.code = 'COMPONENT_COLLECTOR_TIMEOUT'; return e; }
function makeCollector() {
  const emitter = new EventEmitter();
  emitter.stopped = false;
  emitter.stop = (reason) => {
    if (emitter.stopped) return;
    emitter.stopped = true;
    process.nextTick(() => emitter.emit('end', new Collection(), reason || 'stopped'));
  };
  const timer = setImmediate(() => {
    if (emitter.stopped) return;
    emitter.stopped = true;
    emitter.emit('end', new Collection(), 'time');
  });
  timer.unref?.();
  return emitter;
}

let seq = 100;
const nextId = (base) => String(base + BigInt(seq++));
let messageSeq = 1;

function makeRole(guild, id, name, position, color, permissions) {
  const role = {
    id, name, guild, position, color, managed: false, hoist: false, mentionable: false,
    permissions: permissions instanceof PermissionsBitField ? permissions : new PermissionsBitField(permissions || 0n),
    members: new Collection(), createdTimestamp: Date.now() - 86400000 * 200,
    get hexColor() { return '#' + Number(this.color || 0).toString(16).padStart(6, '0'); },
    toString() { return `<@&${id}>`; },
    async edit(options = {}) {
      if (options.name != null) this.name = options.name;
      if (options.color != null) this.color = options.color;
      if (options.hoist != null) this.hoist = !!options.hoist;
      if (options.mentionable != null) this.mentionable = !!options.mentionable;
      if (options.permissions != null) this.permissions = options.permissions instanceof PermissionsBitField ? options.permissions : new PermissionsBitField(options.permissions);
      return this;
    },
    async setName(v) { this.name = v; return this; },
    async setColor(v) { this.color = v; return this; },
    async setHoist(v) { this.hoist = !!v; return this; },
    async setMentionable(v) { this.mentionable = !!v; return this; },
    async setPosition(v) { this.position = Number(v); return this; },
    async setPermissions(v) { this.permissions = v instanceof PermissionsBitField ? v : new PermissionsBitField(v || 0n); return this; },
    async delete() { this.deleted = true; return this; },
  };
  return role;
}

function makeUser(id, username, bot = false, opts = {}) {
  const user = {
    id, username, globalName: username, displayName: username, bot, discriminator: '0', avatar: null,
    tag: `${username}#0001`, createdTimestamp: Date.now() - 86400000 * 500,
    displayAvatarURL: () => (bot ? BOT_AVATAR : AVATAR),
    avatarURL: () => (bot ? BOT_AVATAR : AVATAR),
    bannerURL: () => opts.banner || null,
    async fetch() { return user; },
    async send() { return makeMessage({ id: CHANNEL_ID, guild: opts.guild }, { content: 'dm' }); },
    toString() { return `<@${id}>`; },
  };
  return user;
}

function makeMessage(channel, payload, overrides = {}) {
  const guild = channel?.guild || overrides.guild;
  const id = overrides.id || `600000000000000${String(messageSeq++).padStart(3, '0')}`;
  const author = overrides.author || overrides.guild?.client?.user || { id: BOT_ID, username: 'Uranium', bot: true, toString: () => `<@${BOT_ID}>` };
  const msg = {
    id, channel, channelId: channel?.id || CHANNEL_ID, guild,
    author, member: overrides.member || null,
    content: overrides.content ?? (typeof payload === 'string' ? payload : (payload?.content || '')),
    createdTimestamp: overrides.createdTimestamp || Date.now(),
    pinned: overrides.pinned ?? false,
    attachments: overrides.attachments || new Collection(),
    embeds: overrides.embeds || [],
    mentions: overrides.mentions || { users: new Collection(), roles: new Collection(), everyone: false },
    reactions: overrides.reactions || { cache: new Collection([['1', { emoji: { name: '👍' } }]]), async removeAll() { this.cache.clear(); } },
    flags: { has: () => false, bitfield: 0 },
    url: `https://discord.com/channels/${guild?.id || GUILD_ID}/${channel?.id || CHANNEL_ID}/${id}`,
    async edit(next) { this.content = next?.content ?? this.content; this.payload = next; return this; },
    async delete() { this.deleted = true; return this; },
    async pin() { this.pinned = true; return this; },
    async unpin() { this.pinned = false; return this; },
    async react() { return this; },
    async reply(next) { return channel.send(next); },
    createMessageComponentCollector: () => makeCollector(),
    async awaitMessageComponent() { throw timeoutError(); },
    async awaitModalSubmit() { throw timeoutError(); },
    toString() { return `<#${channel?.id || CHANNEL_ID}>`; },
    ...overrides,
  };
  return msg;
}

function makeChannel(guild, base, options = {}) {
  const id = options.id || base.id;
  const type = options.type ?? base.type;
  const ch = {
    id, name: options.name || base.name, type, guild, guildId: guild.id,
    topic: options.topic ?? (type === ChannelType.GuildText ? 'Test channel topic' : null),
    nsfw: false, rateLimitPerUser: 0, userLimit: 0, bitrate: 64000, rtcRegion: null,
    parentId: options.parentId || null, position: options.position ?? base.position ?? 0, rawPosition: options.position ?? base.position ?? 0,
    createdTimestamp: Date.now() - 86400000 * 300,
    members: new Collection(),
    isTextBased: () => type === ChannelType.GuildText || type === ChannelType.GuildAnnouncement || type === ChannelType.GuildPublicThread,
    isDMBased: () => false,
    isThread: () => type === ChannelType.GuildPublicThread || type === ChannelType.GuildPrivateThread,
    isVoiceBased: () => type === ChannelType.GuildVoice || type === ChannelType.GuildStageVoice,
    permissionsFor: (target) => permsForTarget(target, guild),
    toString() { return `<#${id}>`; },
    async send(payload) { const msg = makeMessage(ch, payload, { guild }); ch.messages.cache.set(msg.id, msg); return msg; },
    async sendTyping() {},
    async setName(v) { this.name = v; return this; },
    async setTopic(v) { this.topic = v; return this; },
    async setNSFW(v) { this.nsfw = !!v; return this; },
    async setRateLimitPerUser(v) { this.rateLimitPerUser = Number(v) || 0; return this; },
    async setUserLimit(v) { this.userLimit = Number(v) || 0; return this; },
    async setBitrate(v) { this.bitrate = Number(v) || 0; return this; },
    async setRTCRegion(v) { this.rtcRegion = v; return this; },
    async setPosition(v) { this.position = Number(v); return this; },
    async setLocked(v) { this.locked = !!v; return this; },
    async setArchived(v) { this.archived = !!v; return this; },
    async setParent(v) { this.parentId = v?.id || v || null; return this; },
    async clone(opts = {}) {
      const created = makeChannel(guild, this, { id: nextId(400000000000000000n), name: opts.name || this.name, type: this.type, position: this.position });
      guild.channels.cache.set(created.id, created);
      return created;
    },
    async delete() { this.deleted = true; return this; },
    async createInvite(opts = {}) {
      const inv = { code: 'testcode', url: 'https://discord.gg/testcode', uses: 0, maxUses: opts.maxUses || 0, maxAge: opts.maxAge || 0, inviter: guild.client.moderatorUser, channel: ch, async delete() { inv.deleted = true; } };
      guild.invites.cache.set(inv.code, inv);
      return inv;
    },
    async awaitMessages() { throw timeoutError(); },
    async bulkDelete(messages) {
      const col = messages instanceof Collection ? messages : new Collection(messages.map((m) => [m.id, m]));
      return col;
    },
    async fetch() { return ch; },
  };
  ch.permissionOverwrites = {
    cache: new Collection([[guild.id, { id: guild.id, type: 0, allow: new PermissionsBitField(['ViewChannel', 'SendMessages']), deny: new PermissionsBitField(0n) }]]),
    async edit(target, patch) {
      const id = typeof target === 'string' ? target : target?.id || guild.id;
      let entry = ch.permissionOverwrites.cache.get(id);
      if (!entry) { entry = { id, type: 0, allow: new PermissionsBitField(0n), deny: new PermissionsBitField(0n) }; ch.permissionOverwrites.cache.set(id, entry); }
      const allow = new PermissionsBitField(entry.allow.bitfield);
      const deny = new PermissionsBitField(entry.deny.bitfield);
      for (const [k, v] of Object.entries(patch || {})) {
        if (v === true) { allow.add(k); deny.remove(k); }
        else if (v === false) { deny.add(k); allow.remove(k); }
        else if (v === null) { allow.remove(k); deny.remove(k); }
      }
      entry.allow = allow; entry.deny = deny;
      return entry;
    },
    async delete(target) { const id = typeof target === 'string' ? target : target?.id; ch.permissionOverwrites.cache.delete(id); return true; },
    async create(target, patch) { return ch.permissionOverwrites.edit(target, patch); },
  };
  ch.messages = {
    cache: new Collection(),
    async fetch(arg) {
      if (arg && typeof arg === 'object') {
        const col = new Collection();
        const items = [
          makeMessage(ch, { content: 'hello https://example.com' }, { guild, id: '610000000000000001', author: guild.client.moderatorUser, content: 'hello https://example.com' }),
          makeMessage(ch, { content: 'bot announcement' }, { guild, id: '610000000000000002', author: guild.client.user, content: 'bot announcement' }),
          makeMessage(ch, { content: 'look at this https://discord.gg/test <@200000000000000002>' }, { guild, id: '610000000000000003', author: guild.client.targetUser, content: 'look at this https://discord.gg/test <@200000000000000002>', attachments: new Collection([['a1', { id: 'a1', contentType: 'image/png', url: CDN_IMAGE }]]), embeds: [{ image: { url: CDN_IMAGE } }], mentions: { users: new Collection([[TARGET_ID, guild.client.targetUser]]), roles: new Collection(), everyone: false } }),
          makeMessage(ch, { content: 'starts with test' }, { guild, id: '610000000000000004', author: guild.client.moderatorUser, content: 'starts with test' }),
          makeMessage(ch, { content: 'image only' }, { guild, id: '610000000000000005', author: guild.client.targetUser, content: 'image only', attachments: new Collection([['a2', { id: 'a2', contentType: 'image/jpeg', url: CDN_IMAGE }]]) }),
        ];
        for (const m of items) col.set(m.id, m);
        return col;
      }
      const id = String(arg || MESSAGE_ID);
      const msg = makeMessage(ch, { content: 'Test message content' }, { guild, id, author: guild.client.user, pinned: true });
      ch.messages.cache.set(id, msg);
      return msg;
    },
  };
  ch.threads = {
    cache: new Collection(),
    async fetchActive() { return { threads: new Collection(), members: new Collection() }; },
    async fetchArchived() { return { threads: new Collection(), members: new Collection() }; },
    async create(options = {}) {
      const thread = makeChannel(guild, ch, { id: nextId(410000000000000000n), name: options.name || 'thread', type: ChannelType.GuildPublicThread, parentId: ch.id });
      ch.threads.cache.set(thread.id, thread); guild.channels.cache.set(thread.id, thread);
      return thread;
    },
  };
  return ch;
}

function makeWorld() {
  const guild = {
    id: GUILD_ID, name: 'Uranium Harness Guild', description: 'Local mock guild', ownerId: USER_ID,
    memberCount: 42, premiumTier: 1, premiumSubscriptionCount: 3, verificationLevel: 0,
    createdTimestamp: Date.now() - 86400000 * 720, icon: null, banner: null,
    iconURL: () => CDN_IMAGE, bannerURL: () => CDN_IMAGE,
    vanityURLCode: null, systemChannel: null, afkChannel: null, afkTimeout: 300,
    async fetch() { return guild; },
    async setName(v) { this.name = v; return this; },
    async edit(o = {}) { if (o.name) this.name = o.name; if (o.description !== undefined) this.description = o.description; return this; },
    async setVerificationLevel(v) { this.verificationLevel = v; return this; },
    async setDefaultMessageNotifications(v) { this.defaultMessageNotifications = v; return this; },
    async setAFKChannel(v) { this.afkChannel = v; return this; },
    async setAFKTimeout(v) { this.afkTimeout = v; return this; },
    async setSystemChannel(v) { this.systemChannel = v; return this; },
    async leave() { this.left = true; },
    async fetchAuditLogs() {
      const entries = new Collection();
      entries.set('1', { id: '1', action: 1, createdTimestamp: Date.now() - 60000, executor: guild.client.moderatorUser, target: guild.client.targetUser });
      return { entries };
    },
    async fetchWebhooks() {
      const hooks = new Collection();
      hooks.set(WEBHOOK_ID, { id: WEBHOOK_ID, name: 'Test Webhook', channelId: CHANNEL_ID, channel: guild.channels.cache.get(CHANNEL_ID), owner: guild.client.moderatorUser, async delete() { this.deleted = true; } });
      return hooks;
    },
  };
  const everyoneRole = makeRole(guild, GUILD_ID, '@everyone', 0, 0, new PermissionsBitField(0n));
  const targetRole = makeRole(guild, ROLE_TARGET_ID, 'Members', 1, 0x9ca3af, ['ViewChannel', 'SendMessages', 'ReadMessageHistory', 'AddReactions']);
  const modRole = makeRole(guild, ROLE_MOD_ID, 'Moderator', 10, 0x8b5cf6, ['ViewChannel', 'SendMessages', 'ReadMessageHistory', 'AddReactions']);
  const botRole = makeRole(guild, ROLE_BOT_ID, 'Uranium', 50, 0x39d98a, FULL_PERMS);
  guild.roles = {
    cache: new Collection([[everyoneRole.id, everyoneRole], [targetRole.id, targetRole], [modRole.id, modRole], [botRole.id, botRole]]),
    everyone: everyoneRole,
    async fetch(id) { if (id == null) return guild.roles.cache; return guild.roles.cache.get(String(id)) || null; },
    async create(options = {}) {
      const role = makeRole(guild, nextId(500000000000000000n), options.name || 'new-role', 2, options.color || 0, options.permissions || 0n);
      role.hoist = !!options.hoist; role.mentionable = !!options.mentionable;
      guild.roles.cache.set(role.id, role);
      return role;
    },
  };

  const moderatorUser = makeUser(USER_ID, 'Tester', false, { guild });
  const targetUser = makeUser(TARGET_ID, 'TestUser', false, { guild, banner: CDN_IMAGE });
  const botUser = makeUser(BOT_ID, 'Uranium', true, { guild });
  botUser.setActivity = async () => botUser;
  botUser.setPresence = async () => botUser;
  botUser.setAvatar = async () => botUser;
  botUser.setUsername = async () => botUser;

  const client = {
    user: botUser,
    ws: { ping: 42, status: 0 },
    application: {
      id: APP_ID,
      emojis: {
        cache: new Collection(),
        async fetch() { return this.cache; },
        async create(options = {}) { const emoji = { id: nextId(910000000000000000n), name: options.name || 'emoji', animated: false, toString() { return `<:${this.name}:${this.id}>`; }, async delete() {} }; this.cache.set(emoji.id, emoji); return emoji; },
      },
    },
    guilds: { cache: new Collection([[guild.id, guild]]), async fetch(id) { return String(id) === guild.id ? guild : null; } },
    users: {
      cache: new Collection([[moderatorUser.id, moderatorUser], [targetUser.id, targetUser], [botUser.id, botUser]]),
      async fetch(id) {
        const key = String(id);
        if (this.cache.has(key)) return this.cache.get(key);
        if (!/^\d{17,20}$/.test(key)) { const e = new Error('Unknown User'); e.code = 10013; throw e; }
        const user = makeUser(key, 'user_' + key.slice(-4), false, { guild });
        this.cache.set(key, user); return user;
      },
    },
    channels: {
      cache: null,
      async fetch(id) { return guild.channels.cache.get(String(id)) || null; },
    },
    rest: { async get() { return {}; }, async post() { return {}; }, async patch() { return {}; }, async put() { return {}; }, async delete() { return {}; } },
    isReady: () => true,
    on() { return this; }, once() { return this; }, removeListener() { return this; },
  };
  guild.client = client;
  client.moderatorUser = moderatorUser; client.targetUser = targetUser;
  guild.client.user = botUser;

  const textChannel = makeChannel(guild, { id: CHANNEL_ID, name: 'general', type: ChannelType.GuildText, position: 0 });
  const secondChannel = makeChannel(guild, { id: SECOND_CHANNEL_ID, name: 'commands', type: ChannelType.GuildText, position: 1 });
  const voice1 = makeChannel(guild, { id: VOICE1_ID, name: 'General Voice', type: ChannelType.GuildVoice, position: 2 });
  const voice2 = makeChannel(guild, { id: VOICE2_ID, name: 'Lounge Voice', type: ChannelType.GuildVoice, position: 3 });
  const category = makeChannel(guild, { id: CATEGORY_ID, name: 'Text Channels', type: ChannelType.GuildCategory, position: 0 });
  const threadChannel = makeChannel(guild, { id: THREAD_ID, name: 'test-thread', type: ChannelType.GuildPublicThread, position: 4 }, { parentId: CHANNEL_ID });
  threadChannel.messageCount = 5;
  threadChannel.members = {
    cache: new Collection(),
    async add(id) { this.cache.set(String(id), { id: String(id) }); },
    async remove(id) { this.cache.delete(String(id)); },
  };
  threadChannel.join = async () => threadChannel;
  threadChannel.leave = async () => threadChannel;
  guild.channels = {
    cache: new Collection([[textChannel.id, textChannel], [secondChannel.id, secondChannel], [voice1.id, voice1], [voice2.id, voice2], [category.id, category], [threadChannel.id, threadChannel]]),
    async fetch(id) { if (id == null) return guild.channels.cache; return guild.channels.cache.get(String(id)) || null; },
    async create(options = {}) {
      const type = options.type ?? ChannelType.GuildText;
      const ch = makeChannel(guild, { id: nextId(400000000000000000n), name: options.name || 'new-channel', type, position: guild.channels.cache.size }, { name: options.name || 'new-channel', type, parentId: options.parent || options.parentId || null });
      if (options.topic) ch.topic = options.topic;
      guild.channels.cache.set(ch.id, ch);
      return ch;
    },
  };
  client.channels.cache = guild.channels.cache;

  function makeMember(user, role) {
    const rolesCache = new Collection([[everyoneRole.id, everyoneRole], [role.id, role]]);
    const member = {
      id: user.id, user, guild, nickname: user.id === TARGET_ID ? 'TestNick' : null,
      displayName: user.id === TARGET_ID ? 'TestNick' : user.username,
      joinedTimestamp: Date.now() - 86400000 * 40, premiumSince: null,
      permissions: user.bot ? FULL_PERMS : (user.id === USER_ID ? FULL_PERMS : FULL_PERMS),
      roles: {
        cache: rolesCache,
        get highest() { return [...rolesCache.values()].sort((a, b) => b.position - a.position)[0] || everyoneRole; },
        async add(roleOrRoles) {
          for (const r of Array.isArray(roleOrRoles) ? roleOrRoles : [roleOrRoles]) {
            const id = typeof r === 'string' ? r : r?.id;
            const found = guild.roles.cache.get(id); if (found) rolesCache.set(found.id, found);
          }
          return member;
        },
        async remove(roleOrRoles) {
          for (const r of Array.isArray(roleOrRoles) ? roleOrRoles : [roleOrRoles]) {
            const id = typeof r === 'string' ? r : r?.id;
            rolesCache.delete(id);
          }
          return member;
        },
      },
      displayColor: 0, avatarURL: () => AVATAR, displayAvatarURL: () => AVATAR,
      _timedOut: user.id === TARGET_ID,
      communicationDisabledUntilTimestamp: user.id === TARGET_ID ? Date.now() + 3600000 : null,
      isCommunicationDisabled() { return !!this._timedOut && (!this.communicationDisabledUntilTimestamp || this.communicationDisabledUntilTimestamp > Date.now()); },
      async timeout(ms) { this._timedOut = !!ms; this.communicationDisabledUntilTimestamp = ms ? Date.now() + ms : null; return this; },
      async kick() { this.kicked = true; return this; },
      async ban() { this.banned = true; return this; },
      async setNickname(nick) { this.nickname = nick; this.displayName = nick || user.username; return this; },
      async edit(options = {}) { if (options.nick !== undefined) { this.nickname = options.nick; this.displayName = options.nick || user.username; } return this; },
      async send() { return makeMessage(textChannel, { content: 'dm' }, { guild }); },
      voice: {
        channel: user.id === TARGET_ID ? voice1 : voice2, channelId: user.id === TARGET_ID ? voice1.id : voice2.id,
        mute: false, deaf: false, selfMute: false, selfDeaf: false,
        async setMute(v) { this.mute = !!v; return this; },
        async setDeaf(v) { this.deaf = !!v; return this; },
        async setChannel(ch) { this.channel = ch; this.channelId = ch?.id || null; return this; },
        async disconnect() { this.channel = null; this.channelId = null; return this; },
      },
      kickable: true, bannable: true, moderatable: true, manageable: true,
    };
    return member;
  }
  const moderatorMember = makeMember(moderatorUser, modRole);
  const targetMember = makeMember(targetUser, everyoneRole);
  const botMember = makeMember(botUser, botRole);
  // Ensure target hierarchy is below moderator/bot, and voice channel membership is populated.
  targetMember.roles.cache.delete(everyoneRole.id); targetMember.roles.cache.set(everyoneRole.id, everyoneRole);
  targetMember.roles.cache.set(targetRole.id, targetRole);
  voice1.members.set(targetMember.id, targetMember);
  voice2.members.set(moderatorMember.id, moderatorMember);

  guild.members = {
    cache: new Collection([[moderatorMember.id, moderatorMember], [targetMember.id, targetMember], [botMember.id, botMember]]),
    me: botMember,
    async fetchMe() { return botMember; },
    async fetch(arg) {
      if (arg && typeof arg === 'object') {
        const q = String(arg.query || '').toLowerCase(); const found = new Collection();
        for (const m of guild.members.cache.values()) if (!q || [m.user.username, m.displayName].some((n) => String(n).toLowerCase().includes(q))) found.set(m.id, m);
        return found;
      }
      const id = String(arg);
      const found = guild.members.cache.get(id);
      if (found) return found;
      const e = new Error('Unknown Member'); e.code = 10007; throw e;
    },
    async ban() { return {}; }, async unban() { return {}; }, async add() { return {}; }, async remove() { return {}; },
    async prune() { return 2; },
    async editMe() { return botMember; },
  };

  guild.bans = {
    cache: new Collection(),
    async fetch(arg) {
      if (arg && typeof arg === 'object') {
        const c = new Collection();
        c.set(TARGET_ID, { user: targetUser, reason: 'Test reason' });
        return c;
      }
      if (String(arg) === TARGET_ID) return { user: targetUser, reason: 'Test reason' };
      return null;
    },
    async remove() {}, async create() {},
  };
  guild.invites = {
    cache: new Collection(),
    async fetch() {
      const c = new Collection();
      c.set('testcode', { code: 'testcode', url: 'https://discord.gg/testcode', uses: 3, maxUses: 10, maxAge: 3600, inviter: moderatorUser, channel: textChannel, async delete() {} });
      return c;
    },
    async delete() {}, async create(channel) { return channel.createInvite(); },
  };
  const makeEmoji = (id, name, animated = false) => ({ id, name, animated, guild, toString() { return `<${animated ? 'a' : ''}:${name}:${id}>`; }, async delete() { this.deleted = true; } });
  guild.emojis = {
    cache: new Collection([[EMOJI_ID, makeEmoji(EMOJI_ID, 'test_emoji')]]),
    async fetch(id) { if (id == null) return guild.emojis.cache; return guild.emojis.cache.get(String(id)) || null; },
    async create(options = {}) { const e = makeEmoji(nextId(900000000000000000n), options.name || 'emoji', false); guild.emojis.cache.set(e.id, e); return e; },
  };
  guild.stickers = { cache: new Collection(), async fetch() { return guild.stickers.cache; } };

  function makeRule(id, name, triggerType = TT.Keyword, extra = {}) {
    return {
      id, name, guild, enabled: true, triggerType,
      triggerMetadata: { keywordFilter: ['badword'], regexPatterns: [], presets: [], mentionTotalLimit: 5, ...(extra.triggerMetadata || {}) },
      actions: [], exemptRoles: new Collection(), exemptChannels: new Collection(),
      async setEnabled(v) { this.enabled = !!v; return this; },
      async setName(v) { this.name = v; return this; },
      async setTriggerMetadata(v) { this.triggerMetadata = { ...this.triggerMetadata, ...v }; return this; },
      async setExemptRoles(v) { this.exemptRoles = new Collection(v.map((x) => [String(x), x])); return this; },
      async setExemptChannels(v) { this.exemptChannels = new Collection(v.map((x) => [String(x), x])); return this; },
      async setActions(v) { this.actions = v; return this; },
      async delete() { this.deleted = true; return this; },
    };
  }
  const initialRule = makeRule(RULE_ID, 'Test Rule');
  guild.autoModerationRules = {
    cache: new Collection([[RULE_ID, initialRule]]),
    async fetch(id) { if (id == null) return guild.autoModerationRules.cache; return guild.autoModerationRules.cache.get(String(id)) || null; },
    async create(options = {}) {
      const rule = makeRule(nextId(700000000000000000n), options.name || 'AutoMod Rule', options.triggerType ?? TT.Keyword, { triggerMetadata: options.triggerMetadata });
      rule.actions = options.actions || []; rule.enabled = options.enabled !== false;
      guild.autoModerationRules.cache.set(rule.id, rule);
      return rule;
    },
  };

  function makeEvent(id, name) {
    return {
      id, name, guild, description: 'Test event', status: 1,
      scheduledStartTimestamp: Date.now() + 86400000, scheduledEndTimestamp: Date.now() + 86400000 + 7200000,
      entityMetadata: { location: 'Test Location' },
      async edit(o = {}) { if (o.name) this.name = o.name; if (o.status != null) this.status = o.status; return this; },
      async delete() { this.deleted = true; return this; },
      toString() { return this.name; },
    };
  }
  const initialEvent = makeEvent(EVENT_ID, 'Test Event');
  guild.scheduledEvents = {
    cache: new Collection([[EVENT_ID, initialEvent]]),
    async fetch(id) { if (id == null) return guild.scheduledEvents.cache; return guild.scheduledEvents.cache.get(String(id)) || null; },
    async create(options = {}) {
      const event = makeEvent(nextId(800000000000000000n), options.name || 'New Event');
      if (options.scheduledStartTime) event.scheduledStartTimestamp = new Date(options.scheduledStartTime).getTime();
      if (options.scheduledEndTime) event.scheduledEndTimestamp = new Date(options.scheduledEndTime).getTime();
      if (options.description) event.description = options.description;
      if (options.entityMetadata?.location) event.entityMetadata = { location: options.entityMetadata.location };
      guild.scheduledEvents.cache.set(event.id, event);
      return event;
    },
  };
  guild.voiceStates = { cache: new Collection() };

  return { guild, client, moderatorUser, moderatorMember, targetUser, targetMember, botUser, botMember, textChannel, secondChannel, voice1, voice2, category, threadChannel };
}

const world = makeWorld();

function makeInteraction(cat, def, vals) {
  const { guild, client, moderatorUser, moderatorMember, textChannel } = world;
  const threadOnly = (cat.name === 'channel' && ['archive-thread', 'lock-thread'].includes(def.name)) ||
    (cat.name === 'servertools' && def.name.startsWith('thread-') && !['thread-create', 'thread-list'].includes(def.name));
  const channel = threadOnly ? world.threadChannel : textChannel;
  const payloads = [];
  const fakeMsg = () => {
    const msg = makeMessage(textChannel, { content: 'editReply' }, { guild, author: client.user });
    msg.edit = async (p) => { payloads.push(p); return msg; };
    msg.delete = async () => msg;
    return msg;
  };
  const options = {
    data: [],
    getUser: (n) => vals[n] ?? null,
    getMember: (n) => { const u = vals[n]; return u ? guild.members.cache.get(u.id) || null : null; },
    getString: (n) => vals[n] ?? null,
    getInteger: (n) => vals[n] ?? null,
    getNumber: (n) => vals[n] ?? null,
    getBoolean: (n) => vals[n] ?? null,
    getChannel: (n) => vals[n] ?? null,
    getRole: (n) => vals[n] ?? null,
    getMentionable: (n) => vals[n] ?? null,
    getAttachment: (n) => vals[n] ?? null,
    getSubcommand: () => def.name,
    getSubcommandGroup: () => null,
  };
  const i = {
    id: 'interaction-1', type: 2, commandName: cat.name, guildId: guild.id, channelId: channel.id,
    user: moderatorUser, member: moderatorMember, guild, channel,
    guilds: client.guilds, client, memberPermissions: moderatorMember.permissions,
    deferred: false, replied: false, createdTimestamp: Date.now(), srcId: MESSAGE_ID,
    inGuild: () => true, isChatInputCommand: () => true,
    options,
    async deferReply() { i.deferred = true; },
    async reply(p) { payloads.push(p); return i; },
    async editReply(p) { payloads.push(p); return fakeMsg(); },
    async followUp(p) { payloads.push(p); return fakeMsg(); },
    async deleteReply() { i.deletedReply = true; },
    async deferUpdate() { i.deferredUpdate = true; },
    async update(p) { payloads.push(p); return i; },
    async showModal() {},
    async respond() {},
  };
  return { i, payloads };
}

function makeCtx(i, me) {
  const o = i.options;
  return {
    i, g: i.guild, ch: i.channel, me, cats, isOwner: true, prefix: '!', short: prefix.shortOf,
    u: (n) => o.getUser(n), s: (n) => o.getString(n), n: (n) => o.getInteger(n), b: (n) => o.getBoolean(n), c: (n) => o.getChannel(n), r: (n) => o.getRole(n),
    m: async (n) => { const u = o.getUser(n); return u ? i.guild.members.fetch(u.id).catch(() => null) : null; },
    reason: () => o.getString('reason') || 'No reason provided',
    audit: () => `${o.getString('reason') || 'No reason provided'} | by ${i.user.username}`.slice(0, 500),
    case: (type, userId, extra = {}) => db.addCase(i.guildId, { type, userId, modId: i.user.id, reason: o.getString('reason') || 'No reason provided', ...extra }),
    async notify(user, title, desc, color = ui.COLORS.warn, links) {
      try {
        const e = new EmbedBuilder().setColor(color).setTitle(title).setDescription(desc).setFooter({ text: `Uranium • ${i.guild.name}` }).setTimestamp();
        const appeal = db.g(i.guildId).config.appeal; const comps = [];
        if (appeal && links !== false) comps.push({ type: 1, components: [{ type: 2, style: 5, label: 'Appeal', url: appeal }] });
        await user.send({ embeds: [e], components: comps }); return '✅ Sent';
      } catch { return '⚠️ DMs closed'; }
    },
  };
}

const STRING_VALUES = {
  reason: 'Test reason', note: 'Test note', text: 'Test text', title: 'Test Title', name: 'TestName',
  nickname: 'TestNick', question: 'Test question?', options: 'Option A, Option B', prize: 'Test Prize',
  location: 'Test Location', message: 'Test message', bio: 'Test bio', comment: 'Test comment',
  description: 'Test description', details: 'This is a detailed test report.', tag: 'testtag', tags: 'testtag, demo',
  user: 'TestUser', value: 'test', feature: 'anti_ban', key: 'test-key', label: 'Test Label',
  panel_title: 'Test Panel', panel_message: 'Test panel message', welcome_message: 'Welcome {user} to {server}!',
  category: 'General', duration: '10m', date: '08-21', color: '#8b5cf6', hex: '#8b5cf6',
  expression: '2+2', slot: 'mon 09:00-17:00', day: 'mon', timezone: 'UTC', target: TARGET_ID,
  ids: `${TARGET_ID}, ${BOT_ID}`, code: 'testcode', rule: RULE_ID, reminder: 'Test reminder',
  word: 'testword', words: 'badword, spam', thing: 'Test thing', content: 'Test content for wrapping',
  start: '2027-01-01T10:00:00Z', end: '2027-01-01T12:00:00Z', url: 'https://example.com/image.png',
  source: 'https://example.com/emoji.png', avatar: CDN_IMAGE, banner: CDN_IMAGE,
  emoji: '😀', message_id: MESSAGE_ID, query: 'test', level: 'low', mode: 'on', action: 'add',
  type: 'whitelist', permission: 'ViewChannel', region: 'automatic', station: 'groovesalad',
  tries: '3', user_name: 'TestUser',
};

function choiceValue(choices) {
  const first = choices[0];
  return first && typeof first === 'object' ? (first.value ?? first.name) : first;
}

function genVals(cat, def) {
  const vals = {};
  for (const o of def.opts || []) {
    if (cat.name === 'music' && def.name === 'play' && (o.n === 'url' || o.n === 'query')) continue;
    if (o.choices) { vals[o.n] = choiceValue(o.choices); continue; }
    if (o.t === 'user') { vals[o.n] = world.targetUser; continue; }
    if (o.t === 'role') {
      const useMod = o.n === 'to' || (def.name === 'add' && o.n === 'role') || (def.name === 'add-multiple' && o.n === 'role1');
      vals[o.n] = world.guild.roles.cache.get(useMod ? ROLE_MOD_ID : ROLE_TARGET_ID);
      continue;
    }
    if (o.t === 'chan') {
      let ch;
      const types = o.types || [];
      if (o.n === 'to') ch = world.voice2;
      else if (o.n === 'from') ch = world.voice1;
      else if (o.n === 'log_channel') ch = world.secondChannel;
      else if (o.n === 'panel_channel') ch = world.textChannel;
      else if (types.includes(ChannelType.GuildCategory)) ch = world.category;
      else if (types.includes(ChannelType.GuildVoice) && !types.includes(ChannelType.GuildText)) ch = world.voice1;
      else if (types.includes(ChannelType.GuildVoice) && types.includes(ChannelType.GuildText)) ch = world.voice1;
      else if (cat.name === 'music' || cat.name === 'voice') ch = world.voice1;
      else ch = world.textChannel;
      vals[o.n] = ch; continue;
    }
    if (o.t === 'int') {
      const preferred = { seconds: 60, id: 1, case: 1, amount: 5, count: 5, days: 1, hours: 1, level: 5, kbps: 64, limit: 5, max: 10, min: 1, position: 1, rate: 1, rating: 5, sides: 6, users: 1, uses: 1, width: 50, winners: 1, guess: 5, minutes: 60, after: 60, delete_days: 1 }[o.n] ?? 1;
      let v = preferred;
      if (o.min != null) v = Math.max(o.min, v);
      if (o.max != null) v = Math.min(o.max, v);
      vals[o.n] = v; continue;
    }
    if (o.t === 'bool') { vals[o.n] = true; continue; }
    if (o.t === 'attachment') { vals[o.n] = { id: 'att-1', name: 'test.png', url: CDN_IMAGE, contentType: 'image/png', size: PNG_BYTES.length, proxyURL: CDN_IMAGE }; continue; }
    if (o.t === 'mentionable') { vals[o.n] = world.targetUser; continue; }
    // string
    let v = STRING_VALUES[o.n];
    if (o.n === 'id') {
      if (cat.name === 'premium' && (def.name === 'server-info' || def.name === 'leave')) v = GUILD_ID;
      else if (def.name === 'webhook-delete') v = WEBHOOK_ID;
      else if (cat.name === 'servertools' && def.name.startsWith('event-')) v = EVENT_ID;
      else v = TARGET_ID;
    } else if (o.n === 'emoji') {
      v = def.name === 'emoji-delete' ? 'test_emoji' : def.name === 'add-reaction' ? '👍' : '😀';
    } else if (o.n === 'text' && cat.name === 'devtools') {
      if (def.name.includes('base64-decode')) v = 'dGVzdA==';
      else if (def.name.includes('json')) v = '{"a":1}';
      else if (def.name.includes('binary-decode')) v = '01010100';
      else if (def.name.includes('morse-decode')) v = '...';
      else v = 'test text';
    } else if (def.name === 'purge-contains' && o.n === 'text') v = 'hello';
    else if (def.name === 'purge-startswith' && o.n === 'text') v = 'starts';
    else if (def.name === 'remind-template-set' && o.n === 'text') v = 'Reminder: {text}';
    else if (def.name === 'set-appeal-link' && o.n === 'url') v = 'https://example.com/appeal';
    else if (def.name === 'report' && o.n === 'details') v = 'This is a detailed test report.';
    else if (o.n === 'id' && cat.name === 'message') v = MESSAGE_ID;
    else if (o.n === 'message_id') v = MESSAGE_ID;
    if (v == null) v = 'test';
    if (o.max && typeof v === 'string' && v.length > o.max) v = v.slice(0, o.max);
    vals[o.n] = v;
  }
  return vals;
}

function classify(error) {
  if (error instanceof UserError) return 'guard';
  if (['TypeError', 'ReferenceError', 'SyntaxError', 'RangeError', 'EvalError', 'URIError'].includes(error?.name)) return 'real';
  return 'error';
}

async function runOne(cat, def, route) {
  const tm = world.targetMember;
  tm.voice.channel = world.voice1; tm.voice.channelId = world.voice1.id;
  tm._timedOut = true; tm.communicationDisabledUntilTimestamp = Date.now() + 3600000;
  tm.nickname = 'TestNick'; tm.displayName = 'TestNick';
  tm.roles.cache.clear();
  for (const r of [world.guild.roles.everyone, world.guild.roles.cache.get(ROLE_TARGET_ID)]) if (r) tm.roles.cache.set(r.id, r);
  const vals = genVals(cat, def);
  const { i, payloads } = makeInteraction(cat, def, vals);
  const me = await i.guild.members.fetchMe();
  const c = makeCtx(i, me);
  let timer;
  try {
    const work = Promise.resolve().then(() => def.run(c));
    const outcome = await Promise.race([
      work.then((r) => ({ ok: true, r }), (e) => ({ ok: false, e })),
      new Promise((resolve) => { timer = setTimeout(() => resolve({ timeout: true }), 2000); timer.unref?.(); }),
    ]);
    if (outcome.timeout) return { route, status: 'real', error: 'Timeout: command did not resolve within 2000ms' };
    if (!outcome.ok) return { route, status: classify(outcome.e), error: outcome.e?.message || String(outcome.e), stack: outcome.e?.stack };
    const r = outcome.r;
    if (!r?.handled) {
      try { await ui.sendResult(i, { ...r, category: cat.name, command: def.name }); }
      catch (e) { return { route, status: classify(e), error: e?.message || String(e), stack: e?.stack }; }
    }
    if (!r?.handled && !payloads.length) return { route, status: 'real', error: 'No payload captured and not marked handled' };
    return { route, status: r?.handled ? 'handled' : 'pass', payloads: payloads.length };
  } catch (e) {
    return { route, status: classify(e), error: e?.message || String(e), stack: e?.stack };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

(async () => {
  const results = [];
  let directExecuted = 0;
  const directAmbiguous = [];
  for (const cat of cats) {
    for (const def of cat.commands) {
      // Category-qualified route (the canonical /category subcommand route).
      const qTokens = prefix.tokenize(`${cat.name} ${def.name}`);
      const qHit = prefix.resolve(qTokens);
      if (!qHit || qHit.cat !== cat || qHit.def !== def) {
        results.push({ cat: cat.name, cmd: def.name, route: 'qualified', status: 'real', error: `Resolver mismatch for ${cat.name} ${def.name}` });
      } else {
        results.push({ cat: cat.name, cmd: def.name, ...(await runOne(cat, def, 'qualified')) });
      }
      // Direct command-name route when the prefix resolver can address it unambiguously.
      const dTokens = prefix.tokenize(def.name);
      const dHit = prefix.resolve(dTokens);
      if (dHit && dHit.cat === cat && dHit.def === def) {
        directExecuted += 1;
        results.push({ cat: cat.name, cmd: def.name, ...(await runOne(cat, def, 'direct')) });
      } else {
        directAmbiguous.push(`${cat.name} ${def.name}`);
      }
    }
  }
  const totalCommands = cats.reduce((n, cat) => n + cat.commands.length, 0);
  const qualified = results.filter((r) => r.route === 'qualified');
  const pass = results.filter((r) => r.status === 'pass').length;
  const handled = results.filter((r) => r.status === 'handled').length;
  const guard = results.filter((r) => r.status === 'guard').length;
  const real = results.filter((r) => r.status === 'real' || r.status === 'error');
  const byCmd = new Map();
  for (const r of real) {
    const key = `${r.cat} ${r.cmd}`;
    if (!byCmd.has(key)) byCmd.set(key, []);
    byCmd.get(key).push(r);
  }
  console.log(`\n=== Uranium Command Harness ===`);
  console.log(`Commands in catalog: ${totalCommands}`);
  console.log(`Category-qualified executed: ${qualified.length} / ${totalCommands}`);
  console.log(`Direct-name executed: ${directExecuted} (ambiguous/curated-name skipped: ${directAmbiguous.length})`);
  console.log(`Total executions: ${results.length}`);
  console.log(`Pass (payload captured): ${pass}`);
  console.log(`Handled custom result: ${handled}`);
  console.log(`Expected UserError guards: ${guard}`);
  console.log(`Real/unexpected errors: ${real.length} across ${byCmd.size} command(s)`);
  if (byCmd.size) {
    console.log('\n--- Real errors ---');
    for (const [key, list] of [...byCmd.entries()].sort()) {
      console.log(`\n${key} (${list.map((x) => x.route).join(', ')})`);
      for (const item of list) {
        console.log(`  ${item.error}`);
        if (item.stack) console.log('  ' + String(item.stack).split('\n').slice(1, 4).map((l) => l.trim()).join('\n  '));
      }
    }
  }
  if (directAmbiguous.length) {
    console.log(`\nDirect-name routes not unambiguous (by design, duplicate/curated command names): ${directAmbiguous.length}`);
  }
  if (process.argv.includes('--guards')) {
    console.log('\n--- Expected guards ---');
    for (const r of results.filter((x) => x.status === 'guard')) console.log(`${r.cat} ${r.cmd} (${r.route}): ${r.error}`);
  }
  try { await db.close(); } catch {}
  try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch {}
  process.exit = realExit;
  const failed = qualified.length !== totalCommands || real.length > 0 || directExecuted + directAmbiguous.length !== totalCommands;
  process.exit(failed ? 1 : 0);
})();

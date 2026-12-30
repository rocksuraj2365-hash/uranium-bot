// Local Discord-like simulator: executes the real command handlers against a
// fully mocked guild/member/channel. Nothing here talks to Discord and database
// writes are disabled while URANIUM_SIMULATOR_DB is set.
process.env.URANIUM_SIMULATOR_DB = '1';

const { EventEmitter } = require('node:events');
const { Collection, PermissionsBitField, EmbedBuilder, ChannelType } = require('discord.js');
const prefix = require('./prefix');
const ui = require('./ui');
require('./ui2');
const cv2 = require('./cv2');
const db = require('./db');
const { UserError, permName } = require('./util');

const CAT_NAMES = ['member', 'message', 'channel', 'role', 'voice', 'server', 'automod', 'info', 'music', 'ai', 'premium', 'license', 'utility', 'community', 'fun', 'servertools', 'support', 'template', 'security', 'application', 'stats', 'reminders', 'directory', 'engagement', 'devtools', 'antinuke', 'modshift'];
const cats = CAT_NAMES.map((name) => require('../commands/' + name));
Object.assign(prefix.CAT_SHORT, { stats: 'stt', utility: 'ut', community: 'cm', fun: 'fn', servertools: 'st', support: 'sp', template: 'tpl', security: 'sec', reminders: 'rem', directory: 'dir', engagement: 'eng', devtools: 'dev', antinuke: 'an', modshift: 'ms', ai: 'ai', music: 'mu' });
for (const cat of cats) {
  for (const command of cat.commands) {
    for (const option of command.opts || []) if (option.n === 'reason') option.req = false;
  }
  cat.map = new Map(cat.commands.map((command) => [command.name, command]));
}
const byName = new Map(cats.map((cat) => [cat.name, cat]));
require('./patch')(byName);
Object.assign(prefix.CURATED, { ai: 'ai ask', aichan: 'ai channel', aion: 'ai toggle', aistatus: 'ai status', aireset: 'ai reset', play: 'music play', stop: 'music stop', pause: 'music pause', resume: 'music resume', vol: 'music volume', now: 'music nowplaying', radio: 'music stations', mpanel: 'music panel', mjoin: 'music join', mleave: 'music leave', m247: 'music twentyfour7', mstatus: 'music status', mskip: 'music skip', mqueue: 'music queue' });
prefix.init(cats);
const premium = byName.get('premium');
const np = require('./np');
const npDef = premium.map.get('noprefix');
npDef.opts = np.opts; npDef.run = np.run; npDef.desc = 'Premium: give or remove no-prefix access';

const GUILD_ID = '100000000000000001';
const USER_ID = '200000000000000001';
const TARGET_ID = '200000000000000002';
const BOT_ID = '300000000000000001';
const CLIENT_ID = '300000000000000002';
const OWNER_ID = '200000000000000099';
const CHANNEL_ID = '400000000000000001';
const AVATAR = 'https://cdn.discordapp.com/embed/avatars/0.png';
const BOT_AVATAR = 'https://cdn.discordapp.com/embed/avatars/5.png';
const FULL_PERMS = new PermissionsBitField(PermissionsBitField.All);
let messageSeq = 1;

function makeRole(guild, id, name, position, color = 0) {
  return {
    id, name, guild, position, color, hexColor: '#' + color.toString(16).padStart(6, '0'),
    managed: false, hoist: false, mentionable: false, permissions: FULL_PERMS,
    members: new Collection(), createdTimestamp: Date.now() - 86400000 * 200,
    toString() { return `<@&${id}>`; },
  };
}

function makeUser(id, username, bot = false) {
  const user = {
    id, username, globalName: username, displayName: username, bot, discriminator: '0', avatar: null,
    createdTimestamp: Date.now() - 86400000 * 500,
    displayAvatarURL: () => (bot ? BOT_AVATAR : AVATAR),
    avatarURL: () => (bot ? BOT_AVATAR : AVATAR),
    bannerURL: () => null,
    fetch: async () => user,
    send: async () => ({ id: 'dm' + messageSeq++ }),
    toString() { return `<@${id}>`; },
  };
  return user;
}

function makeWorld(recorder) {
  const guild = {
    id: GUILD_ID, name: 'Uranium Demo Server', description: 'A safe local simulator guild.',
    ownerId: OWNER_ID, memberCount: 42, premiumTier: 0, premiumSubscriptionCount: 3,
    createdTimestamp: Date.now() - 86400000 * 720, icon: null, banner: null,
    iconURL: () => null, bannerURL: () => null,
  };

  const everyoneRole = makeRole(guild, GUILD_ID, '@everyone', 0, 0);
  const targetRole = makeRole(guild, '500000000000000001', 'Members', 1, 0x9ca3af);
  const modRole = makeRole(guild, '500000000000000002', 'Moderator', 10, 0x8b5cf6);
  const botRole = makeRole(guild, '500000000000000003', 'Uranium', 50, 0x39d98a);
  guild.roles = {
    cache: new Collection([[everyoneRole.id, everyoneRole], [targetRole.id, targetRole], [modRole.id, modRole], [botRole.id, botRole]]),
    everyone: everyoneRole,
    fetch: async (id) => (id ? guild.roles.cache.get(String(id)) || null : guild.roles.cache),
    create: async (options) => { const role = makeRole(guild, '5000000000000000' + String(guild.roles.cache.size).padStart(2, '0'), options?.name || 'new-role', 2, options?.color || 0); guild.roles.cache.set(role.id, role); return role; },
  };

  const moderatorUser = makeUser(USER_ID, 'Avery');
  const targetUser = makeUser(TARGET_ID, 'Nova');
  const botUser = makeUser(BOT_ID, 'Uranium', true);

  function makeMember(user, role, extra = {}) {
    const rolesCache = new Collection([[everyoneRole.id, everyoneRole], [role.id, role]]);
    const member = {
      id: user.id, user, guild, nickname: null, displayName: user.username,
      joinedTimestamp: Date.now() - 86400000 * 40, permissions: FULL_PERMS,
      roles: {
        cache: rolesCache, highest: role,
        add: async (rid) => { const r = guild.roles.cache.get(String(rid)); if (r) rolesCache.set(r.id, r); },
        remove: async (rid) => { rolesCache.delete(String(rid)); },
      },
      displayColor: 0,
      avatarURL: () => AVATAR,
      displayAvatarURL: () => AVATAR,
      isCommunicationDisabled: () => !!member._timedOut,
      _timedOut: false,
      timeout: async (ms) => { member._timedOut = !!ms; },
      kick: async () => {},
      ban: async () => {},
      setNickname: async (nick) => { member.nickname = nick; member.displayName = nick || user.username; },
      edit: async (options) => { if (options?.nick !== undefined) member.nickname = options.nick; },
      send: async () => ({ id: 'dm' + messageSeq++ }),
      voice: { channel: null, channelId: null },
      ...extra,
    };
    return member;
  }

  const moderatorMember = makeMember(moderatorUser, modRole);
  const targetMember = makeMember(targetUser, targetRole);
  const botMember = makeMember(botUser, botRole);

  guild.members = {
    cache: new Collection([[moderatorMember.id, moderatorMember], [targetMember.id, targetMember], [botMember.id, botMember]]),
    me: botMember,
    fetchMe: async () => botMember,
    fetch: async (arg) => {
      if (arg && typeof arg === 'object') {
        const q = String(arg.query || '').toLowerCase();
        const found = new Collection();
        for (const member of guild.members.cache.values()) {
          if (!q || [member.user.username, member.displayName].some((n) => String(n).toLowerCase().includes(q))) found.set(member.id, member);
        }
        return found;
      }
      const id = String(arg);
      if (id === USER_ID) return moderatorMember;
      if (id === TARGET_ID) return targetMember;
      if (id === BOT_ID) return botMember;
      const error = new Error('Unknown Member'); error.code = 10007; throw error;
    },
    ban: async () => {},
    unban: async () => {},
    add: async () => {},
    remove: async () => {},
  };

  const textChannel = {
    id: CHANNEL_ID, name: 'general', type: ChannelType.GuildText, guild, topic: 'Chat with Uranium in the simulator.',
    nsfw: false, rateLimitPerUser: 0, createdTimestamp: Date.now() - 86400000 * 300,
    parentId: null, position: 0, permissionsFor: () => FULL_PERMS,
    isTextBased: () => true, isDMBased: () => false, isThread: () => false,
    toString() { return `<#${CHANNEL_ID}>`; },
  };
  const secondChannel = { ...textChannel, id: '400000000000000002', name: 'commands', position: 1, topic: 'Bot commands' };
  const voiceChannel = { ...textChannel, id: '400000000000000003', name: 'General Voice', type: ChannelType.GuildVoice, position: 2, isTextBased: () => false };
  const category = { ...textChannel, id: '400000000000000004', name: 'Text Channels', type: ChannelType.GuildCategory, position: 0, isTextBased: () => false };
  guild.channels = {
    cache: new Collection([[textChannel.id, textChannel], [secondChannel.id, secondChannel], [voiceChannel.id, voiceChannel], [category.id, category]]),
    fetch: async (id) => (id ? guild.channels.cache.get(String(id)) || null : guild.channels.cache),
    create: async (options) => { const ch = { ...textChannel, id: '4000000000000000' + String(guild.channels.cache.size + 10).slice(-2), name: options?.name || 'new-channel' }; guild.channels.cache.set(ch.id, ch); return ch; },
  };
  guild.autoModerationRules = {
    cache: new Collection(),
    fetch: async (id) => (id ? guild.autoModerationRules.cache.get(String(id)) || null : guild.autoModerationRules.cache),
    create: async () => { const error = new Error('Simulator cannot create Discord AutoMod rules'); error.code = 50013; throw error; },
  };
  guild.auditLogs = { fetch: async () => ({ entries: new Collection() }) };

  function makeMessage(channel, payload) {
    const id = '600000000000000' + String(messageSeq++).padStart(3, '0');
    const msg = {
      id, channel, guild, author: botUser, member: botMember, content: typeof payload === 'string' ? payload : (payload?.content || ''),
      createdTimestamp: Date.now(), payload,
      flags: { has: (bit) => !!(Number(payload?.flags || 0) & bit), bitfield: Number(payload?.flags || 0) },
      edit: async (next) => { recorder.frames.push({ kind: 'edit', at: Date.now(), payload: next }); msg.payload = next; return msg; },
      delete: async () => { msg.deleted = true; return msg; },
      reply: async (next) => channel.send(next),
      createMessageComponentCollector: () => {
        const emitter = new EventEmitter();
        emitter.stop = () => emitter.emit('end', new Collection(), 'stopped');
        return emitter;
      },
      awaitMessageComponent: async (options) => {
        if (String(options?.filter ? 'cf:yes' : '').startsWith('cf:') && /cf:/.test(String(options?.filter || ''))) {
          return { customId: 'cf:yes', user: moderatorUser, deferUpdate: async () => {}, update: async () => {}, reply: async () => {}, isStringSelectMenu: () => false, isButton: () => true };
        }
        const error = new Error('time'); error.code = 'COMPONENT_COLLECTOR_TIMEOUT'; throw error;
      },
      awaitModalSubmit: async () => { throw new Error('time'); },
    };
    return msg;
  }

  const channel = {
    ...textChannel,
    messages: { cache: new Collection(), fetch: async () => null },
    send: async (payload) => {
      recorder.frames.push({ kind: 'create', at: Date.now(), payload });
      return makeMessage(channel, payload);
    },
    sendTyping: async () => {},
    awaitMessages: async () => {
      if (recorder.answer != null) {
        const answer = { id: 'answer' + messageSeq++, content: String(recorder.answer), author: moderatorUser, member: moderatorMember, channelId: CHANNEL_ID, channel, guild, createdTimestamp: Date.now() };
        recorder.answer = null;
        return new Map([['answer', answer]]);
      }
      const error = new Error('time'); error.message = 'time'; throw error;
    },
    bulkDelete: async () => new Collection(),
    permissionsFor: () => FULL_PERMS,
  };

  const client = {
    user: botUser,
    ws: { ping: 42 },
    application: { id: CLIENT_ID, emojis: { fetch: async () => new Collection(), create: async () => { throw new Error('not available in simulator'); } } },
    guilds: { cache: new Collection([[guild.id, guild]]), fetch: async () => guild },
    users: {
      cache: new Collection([[moderatorUser.id, moderatorUser], [targetUser.id, targetUser], [botUser.id, botUser]]),
      fetch: async (id) => {
        const key = String(id);
        if (client.users.cache.has(key)) return client.users.cache.get(key);
        if (!/^\d{17,20}$/.test(key)) { const error = new Error('Unknown User'); error.code = 10013; throw error; }
        return makeUser(key, 'user_' + key.slice(-4));
      },
    },
    channels: { cache: guild.channels.cache, fetch: async (id) => guild.channels.cache.get(String(id)) || null },
    isReady: () => true,
    on: () => client, once: () => client, removeListener: () => client,
  };

  return { guild, channel, client, moderatorUser, moderatorMember, targetUser, targetMember, botUser, botMember };
}

function errorCard(title, message, hint, color = ui.COLORS.err) {
  const children = [cv2.text('# ' + title + '\n-# URANIUM · SIMULATOR'), cv2.separator(2), cv2.text(String(message || 'Something went wrong.').slice(0, 2400))];
  if (hint) { children.push(cv2.separator()); children.push(cv2.text('## How to fix it\n' + String(hint).slice(0, 1000))); }
  children.push(cv2.separator());
  children.push(cv2.text('-# Simulated locally. Nothing was sent to Discord.'));
  return cv2.message(children, color);
}

function sanitize(value, depth = 0, seen = new WeakSet()) {
  if (value == null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return typeof value === 'string' && value.length > 8000 ? value.slice(0, 8000) + '…' : value;
  }
  if (typeof value === 'bigint') return String(value);
  if (Buffer.isBuffer(value)) return undefined;
  if (typeof value !== 'object') return undefined;
  if (depth > 14) return undefined;
  if (seen.has(value)) return undefined;
  if (typeof value.toJSON === 'function') { try { return sanitize(value.toJSON(), depth + 1, seen); } catch { return undefined; } }
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => sanitize(item, depth + 1, seen)).filter((item) => item !== undefined);
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (key === 'files' || key === 'attachment') continue;
    if (key === 'data' && Buffer.isBuffer(item)) continue;
    const clean = sanitize(item, depth + 1, seen);
    if (clean !== undefined) out[key] = clean;
  }
  return out;
}

function payloadHasText(payload, needle) {
  try {
    const json = JSON.stringify(payload);
    return json.includes(needle);
  } catch { return false; }
}

function finalize(recorder, input, extra = {}) {
  const frames = recorder.frames.map((frame) => ({ kind: frame.kind, at: Math.max(0, frame.at - recorder.started), payload: sanitize(frame.payload) })).filter((frame) => frame.payload !== undefined);
  const final = frames.length ? frames[frames.length - 1].payload : null;
  return {
    ok: !extra.error,
    input,
    frames,
    final,
    awaitingPrompt: !!extra.awaitingPrompt,
    promptInput: extra.awaitingPrompt ? input : null,
    error: extra.error || null,
    durationMs: Date.now() - recorder.started,
  };
}

function buildCtx(i, me) {
  const o = i.options;
  return {
    i, g: i.guild, ch: i.channel, me, cats, isOwner: false, prefix: '!', short: prefix.shortOf,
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
        await user.send({ embeds: [e], components: comps });
        return '✅ Sent';
      } catch { return '⚠️ DMs closed'; }
    },
  };
}

async function executeSimulated(input, opts = {}) {
  const recorder = { frames: [], answer: typeof opts.answer === 'string' ? opts.answer : null, started: Date.now() };
  const world = makeWorld(recorder);
  const { guild, channel, client, moderatorUser, moderatorMember } = world;
  const rawInput = String(input == null ? '' : input).trim();
  if (!rawInput) {
    recorder.frames.push({ kind: 'create', at: Date.now(), payload: errorCard('Type a command', 'Enter a command such as `!ping` or `!help` to run it in the simulator.') });
    return finalize(recorder, rawInput, { error: 'empty', awaitingPrompt: false });
  }
  if (rawInput.length > 400) {
    recorder.frames.push({ kind: 'create', at: Date.now(), payload: errorCard('Command too long', 'Simulator commands are limited to 400 characters.') });
    return finalize(recorder, rawInput, { error: 'too_long' });
  }

  let body = rawInput;
  if (/^[!/]/.test(body)) body = body.slice(1).trim();
  // Allow a leading bot mention like <@123> !ping
  body = body.replace(/^<@!?\d{17,20}>\s*/, '').trim();
  const tokens = prefix.tokenize(body);
  if (!tokens.length) {
    recorder.frames.push({ kind: 'create', at: Date.now(), payload: errorCard('Type a command', 'Enter a command such as `!ping` or `!help`.') });
    return finalize(recorder, rawInput, { error: 'empty' });
  }

  const hit = prefix.resolve(tokens);
  if (!hit) {
    const first = tokens[0].text;
    const suggestions = ['ping', 'help', 'serverinfo', 'ms duty status', 'ban @Nova spamming']
      .filter((item) => item.includes(first.toLowerCase())).slice(0, 4);
    recorder.frames.push({ kind: 'create', at: Date.now(), payload: errorCard('Unknown command', `No Uranium command matched \`${rawInput.slice(0, 120)}\`.`, `Try \`!help\` to browse every command${suggestions.length ? `, or try: ${suggestions.map((s) => '`!' + s + '`').join(', ')}` : '.'}`) });
    return finalize(recorder, rawInput, { error: 'unknown_command' });
  }

  if (hit.def.owner) {
    recorder.frames.push({ kind: 'create', at: Date.now(), payload: errorCard('Owner-only command', `\`/${hit.cat.name} ${hit.def.name}\` is restricted to the Uranium bot owner and cannot run in the simulator.`, 'Try a standard command like `!help` or `!ping`.') });
    return finalize(recorder, rawInput, { error: 'owner_only' });
  }
  if (hit.def.premium) {
    recorder.frames.push({ kind: 'create', at: Date.now(), payload: errorCard('Premium command', `\`/${hit.cat.name} ${hit.def.name}\` requires Premium access on a real server, so the simulator keeps it locked.`, 'Try a standard command like `!help`, `!ping`, `!serverinfo` or `!ms duty status`.', ui.COLORS.warn) });
    return finalize(recorder, rawInput, { error: 'premium_only' });
  }

  const msg = {
    id: '600000000000000001', content: rawInput, author: moderatorUser, member: moderatorMember,
    guild, channel, channelId: channel.id, createdTimestamp: Date.now(),
    reply: async (payload) => channel.send(payload),
  };
  const vals = {};
  const fi = prefix.fakeInteraction(msg, moderatorMember, hit.def, vals, client);
  fi.srcId = msg.id;
  fi.createdTimestamp = Date.now();
  fi.channelId = channel.id;
  fi.guildId = guild.id;
  const px = '!';
  const alias = prefix.shortOf(hit.cat.name, hit.def.name);
  const label = `/${hit.cat.name} ${hit.def.name}`;
  const parseStart = recorder.frames.length;
  try {
    Object.assign(vals, await prefix.parseArgs({ msg, client, guild }, hit.def, tokens.slice(hit.used), body, prefix.usage(px, alias, hit.def)));
  } catch (error) {
    const promptFrames = recorder.frames.slice(parseStart).filter((frame) => payloadHasText(frame.payload, 'URANIUM · COMMAND INPUT'));
    if (promptFrames.length) {
      const promptPayload = promptFrames[promptFrames.length - 1].payload;
      // Keep the prompt card as the final frame so the simulator UI can collect an answer.
      recorder.frames.push({ kind: 'edit', at: Date.now(), payload: promptPayload });
      return finalize(recorder, rawInput, { awaitingPrompt: true, error: null });
    }
    await ui.sendError(fi, error, `${px}${alias}`);
    return finalize(recorder, rawInput, { error: error instanceof UserError ? 'bad_args' : 'command_error' });
  }

  try {
    await fi.deferReply(hit.def.ephemeral ? { flags: ui.EPH } : undefined);
    const me = await fi.guild.members.fetchMe();
    if (hit.def.perm) {
      if (!fi.memberPermissions.has(hit.def.perm)) throw new UserError(`You need the **${permName(hit.def.perm)}** permission to use \`${label}\`.`, 'The simulator moderator has every standard permission, so this is unexpected.');
      if (!me.permissions.has(hit.def.perm)) throw new UserError(`I (Uranium) am missing the **${permName(hit.def.perm)}** permission.`, 'The simulator bot role should have every standard permission.');
    }
    const c = buildCtx(fi, me);
    if (hit.def.danger && !(await ui.confirm(fi, hit.def.danger))) {
      return finalize(recorder, rawInput, { error: 'cancelled' });
    }
    const r = hit.def.custom ? await hit.def.run(c) : await ui.animate(fi, label, () => hit.def.run(c));
    if (!r?.handled) await ui.sendResult(fi, { ...r, category: hit.cat.name, command: hit.def.name });
    return finalize(recorder, rawInput, {});
  } catch (error) {
    await ui.sendError(fi, error, label);
    return finalize(recorder, rawInput, { error: error instanceof UserError ? 'command_error' : 'unexpected_error' });
  }
}

async function runSimulator(input, opts = {}) {
  const timeoutMs = Math.min(15000, Math.max(1000, Number(opts.timeoutMs) || 9000));
  const recorder = { frames: [], answer: null, started: Date.now() };
  let timer;
  try {
    const result = await Promise.race([
      executeSimulated(input, opts),
      new Promise((resolve) => { timer = setTimeout(() => resolve({ __timeout: true }), timeoutMs); if (timer.unref) timer.unref(); }),
    ]);
    if (!result || !result.__timeout) return result;
    const frames = recorder.frames;
    return {
      ok: false, input: String(input || ''), frames: [], final: errorCard('Command timed out', 'That command took too long in the simulator and was stopped safely.', 'Try a lighter command such as `!ping` or `!help`.'),
      awaitingPrompt: false, promptInput: null, error: 'timeout', durationMs: Date.now() - recorder.started,
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function meta() {
  return {
    prefix: '!',
    bot: { id: BOT_ID, name: 'Uranium', avatar: BOT_AVATAR },
    user: { id: USER_ID, username: 'Avery', displayName: 'Avery', avatar: AVATAR },
    guild: { id: GUILD_ID, name: 'Uranium Demo Server', memberCount: 42 },
    channel: { id: CHANNEL_ID, name: 'general' },
    members: [
      { id: USER_ID, username: 'Avery', displayName: 'Avery' },
      { id: TARGET_ID, username: 'Nova', displayName: 'Nova' },
    ],
    categories: cats.map((cat) => ({ name: cat.name, count: cat.commands.length })),
    suggestions: ['!ping', '!help', '!serverinfo', '!ms duty status', '!ms duty on', '!ban @Nova spamming', '!warn @Nova rule 4', '!userinfo @Nova', '!cases'],
  };
}

module.exports = { runSimulator, meta, errorCard, CAT_NAMES };

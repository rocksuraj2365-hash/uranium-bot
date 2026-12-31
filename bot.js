const http = require('http');
const crypto = require('crypto');
const { Client, GatewayIntentBits, Partials, REST, Routes, SlashCommandBuilder, EmbedBuilder, ActivityType } = require('discord.js');
const db = require('./lib/db');
const ui = require('./lib/ui');
require('./lib/ui2');
const art = require('./lib/art');
const prefix = require('./lib/prefix');
const ai = require('./lib/ai');
const security = require('./lib/security');
const fortress = require('./lib/fortress');
const serverBackup = require('./lib/server-backup');
const devTools = require('./lib/dev-tools');
const dmAi = require('./lib/dm-ai');
const np = require('./lib/np');
const music = require('./lib/music');
const lavalink = require('./lib/lavalink');
const supportTemplate = require('./lib/support-template');
const tickets = require('./lib/tickets');
const emojis = require('./lib/emojis');
const stats = require('./commands/stats');
const engagement = require('./commands/engagement');
const waitForGatewayReady = require('./lib/gateway-ready');
const { startRenderKeepAlive } = require('./lib/render-keepalive');
const automod = require('./lib/automod');
const guildSettings = require('./lib/guild-settings');
const invite = require('./lib/invite');
const { UserError, permName } = require('./lib/util');

const { DISCORD_BOT_TOKEN, DISCORD_CLIENT_ID, DEV_GUILD_ID, PORT } = process.env;
if (!DISCORD_BOT_TOKEN || !DISCORD_CLIENT_ID) { console.error('Missing DISCORD_BOT_TOKEN or DISCORD_CLIENT_ID'); process.exit(1); }

let client = null, started = false, contentIntent = false;
let stopRenderKeepAlive = () => {};

function safeEqual(a, b) {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}
function sendJson(res, status, body) {
  if (res.headersSent || res.writableEnded) return;
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(JSON.stringify(body));
}
const apiBuckets = new Map();
function allowApiRequest(req, res, limit = 45) {
  const now = Date.now();
  const key = String(req.socket.remoteAddress || 'unknown');
  let bucket = apiBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) { bucket = { count: 0, resetAt: now + 60000 }; apiBuckets.set(key, bucket); }
  bucket.count += 1;
  if (apiBuckets.size > 2000) for (const [ip, value] of apiBuckets) if (value.resetAt <= now) apiBuckets.delete(ip);
  if (bucket.count > limit) { sendJson(res, 429, { error: 'Too many requests. Wait a minute and retry.' }); return false; }
  return true;
}
function collectActivity() {
  const out = [];
  try {
    const g = G();
    if (client) for (const guild of client.guilds.cache.values()) {
      const rec = db.g(guild.id);
      for (const a of (rec.settingsAudit || []).slice(-10)) out.push({ at: a.at, type: 'settings', guildId: guild.id, guild: guild.name, text: 'Settings updated (' + (a.changed || []).slice(0, 6).join(', ') + ')', by: a.by || 'dashboard' });
    }
    if (g.activity && Array.isArray(g.activity)) out.push(...g.activity.slice(-80));
  } catch (e) { console.error('[owner] activity collect failed:', e.message); }
  return out.sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 60);
}
function logActivity(entry) {
  try { const g = G(); g.activity ||= []; g.activity.push({ at: Date.now(), ...entry }); g.activity = g.activity.slice(-200); db.save(); } catch { /* ignore */ }
}
if (PORT) http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'GET' && url.pathname === '/health') return sendJson(res, 200, { status: 'ok', ready: started });
  if (req.method === 'GET' && url.pathname === '/owner/stats') {
    if (!allowApiRequest(req, res, 20)) return;
    const secret = process.env.DASHBOARD_API_SECRET;
    if (!secret || !safeEqual(req.headers['x-dashboard-secret'], secret)) return sendJson(res, 401, { error: 'Unauthorized dashboard request' });
    const ownerId = String(req.headers['x-owner-user-id'] || '');
    if (!isOwner(ownerId)) return sendJson(res, 403, { error: 'Owner access only' });
    if (!client || !started) return sendJson(res, 503, { error: 'Bot is not ready yet.' });
    const servers = [...client.guilds.cache.values()].map(guild => {
      const record = db.g(guild.id);
      return { id: guild.id, name: guild.name, memberCount: guild.memberCount || 0, createdAt: guild.createdTimestamp, caseCount: (record.cases || []).length, warnCount: (record.warns || []).length };
    }).sort((a,b) => b.memberCount - a.memberCount);
    return sendJson(res, 200, {
      ready: true, guildCount: servers.length,
      memberTotal: servers.reduce((sum, g) => sum + g.memberCount, 0),
      caseCount: servers.reduce((sum, g) => sum + g.caseCount, 0),
      warnCount: servers.reduce((sum, g) => sum + g.warnCount, 0),
      databaseGuildRecords: servers.length, pingMs: client.ws.ping >= 0 ? client.ws.ping : null,
      uptimeSeconds: process.uptime(), memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024), servers,
      botUser: { id: client.user?.id || null, tag: client.user?.tag || null, avatar: client.user?.displayAvatarURL?.({ extension: 'png', size: 128 }) || null },
      flags: G().config.flags || { maintenance: false, maintenanceMessage: '', musicEnabled: true },
      storage: { mode: process.env.DATABASE_URL ? 'postgres' : 'sqlite' },
    });
  }
  if (req.method === 'POST' && url.pathname === '/control/entitlement') {
    if (!allowApiRequest(req, res, 60)) return;
    const secret = process.env.DASHBOARD_API_SECRET;
    if (!secret || !safeEqual(req.headers['x-dashboard-secret'], secret)) return sendJson(res, 401, { error: 'Unauthorized dashboard request' });
    let raw = ''; for await (const chunk of req) { raw += chunk.toString('utf8'); if (Buffer.byteLength(raw, 'utf8') > 16000) return sendJson(res, 413, { error: 'Request too large' }); }
    let body; try { body = JSON.parse(raw || '{}'); } catch { return sendJson(res, 400, { error: 'Invalid JSON' }); }
    const uid = String(body.userId || ''); const gid = body.guildId ? String(body.guildId) : '';
    if (!/^\d{17,20}$/.test(uid)) return sendJson(res, 400, { error: 'Invalid userId' });
    if (gid && !/^\d{17,20}$/.test(gid)) return sendJson(res, 400, { error: 'Invalid guildId' });
    const grants = Array.isArray(body.grants) ? body.grants : [];
    const active = body.action !== 'revoke';
    const G2 = G(); G2.config ||= {};
    const set = (arr, id, on) => { const s = new Set(arr || []); if (on) s.add(id); else s.delete(id); return [...s]; };
    if (grants.includes('noprefix')) G2.config.paidNpUsers = set(G2.config.paidNpUsers, uid, active);
    if (grants.includes('premium')) {
      if (gid) { const rec = db.g(gid); rec.paidPremiumUsers = set(rec.paidPremiumUsers, uid, active); }
      else G2.config.paidPremiumUsers = set(G2.config.paidPremiumUsers, uid, active);
    }
    db.save();
    console.log('[payments] Entitlement ' + (active ? 'granted' : 'revoked') + ':', { userId: uid, guildId: gid || null, grants });
    return sendJson(res, 200, { ok: true });
  }
  const ownerOnly = (res) => {
    const secret = process.env.DASHBOARD_API_SECRET;
    if (!secret || !safeEqual(req.headers['x-dashboard-secret'], secret)) { sendJson(res, 401, { error: 'Unauthorized dashboard request' }); return false; }
    if (!isOwner(String(req.headers['x-owner-user-id'] || ''))) { sendJson(res, 403, { error: 'Owner access only' }); return false; }
    return true;
  };
  const readJsonBody = async (res, limit = 16000) => {
    let raw = '';
    for await (const chunk of req) { raw += chunk.toString('utf8'); if (Buffer.byteLength(raw, 'utf8') > limit) { sendJson(res, 413, { error: 'Request too large' }); return null; } }
    try { const parsed = JSON.parse(raw || '{}'); return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null; } catch { sendJson(res, 400, { error: 'Invalid JSON request body.' }); return null; }
  };
  if (url.pathname === '/owner/flags' && ['GET', 'POST'].includes(req.method)) {
    if (!allowApiRequest(req, res, 30) || !ownerOnly(res)) return;
    const flags = (G().config.flags ||= { maintenance: false, maintenanceMessage: '', musicEnabled: true });
    if (req.method === 'GET') return sendJson(res, 200, { flags });
    const body = await readJsonBody(res); if (!body) return;
    if (body.maintenance !== undefined) { if (typeof body.maintenance !== 'boolean') return sendJson(res, 400, { error: 'maintenance must be true or false' }); flags.maintenance = body.maintenance; }
    if (body.musicEnabled !== undefined) { if (typeof body.musicEnabled !== 'boolean') return sendJson(res, 400, { error: 'musicEnabled must be true or false' }); flags.musicEnabled = body.musicEnabled; }
    if (body.maintenanceMessage !== undefined) flags.maintenanceMessage = String(body.maintenanceMessage || '').slice(0, 300);
    db.save();
    logActivity({ type: 'flags', text: 'Feature flags updated: maintenance=' + (flags.maintenance ? 'on' : 'off') + ', music=' + (flags.musicEnabled === false ? 'off' : 'on') });
    console.log('[owner] Flags updated:', { maintenance: flags.maintenance, musicEnabled: flags.musicEnabled });
    return sendJson(res, 200, { ok: true, flags });
  }
  if (url.pathname === '/owner/broadcast' && req.method === 'POST') {
    if (!allowApiRequest(req, res, 10) || !ownerOnly(res)) return;
    if (!client || !started) return sendJson(res, 503, { error: 'Bot is not ready yet.' });
    const body = await readJsonBody(res); if (!body) return;
    const message = String(body.message || '').trim();
    if (!message || message.length > 1500) return sendJson(res, 400, { error: 'Message must be 1 to 1500 characters.' });
    const onlyGuild = body.guildId ? String(body.guildId) : null;
    if (onlyGuild && !/^\d{17,20}$/.test(onlyGuild)) return sendJson(res, 400, { error: 'Invalid guild ID.' });
    const targets = onlyGuild ? [client.guilds.cache.get(onlyGuild)].filter(Boolean) : [...client.guilds.cache.values()];
    if (onlyGuild && !targets.length) return sendJson(res, 404, { error: 'The bot is not in that server.' });
    const cv2 = require('./lib/cv2');
    let sent = 0, failed = 0; const details = [];
    for (const g of targets) {
      try {
        let ch = g.systemChannel && g.systemChannel.permissionsFor?.(g.members.me)?.has?.('SendMessages') ? g.systemChannel : null;
        if (!ch) { const list = [...g.channels.cache.values()].filter((c) => c.type === 0 && c.permissionsFor?.(g.members.me)?.has?.('SendMessages')).sort((a, b) => a.rawPosition - b.rawPosition); ch = list[0] || null; }
        if (!ch) { failed++; details.push({ guildId: g.id, error: 'no sendable channel' }); continue; }
        const card = cv2.message([cv2.text('# ☢️ Announcement from Uranium\n' + message), cv2.separator(), cv2.text('-# Sent by the Uranium team')], 0x8b5cf6);
        await ch.send({ ...card, allowedMentions: { parse: [] } });
        sent++;
      } catch (error) { failed++; details.push({ guildId: g.id, error: String(error?.message || error).slice(0, 120) }); }
      await new Promise((r) => setTimeout(r, 250));
    }
    logActivity({ type: 'broadcast', text: 'Broadcast sent to ' + sent + '/' + targets.length + ' server(s)' + (onlyGuild ? ' (single server)' : '') });
    console.log('[owner] Broadcast finished:', { sent, failed, onlyGuild: onlyGuild || 'all' });
    return sendJson(res, 200, { ok: true, sent, failed, total: targets.length, details: details.slice(0, 20) });
  }
  if (url.pathname === '/owner/activity' && req.method === 'GET') {
    if (!allowApiRequest(req, res, 30) || !ownerOnly(res)) return;
    return sendJson(res, 200, { activity: collectActivity() });
  }
  const leaveMatch = /^\/owner\/guild\/(\d{17,20})\/leave$/.exec(url.pathname);
  if (leaveMatch && req.method === 'POST') {
    if (!allowApiRequest(req, res, 10) || !ownerOnly(res)) return;
    const g = client?.guilds?.cache?.get(leaveMatch[1]);
    if (!g) return sendJson(res, 404, { error: 'The bot is not in that server.' });
    const name = g.name;
    await g.leave().catch(() => {});
    logActivity({ type: 'guildLeave', guildId: leaveMatch[1], guild: name, text: 'Left ' + name + ' via admin panel' });
    return sendJson(res, 200, { ok: true, name });
  }
  const match = /^\/control\/guild\/(\d{17,20})$/.exec(url.pathname);
  if (!match || !['GET', 'POST'].includes(req.method)) return sendJson(res, 404, { error: 'Not found' });
  if (!allowApiRequest(req, res, 60)) return;
  const secret = process.env.DASHBOARD_API_SECRET;
  if (!secret || !safeEqual(req.headers['x-dashboard-secret'], secret)) return sendJson(res, 401, { error: 'Unauthorized dashboard request' });
  const userId = String(req.headers['x-discord-user-id'] || '');
  if (!/^\d{17,20}$/.test(userId)) return sendJson(res, 401, { error: 'Invalid Discord user' });
  if (!client || !started) return sendJson(res, 503, { error: 'Bot is still starting. Retry shortly.' });
  try {
    const guild = await client.guilds.fetch(match[1]);
    const member = await guild.members.fetch(userId).catch(() => null);
    if (!member || (!member.permissions.has('ManageGuild') && !member.permissions.has('Administrator'))) return sendJson(res, 403, { error: 'Manage Server permission is required.' });
    if (req.method === 'GET') {
      await guild.channels.fetch().catch(() => {});
      const channels = [...guild.channels.cache.values()].filter(ch => [0, 5, 13, 2].includes(ch.type)).sort((a,b) => a.rawPosition-b.rawPosition).map(ch => ({ id: ch.id, name: ch.name, type: ch.type }));
      const roles = [...guild.roles.cache.values()].filter(r => r.id !== guild.id && !r.managed).sort((a,b) => b.position-a.position).slice(0, 100).map(r => ({ id: r.id, name: r.name }));
      return sendJson(res, 200, { settings: guildSettings.readSettings(guild), channels, roles, meta: { stations: music.STATIONS.map(s => ({ key: s[0], name: s[1] })), serverName: guild.name } });
    }
    if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) return sendJson(res, 415, { error: 'Content-Type must be application/json.' });
    let raw = '';
    for await (const chunk of req) {
      raw += chunk.toString('utf8');
      if (Buffer.byteLength(raw, 'utf8') > 30000) return sendJson(res, 413, { error: 'Request too large' });
    }
    let input;
    try { input = JSON.parse(raw || '{}'); } catch { return sendJson(res, 400, { error: 'Invalid JSON request body.' }); }
    if (!input || typeof input !== 'object' || Array.isArray(input)) return sendJson(res, 400, { error: 'Request body must be a JSON object.' });
    // Accept both the full { settings: {...} } payload and the legacy flat payload.
    const payload = input.settings && typeof input.settings === 'object' && !Array.isArray(input.settings) ? input.settings : input;
    let result;
    try { result = guildSettings.applySettings(guild, payload, userId); }
    catch (error) { return sendJson(res, 400, { error: String(error.message || 'Invalid settings.') }); }
    if (result.changed.length) logActivity({ type: 'settings', guildId: guild.id, guild: guild.name, text: 'Settings updated: ' + result.changed.slice(0, 8).join(', '), by: userId });
    return sendJson(res, 200, { ok: true, changed: result.changed, settings: guildSettings.readSettings(guild) });
  } catch (error) { console.error('[dashboard control]', error.message); return sendJson(res, 502, { error: 'Could not reach that server through Uranium.' }); }
}).listen(PORT, () => {
  console.log('Bot API listening on ' + PORT);
  stopRenderKeepAlive = startRenderKeepAlive();
});

const cats = ['member', 'message', 'channel', 'role', 'voice', 'server', 'automod', 'info', 'music', 'ai', 'premium', 'license', 'utility', 'community', 'fun', 'servertools', 'support', 'template', 'security', 'application', 'stats', 'reminders', 'directory', 'engagement', 'devtools', 'antinuke', 'modshift'].map((n) => require('./commands/' + n));
prefix.CAT_SHORT.stats = 'stt'; prefix.CAT_SHORT.utility = 'ut'; prefix.CAT_SHORT.community = 'cm'; prefix.CAT_SHORT.fun = 'fn'; prefix.CAT_SHORT.servertools = 'st'; prefix.CAT_SHORT.support = 'sp'; prefix.CAT_SHORT.template = 'tpl'; prefix.CAT_SHORT.security = 'sec'; prefix.CAT_SHORT.reminders = 'rem'; prefix.CAT_SHORT.directory = 'dir'; prefix.CAT_SHORT.engagement = 'eng'; prefix.CAT_SHORT.devtools = 'dev'; prefix.CAT_SHORT.antinuke = 'an'; prefix.CAT_SHORT.modshift = 'ms';
for (const cat of cats) {
  // A moderation reason is always optional for both slash and prefix commands.
  for (const command of cat.commands) {
    for (const option of command.opts || []) if (option.n === 'reason') option.req = false;
  }
  cat.map = new Map(cat.commands.map((c) => [c.name, c]));
}
const byName = new Map(cats.map((c) => [c.name, c]));
require('./lib/patch')(byName);
Object.assign(prefix.CURATED, { ai: 'ai ask', aichan: 'ai channel', aion: 'ai toggle', aistatus: 'ai status', aireset: 'ai reset' });
prefix.CAT_SHORT.ai = 'ai';
Object.assign(prefix.CURATED, { play: 'music play', stop: 'music stop', pause: 'music pause', resume: 'music resume', vol: 'music volume', now: 'music nowplaying', radio: 'music stations', mpanel: 'music panel', mjoin: 'music join', mleave: 'music leave', m247: 'music twentyfour7', mstatus: 'music status', mskip: 'music skip', mqueue: 'music queue' });
prefix.CAT_SHORT.music = 'mu';
prefix.init(cats);
const premium = byName.get('premium');
const npDef = premium.map.get('noprefix'); npDef.opts = np.opts; npDef.run = np.run; npDef.desc = 'Premium: give or remove no-prefix access';
const aiGo = (msg, text, owner, force) => { if (blacklisted(msg.author.id) && !owner) return; if (!force && !ai.available(msg.guild.id)) return; return ai.fromMessage(msg, text, owner); };
const ownerSessions = new Map();
const OWNER_SESSION_MS = 15 * 60 * 1000;
function ownerSessionActive(id) { const until = ownerSessions.get(id) || 0; if (until <= Date.now()) { ownerSessions.delete(id); return false; } return true; }
async function handleDM(msg) {
  const id = msg.author.id, owner = isOwner(id), text = String(msg.content || '').trim();
  if (!text) return;
  if (owner && /^!owner(?:\s|$)/i.test(text)) {
    const parts = text.split(/\s+/), action = (parts[1] || 'status').toLowerCase();
    if (action === 'lock') { ownerSessions.delete(id); return msg.reply('Owner session locked.'); }
    if (action === 'status') return msg.reply(ownerSessionActive(id) ? 'Owner session unlocked. It expires after 15 minutes.' : 'Owner session locked. Use !owner unlock followed by your 6-digit authenticator code.');
    if (action === 'unlock') {
      const code = parts[2] || '';
      if (!/^\d{6}$/.test(code)) return msg.reply('Use: !owner unlock 123456');
      if (!security.verifyTotp(process.env.OWNER_TOTP_SECRET, code)) return msg.reply('Verification failed. Check your authenticator code.');
      ownerSessions.set(id, Date.now() + OWNER_SESSION_MS);
      console.log('[security] Owner DM session unlocked.');
      return msg.reply('Owner identity verified. Session active for 15 minutes. Sensitive actions require separate confirmation.');
    }
    return msg.reply('Owner controls: !owner status | !owner unlock 123456 | !owner lock');
  }
  if (owner && /^!dev\s+confirm\s+\d{6}$/i.test(text)) {
    if (!ownerSessionActive(id)) return msg.reply('Owner session is locked. Unlock first with !owner unlock 123456.');
    const code = text.split(/\s+/)[2];
    try {
      const result = await devTools.confirm(id, code);
      return msg.reply({ content: 'Developer action result:\n' + JSON.stringify(result).slice(0, 1800), allowedMentions: { parse: [] } });
    } catch (error) {
      console.error('[DEV TOOL CONFIRM]', error);
      return msg.reply('The confirmed action failed: ' + String(error.message || error).slice(0, 300));
    }
  }
  return dmAi.reply(msg, owner && ownerSessionActive(id), () => owner && ownerSessionActive(id));
}
/* ---------- owner & blacklist ---------- */
const OWNERS = new Set((process.env.OWNER_IDS || '').split(/[\s,]+/).filter(Boolean));
const isOwner = (id) => OWNERS.has(id);
const G = () => db.g('__global');
const blacklisted = (id) => (G().blacklist || []).some((x) => x.id === id);
const getPrefix = (gid) => db.g(gid).config.prefix || '!';
async function syncEntitlements() {
  const secret = process.env.DASHBOARD_API_SECRET;
  if (!secret) return;
  const base = String(process.env.SERVER_INTERNAL_URL || process.env.PUBLIC_BASE_URL || ('http://127.0.0.1:' + (process.env.WEB_PORT || 3000))).replace(/\/$/, '');
  try {
    const res = await fetch(base + '/api/internal/entitlements', { headers: { 'x-dashboard-secret': secret }, signal: AbortSignal.timeout(10000) });
    if (!res.ok) return;
    const data = await res.json();
    const list = Array.isArray(data.entitlements) ? data.entitlements : [];
    const G2 = G(); G2.config ||= {};
    const paidNp = new Set(); const paidGlobalPremium = new Set(); const byGuild = new Map();
    for (const e of list) {
      const uid = String(e.userId || ''); if (!/^\d{17,20}$/.test(uid)) continue;
      const grants = Array.isArray(e.grants) ? e.grants : [];
      if (grants.includes('noprefix')) paidNp.add(uid);
      if (grants.includes('premium')) { if (e.guildId) { if (!byGuild.has(e.guildId)) byGuild.set(e.guildId, new Set()); byGuild.get(e.guildId).add(uid); } else paidGlobalPremium.add(uid); }
    }
    G2.config.paidNpUsers = [...paidNp]; G2.config.paidPremiumUsers = [...paidGlobalPremium];
    // Reset stale paid guild lists then apply current ones.
    for (const gid of new Set([...byGuild.keys(), ...(G2.config.paidPremiumGuilds || [])])) {
      const rec = db.g(gid); rec.paidPremiumUsers = byGuild.has(gid) ? [...byGuild.get(gid)] : [];
    }
    G2.config.paidPremiumGuilds = [...byGuild.keys()];
    db.save();
    console.log('[payments] Entitlements synced from web:', list.length, 'active');
  } catch (error) { console.warn('[payments] Entitlement sync skipped:', error.message); }
}
ai.init({ cats, byName, execute: (...a) => execute(...a), isOwner, getPrefix, ownerSessionActive, runCommand: (...a) => runOwnerCommand(...a) });
async function loadOwners() {
  console.log('Configured owner IDs loaded:', OWNERS.size);
}

/* ---------- slash command builder ---------- */
function addOpt(sc, x) {
  const base = (o) => o.setName(x.n).setDescription(x.d).setRequired(!!x.req);
  switch (x.t) {
    case 'user': return sc.addUserOption(base);
    case 'role': return sc.addRoleOption(base);
    case 'bool': return sc.addBooleanOption(base);
    case 'int': return sc.addIntegerOption((o) => { base(o); if (x.min != null) o.setMinValue(x.min); if (x.max != null) o.setMaxValue(x.max); return o; });
    case 'chan': return sc.addChannelOption((o) => { base(o); if (x.types) o.addChannelTypes(...x.types); return o; });
    default: return sc.addStringOption((o) => {
      base(o); if (x.max) o.setMaxLength(x.max);
      if (x.choices) o.addChoices(...x.choices.map((v) => (typeof v === 'string' ? { name: v, value: v } : v)));
      else if (x.ac) o.setAutocomplete(true);
      return o;
    });
  }
}
function build(cat) {
  const b = new SlashCommandBuilder().setName(cat.name).setDescription(cat.description);
  if (b.setContexts) b.setContexts(0); else b.setDMPermission(false);
  for (const c of cat.commands) {
    b.addSubcommand((sc) => {
      sc.setName(c.name).setDescription(c.desc);
      for (const x of [...c.opts].sort((a, z) => (z.req ? 1 : 0) - (a.req ? 1 : 0))) addOpt(sc, x);
      return sc;
    });
  }
  return b.toJSON();
}

/* ---------- running a command (slash or prefix) ---------- */
function ctx(i, me) {
  const o = i.options;
  return {
    i, g: i.guild, ch: i.channel, me, cats, isOwner: isOwner(i.user.id), prefix: getPrefix(i.guildId), short: prefix.shortOf,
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
async function execute(i, cat, def) {
  const label = `/${cat.name} ${def.name}`;
  await i.deferReply(def.ephemeral ? { flags: ui.EPH } : undefined);
  try {
    if (def.owner && !isOwner(i.user.id)) throw new UserError('🔒 Owner-only control', 'This command can only be used by the Uranium bot owner.');
    const flags = G().config.flags || {};
    if (flags.maintenance === true && !isOwner(i.user.id)) throw new UserError('🛠️ Uranium is under maintenance', String(flags.maintenanceMessage || 'The bot is being updated right now. Please try again shortly.'));
    if (flags.musicEnabled === false && cat.name === 'music' && !isOwner(i.user.id)) throw new UserError('🎵 Music is temporarily disabled', 'The bot owner has paused music playback. Please try again later.');
    if (def.premium && !premium.hasAccess(i.guildId, i.user.id)) throw new UserError('💎 This server feature requires Premium access.', 'Only the bot owner can grant it with `/license grant` or `!premium add @member`.');
    const me = await i.guild.members.fetchMe();
    if (def.perm) {
      const securityExtraOwner = cat.name === 'security' && (db.g(i.guildId).config.securityExtraOwners || []).map(String).includes(String(i.user.id));
      if (!i.memberPermissions.has(def.perm) && !securityExtraOwner && !isOwner(i.user.id) && String(i.user.id) !== String(i.guild.ownerId)) throw new UserError(`You need the **${permName(def.perm)}** permission to use \`${label}\`.`, 'Ask a server admin to give you that permission or have the server owner delegate security access.');
      if (!me.permissions.has(def.perm)) throw new UserError(`I (Uranium) am missing the **${permName(def.perm)}** permission.`, 'Give my role that permission in Server Settings → Roles. Run the setup check to see everything I need.');
    }
    const c = ctx(i, me);
    if (def.danger && !(await ui.confirm(i, def.danger))) return { ok: false, error: 'The user cancelled or did not confirm.' };
    const r = def.custom ? await def.run(c) : await ui.animate(i, label, () => def.run(c));
    if (r?.handled) return { ok: true, note: 'Done (the result was shown in the channel).' };
    await ui.sendResult(i, { ...r, category: cat.name, command: def.name });
    modlog(i, cat, def, r);
    return { ok: true, title: r.title, details: String(r.desc || '').slice(0, 300) };
  } catch (e) { await ui.sendError(i, e, label); return { ok: false, error: String(e?.message || e).slice(0, 300) }; }
}
async function slash(i) {
  if (!i.inGuild() || !i.guild) return i.reply({ embeds: [ui.errorEmbed('This command only works inside a server.', 'Use it in a server channel.')], flags: ui.EPH });
  if (blacklisted(i.user.id) && !isOwner(i.user.id)) return i.reply({ embeds: [ui.errorEmbed('You are not allowed to use this bot.')], flags: ui.EPH });
  const cat = byName.get(i.commandName); const def = cat?.map.get(i.options.getSubcommand(false));
  if (!def) return i.reply({ embeds: [ui.errorEmbed('This command does not exist.', 'It may have been removed. Open the help menu to see all commands.')], flags: ui.EPH });
  return execute(i, cat, def);
}
async function modlog(i, cat, def, r) {
  try {
    if (!r?.case) return; const id = db.g(i.guildId).config.modlog; if (!id) return;
    const ch = await i.guild.channels.fetch(id).catch(() => null); if (!ch) return;
    const e = ui.resultEmbed(r); e.addFields({ name: 'Moderator', value: `<@${i.user.id}>`, inline: true }, { name: 'Command', value: `\`/${cat.name} ${def.name}\``, inline: true });
    await ch.send({ embeds: [e] });
  } catch { /* log channel not reachable */ }
}

/* ---------- prefix / no-prefix messages ---------- */
async function onMessage(msg) {
  try {
    if (msg.author.bot) return;
    // Discord can reject a reply if the source message was deleted before
    // the REST request arrived. Fall back to a normal channel message.
    const originalReply = msg.reply.bind(msg);
    msg.reply = async (...args) => {
      try {
        return await originalReply(...args);
      } catch (error) {
        const detail = JSON.stringify(error?.rawError?.errors || {});
        if (error?.code !== 50035 || !detail.includes('message_reference')) throw error;
        console.warn('[messages] Reply reference was rejected; retrying without a reference.');
        return msg.channel.send(args[0]);
      }
    };
    if (!msg.guild) { if (msg.content) return handleDM(msg); return; }
    serverBackup.archiveMessage(msg);
    if (!msg.content) { await stats.inspectAfkMessage(msg); stats.recordMessage(msg); return; }
    if (await fortress.inspectMessage(msg)) return;
    if (msg.member) { try { if (await automod.enforce(msg, db.g(msg.guild.id))) return; } catch (e) { console.error('[automod]', e.message); } }
    await stats.inspectAfkMessage(msg);
    stats.recordMessage(msg);
    engagement.recordMessage(msg);
    const px = getPrefix(msg.guild.id); const owner = isOwner(msg.author.id); let body = null, viaPrefix = true, mention = false, npAi = false;
    if (msg.content.startsWith(px)) body = msg.content.slice(px.length);
    // Preserve ! as a compatibility prefix after a server changes its custom prefix.
    else if (px !== '!' && msg.content.startsWith('!')) body = msg.content.slice(1);
    else { const m = new RegExp(`^<@!?${client.user.id}>\\s*`).exec(msg.content); if (m) { body = msg.content.slice(m[0].length); mention = true; } }
    if (body == null) {
      const inAi = db.g(msg.guild.id).config.aiChannel === msg.channelId;
      if ((owner && G().config.np !== false) || np.has(msg.author.id) || db.g(msg.guild.id).config.npServer === true) { body = msg.content; viaPrefix = false; npAi = inAi; }
      else if (inAi) return aiGo(msg, msg.content, owner);
      else return;
    }
    body = body.trim();
    if (!body) { if (viaPrefix) await msg.reply({ embeds: [ui.infoEmbed('☢️ Hi, I am Uranium', `My prefix here is \`${px}\`. Type \`${px}help\` to open the menu.`, ui.COLORS.ok)], allowedMentions: { repliedUser: false } }); return; }
    const tokens = prefix.tokenize(body);
    if (tokens[0]?.text.toLowerCase() === 'np' && tokens[1]?.text.toLowerCase() === 'server') {
      const action = (tokens[2]?.text || 'help').toLowerCase();
      const reply = (embed) => msg.reply({ embeds: [embed], allowedMentions: { repliedUser: false } });
      if (!['add', 'remove', 'status', 'help'].includes(action)) return reply(ui.infoEmbed('⚡ Server no-prefix', 'Use `np server add`, `np server remove`, or `np server status`.'));
      if (!msg.member?.permissions.has('ManageGuild') && msg.author.id !== msg.guild.ownerId) {
        return reply(ui.errorEmbed('You need **Manage Server** permission to change server-wide no-prefix access.'));
      }
      const cfg = db.g(msg.guild.id).config;
      if (action === 'add') {
        if (cfg.npServer === true) return reply(ui.infoEmbed('⚡ Already enabled', 'Server-wide no-prefix access is already **ON**.'));
        cfg.npServer = true; db.save();
        return reply(ui.okEmbed('⚡ Server no-prefix enabled', 'Everyone in this server can now use supported Uranium prefix commands without typing the prefix.\n\nNormal command permissions still apply. Owner-only commands, Premium checks, and bot safety restrictions are **not** bypassed.\n\nDisable it with `np server remove`.'));
      }
      if (action === 'remove') {
        if (cfg.npServer !== true) return reply(ui.infoEmbed('💤 Already disabled', 'Server-wide no-prefix access is already **OFF**.'));
        cfg.npServer = false; db.save();
        return reply(ui.okEmbed('💤 Server no-prefix disabled', 'Members must use the configured prefix again, unless they have individual no-prefix access.'));
      }
      if (action === 'status') return reply(ui.infoEmbed('⚡ Server no-prefix status', `Server-wide no-prefix is **${cfg.npServer === true ? 'ON' : 'OFF'}**.\nUse \`np server add\` to enable it or \`np server remove\` to disable it.`));
      return reply(ui.infoEmbed('⚡ Server no-prefix', 'Use `np server add`, `np server remove`, or `np server status`.'));
    }
    if (viaPrefix && tokens[0].text.toLowerCase() === 'prefix') return setPrefix(msg, tokens, px);
    const hit = prefix.resolve(tokens);
    console.log('[commands] Prefix message parsed:', { guildId: msg.guild.id, configuredPrefix: px, usedLegacyPrefix: px !== '!' && msg.content.startsWith('!'), command: hit ? `${hit.cat.name} ${hit.def.name}` : null });
    if (!hit) { if (mention) return aiGo(msg, body, owner, true); if (npAi) return aiGo(msg, body, owner); return; }
    if (blacklisted(msg.author.id) && !owner) return;
    if (hit.def.owner && !owner) return;
    if (hit.def.premium && !premium.hasAccess(msg.guild.id, msg.author.id)) return msg.reply({ embeds: [ui.errorEmbed('💎 This server feature requires Premium access.', 'Only the bot owner can grant it with `!premium add @member`.')], allowedMentions: { repliedUser: false } });
    const member = msg.member || await msg.guild.members.fetch(msg.author.id).catch(() => null); if (!member) return;
    const vals = {}; const fi = prefix.fakeInteraction(msg, member, hit.def, vals, client); fi.srcId = msg.id;
    const alias = prefix.shortOf(hit.cat.name, hit.def.name);
    try {
      Object.assign(vals, await prefix.parseArgs({ msg, client, guild: msg.guild }, hit.def, tokens.slice(hit.used), body, prefix.usage(px, alias, hit.def)));
    } catch (e) {
      if (mention) return aiGo(msg, body, owner, true); if (npAi) return aiGo(msg, body, owner);
      if (!viaPrefix) return; await msg.channel.sendTyping().catch(() => {}); return ui.sendError(fi, e, `${px}${alias}`); }
    msg.channel.sendTyping().catch(() => {});
    return execute(fi, hit.cat, hit.def);
  } catch (e) { console.error('Message handler error:', e); }
}
/* Owner-only: run a normal Uranium prefix command on behalf of the verified owner from the AI chat. */
async function runOwnerCommand(msg, body) {
  if (!isOwner(msg.author.id) || !ownerSessionActive(msg.author.id)) return { ok: false, reason: 'locked' };
  const tokens = prefix.tokenize(String(body || '').trim());
  const hit = tokens.length ? prefix.resolve(tokens) : null;
  if (!hit || hit.cat.name === 'ai') return { ok: false, reason: 'not_found' };
  const member = msg.member || await msg.guild.members.fetch(msg.author.id).catch(() => null);
  if (!member) return { ok: false, reason: 'no_member' };
  const px = getPrefix(msg.guild.id);
  const vals = {}; const fi = prefix.fakeInteraction(msg, member, hit.def, vals, client); fi.srcId = msg.id;
  const alias = prefix.shortOf(hit.cat.name, hit.def.name);
  try {
    Object.assign(vals, await prefix.parseArgs({ msg, client, guild: msg.guild }, hit.def, tokens.slice(hit.used), String(body), prefix.usage(px, alias, hit.def)));
  } catch (e) { await ui.sendError(fi, e, `${px}${alias}`); return { ok: false, reason: 'bad_args' }; }
  console.log('[security] Owner ran command via AI chat:', hit.cat.name, hit.def.name);
  await execute(fi, hit.cat, hit.def);
  return { ok: true };
}
async function setPrefix(msg, tokens, px) {
  const reply = (e) => msg.reply({ embeds: [e], allowedMentions: { repliedUser: false } });
  if (!tokens[1]) return reply(ui.infoEmbed('🔧 Prefix', `The prefix here is \`${px}\`.\nChange it with \`${px}prefix <new>\`.`));
  if (!msg.member?.permissions.has('ManageGuild')) return reply(ui.errorEmbed('You need the **Manage Server** permission to change the prefix.'));
  const newPx = tokens[1].text; if (newPx.length > 3 || /[`\s]/.test(newPx)) return reply(ui.errorEmbed('The prefix must be 1 to 3 characters.', 'Example: `!`, `?`, `u.`'));
  db.g(msg.guild.id).config.prefix = newPx; db.save(); return reply(ui.okEmbed('Prefix changed', `The new prefix is \`${newPx}\`.`));
}

/* ---------- buttons & autocomplete ---------- */
async function autocomplete(i) {
  try {
    const f = i.options.getFocused(true);
    if (f.name !== 'rule' || !i.guild) return i.respond([]);
    const l = [...(await i.guild.autoModerationRules.fetch()).values()].filter((r) => r.name.toLowerCase().includes(String(f.value).toLowerCase())).slice(0, 25);
    await i.respond(l.map((r) => ({ name: `${r.enabled ? '🟢' : '🔴'} ${r.name}`.slice(0, 100), value: r.id })));
  } catch { await i.respond([]).catch(() => {}); }
}
async function button(i) {
  const [kind, a] = i.customId.split(':');
  if (kind === 'template') return supportTemplate.onButton(i);
  if (kind === 'ticket') return tickets.onComponent(i);
  if (['cf', 'help', 'eb', 'lst', 'sv', 'appem'].includes(kind)) return; // handled by collectors
  if (kind === 'mu') return music.onComponent(i);
  if (kind === 'anx') return require('./lib/antinuke-ui').onAlertButton(i);
  if (kind === 'modshift') return require('./commands/modshift').onButton(i);
  if (kind === 'ai') { ai.resetHistory(i.channelId, i.user.id, i.guildId || 'dm'); return i.reply({ content: '🧠 I forgot our earlier messages here.', flags: ui.EPH }); }
  if (['poll', 'gw', 'rp', 'tk'].includes(kind)) { if (i.inGuild() && blacklisted(i.user.id)) return i.reply({ content: 'You are not allowed to use this bot.', flags: ui.EPH }); return premium.onButton(i); }
  const deny = (m) => i.reply({ embeds: [ui.errorEmbed(m)], flags: ui.EPH });
  if (kind === 'dismiss') {
    if (i.user.id !== a) return deny('Only the moderator who ran the command can dismiss it.');
    // Components V2 messages cannot be emptied (Discord error 50006), so they are removed instead.
    if (i.message?.flags?.has?.(1 << 15)) { await i.deferUpdate().catch(() => {}); return i.message.delete().catch(() => {}); }
    return i.update({ components: [] });
  }
  if (kind === 'case') {
    const x = db.getCase(i.guildId, Number(a)); if (!x) return deny('That case no longer exists.');
    return i.reply({ flags: ui.EPH, embeds: [ui.infoEmbed(`📋 Case #${x.id} — ${x.type}`, null).addFields({ name: 'User', value: `<@${x.userId}> (\`${x.userId}\`)` }, { name: 'Moderator', value: `<@${x.modId}>`, inline: true }, { name: 'When', value: `<t:${Math.floor(x.at / 1000)}:R>`, inline: true }, { name: 'Reason', value: x.reason || '—' })] });
  }
  if (kind === 'undo') {
    const p = ui.pending.get(a); if (!p) return deny('This Undo button expired (they last 10 minutes).');
    if (i.user.id !== p.userId) return deny('Only the moderator who ran the command can undo it.');
    ui.pending.delete(a); await i.deferUpdate();
    try {
      await p.fn(); await i.editReply({ components: [] });
      await i.followUp({ embeds: [ui.okEmbed('Undone', p.label)], flags: ui.EPH });
    } catch (e) { await i.followUp({ embeds: [ui.errorEmbed('The undo failed.', e?.message)], flags: ui.EPH }).catch(() => {}); }
  }
}

/* ---------- scheduler ---------- */
async function fetchScheduleResource(promise, missingCodes = []) {
  try { return await promise; }
  catch (error) { if (error.status === 404 || missingCodes.includes(error.code)) return null; throw error; }
}
async function tick() {
  for (const s of db.dueSchedules()) {
    try {
      let complete = false;
      if (s.type === 'reminder') {
        if (s.channelId) {
          const channel = await fetchScheduleResource(client.channels.fetch(s.channelId), [10003]);
          if (!channel?.isTextBased()) complete = true;
          else { await channel.send({ content: '⏰ **Scheduled server reminder**\n' + String(s.text || '').slice(0, 1800), allowedMentions: { parse: [] } }); complete = true; }
        } else {
          const user = await fetchScheduleResource(client.users.fetch(s.userId), [10013]);
          if (!user) complete = true;
          else { await user.send('⏰ **Your Uranium reminder**\n' + String(s.text || '').slice(0, 1800)); complete = true; }
        }
        if (complete && s.guildId) {
          const record = db.g(s.guildId); record.reminderHistory ||= [];
          record.reminderHistory.push({ id: s.id, userId: s.userId, text: s.text, sentAt: Date.now() });
          record.reminderHistory = record.reminderHistory.slice(-100); db.save();
        }
      } else if (s.type === 'giveaway') complete = await premium.endGiveaway(client, s);
      else {
        const g = await fetchScheduleResource(client.guilds.fetch(s.guildId), [10004]);
        if (!g) complete = true;
        else if (s.type === 'unban') {
          const ban = await fetchScheduleResource(g.bans.fetch(s.userId), [10026]);
          if (ban) { await g.members.unban(s.userId, 'Temp ban expired'); db.addCase(s.guildId, { type: 'unban', userId: s.userId, modId: client.user.id, reason: 'Temp ban expired' }); }
          complete = true;
        } else if (s.type === 'unrole') {
          const member = await fetchScheduleResource(g.members.fetch(s.userId), [10007]);
          if (!member || !member.roles.cache.has(s.roleId)) complete = true;
          else { await member.roles.remove(s.roleId, 'Temp role expired'); complete = true; }
        } else if (s.type === 'unlock') {
          const channel = await fetchScheduleResource(g.channels.fetch(s.channelId), [10003]);
          if (!channel?.permissionOverwrites) complete = true;
          else {
            await channel.permissionOverwrites.edit(g.roles.everyone, { SendMessages: null }, { reason: 'Timed lockdown ended' });
            channel.send?.({ embeds: [ui.okEmbed('Channel unlocked', 'The timed lockdown has ended.')] }).catch(() => {});
            complete = true;
          }
        } else {
          console.warn('Unknown scheduled action; removing it:', s.type);
          complete = true;
        }
      }
      if (complete) db.dropSchedule(s.id);
      else db.retrySchedule(s.id, new Error('Scheduled action did not confirm completion'));
    } catch (e) {
      console.error('Schedule action failed; it will be retried:', e.message);
      db.retrySchedule(s.id, e);
    }
  }
}

/* ---------- client ---------- */
const onReady = async () => {
  if (started) return; started = true;
  console.log(`✅ Uranium online as ${client.user.tag}`);
  const st = G().config.status; const T = { playing: ActivityType.Playing, watching: ActivityType.Watching, listening: ActivityType.Listening, competing: ActivityType.Competing };
  client.user.setActivity(st ? st.text : '/help • !help', { type: st ? T[st.type] : ActivityType.Watching });
  if (process.env.ENABLE_GUILD_MEMBERS_INTENT !== 'true') console.log('[config] Server Members Intent is off; welcome/goodbye automation stays paused until ENABLE_GUILD_MEMBERS_INTENT=true.');
  if (!contentIntent) console.log('[config] Message Content Intent is off; prefix commands use @mention until it is enabled in the Developer Portal.');
  loadOwners(); emojis.ensure(client); music.startWatch(client); serverBackup.start(client); void syncEntitlements();
  require('./lib/ytdl').install().then((bin) => { if (bin) console.log('[music] yt-dlp ready: ' + bin); }).catch(() => {});
  try {
    const rest = new REST({ version: '10' }).setToken(DISCORD_BOT_TOKEN);
    const route = DEV_GUILD_ID ? Routes.applicationGuildCommands(DISCORD_CLIENT_ID, DEV_GUILD_ID) : Routes.applicationCommands(DISCORD_CLIENT_ID);
    const body = cats.map(build);
    // Discord's bulk overwrite also replaces PRIMARY_ENTRY_POINT commands.
    // Preserve the app's Activity entry point instead of accidentally deleting it.
    if (!DEV_GUILD_ID) {
      const existing = await rest.get(Routes.applicationCommands(DISCORD_CLIENT_ID));
      const entryPoints = (Array.isArray(existing) ? existing : [])
        .filter((command) => command.type === 4)
        .map(({ name, description, type, handler }) => ({ name, description, type, handler }));
      body.push(...entryPoints);
    }
    await rest.put(route, { body });
    console.log(`✅ Registered ${cats.length} command groups and preserved the app Entry Point command`);
  } catch (e) { console.error('❌ Command registration failed:', e.rawError ? JSON.stringify(e.rawError).slice(0, 800) : e); }
  setInterval(tick, 30000).unref(); tick();
  setInterval(() => { for (const guild of client.guilds.cache.values()) stats.updateCounters(guild).catch(() => {}); }, 5 * 60 * 1000).unref();
  art.build().then((ok) => ok && console.log('✅ Banner animation ready'));
};
const welcome = require('./lib/welcome');
async function onGuildCreate(guild) {
  const rec = db.g(guild.id);
  if (rec.welcomedAt) return; // already greeted (reconnects / outages never spam)
  rec.welcomedAt = Date.now(); db.save();
  logActivity({ type: 'guildJoin', guildId: guild.id, guild: guild.name, text: 'Uranium added to ' + guild.name + ' (' + (guild.memberCount || 0) + ' members)' });
  console.log('[guildCreate] Joined guild:', { id: guild.id, members: guild.memberCount || 0 });
  // 1) Server welcome card
  try {
    await guild.channels.fetch().catch(() => {});
    let channel = guild.systemChannel && guild.systemChannel.permissionsFor?.(guild.members.me)?.has?.('SendMessages') ? guild.systemChannel : null;
    if (!channel) {
      const list = [...guild.channels.cache.values()].filter((c) => c.type === 0 && c.permissionsFor?.(guild.members.me)?.has?.('SendMessages')).sort((a, b) => a.rawPosition - b.rawPosition);
      channel = list[0] || null;
    }
    if (channel) await channel.send(welcome.buildGuildWelcome(guild, false));
    else console.warn('[guildCreate] No sendable text channel in', guild.id);
  } catch (error) { console.warn('[guildCreate] Server welcome failed:', error.message); }
  // 2) DM the server owner (silently ignore closed DMs)
  try {
    const owner = await guild.fetchOwner();
    if (owner && !owner.user?.bot) await owner.send(welcome.buildGuildWelcome(guild, true));
  } catch (error) { console.log('[guildCreate] Owner DM skipped:', String(error?.message || error).slice(0, 120)); }
}
function makeClient(withContent) {
  contentIntent = withContent;
  const intents = [GatewayIntentBits.Guilds, GatewayIntentBits.GuildModeration, GatewayIntentBits.GuildVoiceStates, GatewayIntentBits.GuildMessages, GatewayIntentBits.GuildMessageReactions, GatewayIntentBits.DirectMessages];
  if (withContent) intents.push(GatewayIntentBits.MessageContent);
  if (process.env.ENABLE_GUILD_MEMBERS_INTENT === 'true') intents.push(GatewayIntentBits.GuildMembers);
  client = new Client({ intents, partials: [Partials.Channel, Partials.Message, Partials.Reaction, Partials.User] });
  lavalink.init(client);
  client.on('interactionCreate', (i) => {
    console.log('[events] interactionCreate received:', { type: i.type, command: i.commandName || null, guildId: i.guildId || null });
    Promise.resolve().then(() => i.isAutocomplete() ? autocomplete(i) : i.isChatInputCommand() ? slash(i) : (i.isButton() || i.isStringSelectMenu()) ? button(i) : null)
      .catch((e) => console.error('Interaction error:', e));
  });
  client.on('messageCreate', (msg) => {
    if (!msg.author?.bot) {
      console.log('[events] messageCreate received:', {
        guildId: msg.guildId || null,
        channelId: msg.channelId,
        authorId: msg.author?.id || null,
        contentAvailable: typeof msg.content === 'string' && msg.content.length > 0,
        mentionsBot: Boolean(client.user && msg.mentions?.users?.has(client.user.id))
      });
    }
    return onMessage(msg);
  });
  client.on('channelDelete', (channel) => setTimeout(() => serverBackup.recoverDeletedChannel(channel).catch((error) => console.error('[backup channel recovery]', error.message)), 1200));
  client.on('roleDelete', (role) => setTimeout(() => serverBackup.recoverDeletedRole(role).catch((error) => console.error('[backup role recovery]', error.message)), 1200));
  client.on('guildAuditLogEntryCreate', (entry, guild) => {
    fortress.inspectAuditEntry(entry, guild, client.user?.id).catch((error) => console.error('[fortress anti-nuke]', error.message));
  });
  client.on('guildWebhooksUpdate', async (channel) => {
    try {
      const { AuditLogEvent } = require('discord.js');
      const logs = await channel.guild.fetchAuditLogs({ limit: 8 });
      const recent = [...logs.entries.values()].filter(entry => [AuditLogEvent.WebhookCreate, AuditLogEvent.WebhookUpdate, AuditLogEvent.WebhookDelete].includes(entry.action) && Date.now() - entry.createdTimestamp < 30000);
      for (const entry of recent) await fortress.inspectAuditEntry(entry, channel.guild, client.user?.id);
    } catch (error) { console.error('[fortress webhook monitor]', error.message); }
  });
  client.on('voiceStateUpdate', (oldState, newState) => stats.recordVoice(oldState, newState));
  client.on('guildCreate', (guild) => { void onGuildCreate(guild).catch((error) => console.error('[guildCreate]', error.message)); });
  client.on('guildMemberAdd', async (member) => {
    stats.recordMember(member.guild, true);
    fortress.onMemberJoin(member).catch((error) => console.error('[fortress join]', error.message));
    try {
      const cfg = db.g(member.guild.id).config, id = cfg.welcomeChannel;
      if (!id || cfg.welcomeEnabled === false) return;
      const ch = await member.guild.channels.fetch(id).catch(() => null);
      if (!ch?.isTextBased()) return;
      const content = String(cfg.welcomeMessage || 'Welcome {user} to **{server}**!').replaceAll('{user}', '<@' + member.id + '>').replaceAll('{username}', member.user.username).replaceAll('{server}', member.guild.name).replaceAll('{memberCount}', String(member.guild.memberCount)).replaceAll('{membercount}', String(member.guild.memberCount));
      await ch.send({ content, allowedMentions: { users: [member.id] } });
    } catch (e) { console.error('[welcome]', e.message); }
    try {
      const jl = db.g(member.guild.id).config.joinLeaveLogChannel;
      if (jl) { const c2 = await member.guild.channels.fetch(jl).catch(() => null); if (c2?.isTextBased?.()) await c2.send({ content: `📥 **${member.user.username}** joined — now ${member.guild.memberCount} members.`, allowedMentions: { parse: [] } }); }
    } catch (e) { console.error('[joinlog]', e.message); }
  });
  client.on('guildMemberRemove', async (member) => {
    stats.recordMember(member.guild, false);
    try {
      const cfg = db.g(member.guild.id).config, id = cfg.goodbyeChannel;
      if (!id || cfg.goodbyeEnabled === false) return;
      const ch = await member.guild.channels.fetch(id).catch(() => null);
      if (!ch?.isTextBased()) return;
      const content = String(cfg.goodbyeMessage || '**{username}** has left **{server}**.').replaceAll('{user}', member.user.username).replaceAll('{username}', member.user.username).replaceAll('{server}', member.guild.name).replaceAll('{memberCount}', String(member.guild.memberCount)).replaceAll('{membercount}', String(member.guild.memberCount));
      await ch.send({ content, allowedMentions: { parse: [] } });
    } catch (e) { console.error('[goodbye]', e.message); }
    try {
      const jl = db.g(member.guild.id).config.joinLeaveLogChannel;
      if (jl) { const c2 = await member.guild.channels.fetch(jl).catch(() => null); if (c2?.isTextBased?.()) await c2.send({ content: `📤 **${member.user?.username || member.id}** left — now ${member.guild.memberCount} members.`, allowedMentions: { parse: [] } }); }
    } catch (e) { console.error('[leavelog]', e.message); }
  });
  client.on('messageReactionAdd', async (reaction, user) => {
    try {
      if (user.bot) return;
      if (reaction.partial) await reaction.fetch();
      const msg = reaction.message, guild = msg.guild;
      if (!guild || !['⭐', '🌟'].includes(reaction.emoji.name) || reaction.count < 3) return;
      const cfg = db.g(guild.id).config, channelId = cfg.starboardChannel;
      if (!channelId || msg.channelId === channelId) return;
      const data = db.g(guild.id); data.starboard ||= {};
      if (data.starboard[msg.id]) return;
      const dest = await guild.channels.fetch(channelId).catch(() => null);
      if (!dest?.isTextBased()) return;
      const embed = new EmbedBuilder().setColor(0xffd166).setAuthor({ name: msg.author?.tag || 'Unknown member', iconURL: msg.author?.displayAvatarURL?.() }).setDescription((msg.content || '[No text content]').slice(0, 3500)).addFields({ name: 'Source', value: '<#' + msg.channelId + '>', inline: true }, { name: 'Jump', value: '[Open message](' + msg.url + ')', inline: true }).setFooter({ text: '⭐ ' + reaction.count + ' stars' }).setTimestamp(msg.createdAt);
      const attachment = msg.attachments?.find(a => a.contentType?.startsWith('image/'));
      if (attachment) embed.setImage(attachment.url);
      const posted = await dest.send({ embeds: [embed], allowedMentions: { parse: [] } });
      data.starboard[msg.id] = posted.id; db.save();
    } catch (e) { console.error('[starboard]', e.message); }
  });
  client.on('messageDelete', async (m) => {
    if (m.guild && m.content && !m.author?.bot) premium.snipes.set(m.channelId, { content: m.content, author: m.author?.username || 'unknown', authorId: m.author?.id, at: Date.now() });
    try {
      if (!m.guild || m.author?.bot) return;
      const id = db.g(m.guild.id).config.messageLogChannel; if (!id) return;
      const ch = await m.guild.channels.fetch(id).catch(() => null); if (!ch?.isTextBased?.()) return;
      await ch.send({ embeds: [new EmbedBuilder().setColor(0xff4d6d).setTitle('🗑️ Message deleted').addFields({ name: 'Author', value: `<@${m.author?.id || 'unknown'}>`, inline: true }, { name: 'Channel', value: `<#${m.channelId}>`, inline: true }, { name: 'Content', value: String(m.content || '[no text content]').slice(0, 900) }).setTimestamp()], allowedMentions: { parse: [] } });
    } catch (e) { console.error('[messagelog]', e.message); }
  });
  client.on('messageUpdate', async (oldMsg, newMsg) => {
    try {
      if (!newMsg.guild || newMsg.author?.bot || !oldMsg.content || oldMsg.content === newMsg.content) return;
      const id = db.g(newMsg.guild.id).config.messageLogChannel; if (!id) return;
      const ch = await newMsg.guild.channels.fetch(id).catch(() => null); if (!ch?.isTextBased?.()) return;
      await ch.send({ embeds: [new EmbedBuilder().setColor(0xffb84d).setTitle('✏️ Message edited').addFields({ name: 'Author', value: `<@${newMsg.author?.id || 'unknown'}>`, inline: true }, { name: 'Channel', value: `<#${newMsg.channelId}>`, inline: true }, { name: 'Before', value: String(oldMsg.content).slice(0, 500) }, { name: 'After', value: String(newMsg.content || '').slice(0, 500) }).setTimestamp()], allowedMentions: { parse: [] } });
    } catch (e) { console.error('[messagelog]', e.message); }
  });
  const startAfterGatewayReady = (source) => {
    console.log(`[gateway] Startup readiness reached via ${source}.`);
    void onReady().catch((error) => console.error('[startup] Ready initialization failed:', error));
  };
  client.once('clientReady', () => startAfterGatewayReady('clientReady'));
  // shardReady fires as soon as Discord accepts the Gateway READY packet.
  // clientReady can be delayed while a large guild cache is hydrated; do not
  // tear down a healthy Gateway connection just because that cache is slow.
  client.once('shardReady', (id) => {
    console.log(`[gateway] Shard ${id} is ready; starting while guild cache finishes syncing.`);
    startAfterGatewayReady('shardReady');
  });
  client.on('error', (e) => console.error('[gateway] Client error:', e));
  client.on('shardError', (e) => console.error('[gateway] Shard error:', e));
  client.on('shardReady', (id) => console.log(`[gateway] Shard ${id} is ready.`));
  client.on('shardReconnecting', (id) => console.warn(`[gateway] Shard ${id} is reconnecting.`));
  client.on('shardDisconnect', (event, id) => console.warn('[gateway] Shard disconnected:', { shardId: id, code: event?.code, reason: event?.reason || 'No reason supplied', wasClean: event?.wasClean }));
  client.on('shardResume', (id, replayedEvents) => console.log('[gateway] Shard resumed:', { shardId: id, replayedEvents }));
  client.on('warn', (warning) => console.warn('[discord.js]', warning));
  client.on('debug', (message) => {
    if (/websocket|gateway|heartbeat|identify|resume|connect|close/i.test(message)) {
      console.log('[discord.js debug]', message);
    }
  });
  return client;
}
process.on('unhandledRejection', (e) => console.error('Unhandled:', e));
async function shutdown(signal) {
  console.log(`Received ${signal}; flushing Uranium data before shutdown.`);
  stopRenderKeepAlive();
  await db.close().catch((error) => console.error('[db] Shutdown flush failed:', error.message));
  serverBackup.stop();
  if (client) client.destroy();
  process.exit(0);
}
process.once('SIGTERM', () => shutdown('SIGTERM'));
process.once('SIGINT', () => shutdown('SIGINT'));
async function loginAndWaitUntilReady(cl, timeoutMs = 45000) {
  const login = cl.login(DISCORD_BOT_TOKEN);
  const ready = waitForGatewayReady(cl, timeoutMs);
  const source = await Promise.all([login, ready]).then(([, event]) => event);
  console.log(`[gateway] Login confirmed by ${source}.`);
}

(async () => {
  try { await db.ready; }
  catch (error) {
    console.error('[db] Persistent database initialization failed; refusing to start with an unloaded state:', error.message);
    process.exit(1);
    return;
  }
  let withContent = true;
  let attempt = 0;
  // Run the REST diagnostic in the background: a slow Discord REST response must
  // never prevent the independent Gateway connection attempt from starting.
  void (async () => {
    try {
      const rest = new REST({ version: '10', timeout: 15000 }).setToken(DISCORD_BOT_TOKEN);
      const gateway = await rest.get(Routes.gatewayBot());
      console.log(`[gateway] Discord REST authentication passed; gateway host ${new URL(gateway.url).host}; recommended shards ${gateway.shards}.`);
    } catch (e) {
      const status = e?.status || e?.statusCode || null;
      console.error('[gateway] Discord REST preflight failed:', { status, code: e?.code || null, message: String(e?.message || e) });
      if (status === 401 || status === 403) console.error('[gateway] Discord rejected the configured bot credentials or access. Check the deployment environment secrets; do not paste credentials into chat.');
    }
  })();
  while (true) {
    const cl = makeClient(withContent);
    try {
      console.log(`[gateway] Starting Discord login (Message Content Intent: ${withContent ? 'enabled' : 'disabled'}).`);
      await loginAndWaitUntilReady(cl);
      return;
    } catch (e) {
      const message = String(e?.message || e);
      if (withContent && /disallowed intents/i.test(message)) {
        console.log('[gateway] Message Content Intent is disabled; retrying with mention-only prefix support.');
        try { cl.destroy(); } catch { /* ignore */ }
        if (client === cl) client = null;
        started = false;
        withContent = false;
        attempt = 0;
        continue;
      }
      console.error(`[gateway] Discord login attempt ${attempt + 1} failed:`, message);
      try { cl.destroy(); } catch { /* ignore */ }
      if (client === cl) client = null;
      started = false;
      const delay = Math.min(60000, 5000 * (2 ** Math.min(attempt, 4)));
      attempt += 1;
      console.warn(`[gateway] Retrying Discord login in ${Math.round(delay / 1000)} seconds.`);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
})();

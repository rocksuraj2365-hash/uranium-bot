// Guild settings read/validate/write for the live dashboard.
// All values are stored in the bot's existing guild config (db.g(id).config)
// and ModShift state, so bot commands and the dashboard share one source.
const db = require('./db');
const M = require('./modshift');
const automod = require('./automod');
const music = require('./music');

const SNOWFLAKE = /^\d{17,20}$/;
const TIMEZONES = () => { try { return Intl.supportedValuesOf('timeZone'); } catch { return ['UTC', 'Asia/Kolkata']; } };

function text(value, max) { return String(value ?? '').trim().slice(0, max); }
function bool(value, name) { if (typeof value !== 'boolean') throw new Error(`${name} must be true or false.`); return value; }
function int(value, name, min, max) { const n = Number(value); if (!Number.isFinite(n) || n < min || n > max) throw new Error(`${name} must be a number between ${min} and ${max}.`); return Math.round(n); }
function channelId(value, name) {
  const v = String(value ?? '').trim();
  if (!v) return '';
  if (!SNOWFLAKE.test(v)) throw new Error(`${name} must be a valid channel ID.`);
  return v;
}

function readSettings(guild) {
  const rec = db.g(guild.id); const c = rec.config;
  const ms = M.ensureState(rec); const snap = M.settingSnapshot(ms);
  const am = automod.settingsFor(rec);
  const msMusic = c.music || {};
  const tk = c.ticketing || {};
  return {
    prefix: c.prefix || '!',
    ai: process.env.AI_ENABLED === 'true' && !!require('./ai').status().key && c.ai === true,
    aiChannel: c.aiChannel || '',
    modlog: c.modlog || '',
    npServer: c.npServer === true,
    welcome: { enabled: c.welcomeEnabled !== false, channel: c.welcomeChannel || '', message: c.welcomeMessage || 'Welcome {user} to **{server}**!' },
    goodbye: { enabled: c.goodbyeEnabled !== false, channel: c.goodbyeChannel || '', message: c.goodbyeMessage || '**{username}** has left **{server}**.' },
    automod: {
      enabled: am.enabled, blockInvites: am.blockInvites, blockLinks: am.blockLinks, blockEveryone: am.blockEveryone,
      spamEnabled: am.spamEnabled, spamThreshold: am.spamThreshold, spamWindowSec: am.spamWindowSec,
      capsEnabled: am.capsEnabled, capsPercent: am.capsPercent, badWordsEnabled: am.badWordsEnabled, badWords: am.badWords,
      mentionSpamEnabled: am.mentionSpamEnabled, mentionLimit: am.mentionLimit, action: am.action, timeoutMinutes: am.timeoutMinutes,
      logChannel: am.logChannel, exemptRoles: am.exemptRoles, exemptChannels: am.exemptChannels,
    },
    logs: { modlog: c.modlog || '', messageLog: c.messageLogChannel || '', joinLeaveLog: c.joinLeaveLogChannel || '' },
    modshift: {
      timezone: snap.timezone, onDutyRole: snap.onDutyRole || '', seniorRole: snap.seniorRole || '', adminRole: snap.adminRole || '',
      alertsChannel: snap.alertsChannel || '', coverageChannel: snap.coverageChannel || '', handoverChannel: snap.handoverChannel || '',
      autoDutyRole: snap.autoDutyRole !== false && snap.autoDutyRole != null ? true : !!snap.autoDutyRole,
      escalationEnabled: snap.escalationEnabled !== false, pendingAgeMin: snap.pendingAgeMin || 60,
      coverageSlots: Array.isArray(ms.slots) ? ms.slots.length : 0,
    },
    music: {
      defaultStation: msMusic.defaultStation && music.byKey(msMusic.defaultStation) ? msMusic.defaultStation : (music.STATIONS[0] && music.STATIONS[0][0]),
      defaultVolume: Number.isFinite(Number(msMusic.defaultVolume)) ? Math.max(1, Math.min(100, Number(msMusic.defaultVolume))) : 50,
      djRole: msMusic.djRole || '',
    },
    tickets: {
      panelChannelId: tk.panelChannelId || '', logChannelId: tk.logChannelId || '', panelTitle: tk.panelTitle || '',
      panelMessage: tk.panelMessage || '', categories: Array.isArray(tk.categories) ? tk.categories.map((x) => ({ key: x.key, name: x.name })) : [],
    },
    updatedAt: rec.settingsUpdatedAt || null,
  };
}

// Applies a partial settings object. Returns { changed: string[] }.
function applySettings(guild, input, actorId = '') {
  const rec = db.g(guild.id); const c = rec.config; const changed = [];
  const s = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  if (s.prefix !== undefined) {
    const p = String(s.prefix || '');
    if (!p || p.length > 3 || /[`\s]/.test(p)) throw new Error('Prefix must be 1 to 3 characters with no spaces.');
    if ((c.prefix || '!') !== p) { c.prefix = p; changed.push('prefix'); }
  }
  if (s.aiChannel !== undefined) {
    const id = channelId(s.aiChannel, 'AI channel');
    if (id) c.aiChannel = id; else delete c.aiChannel; changed.push('aiChannel');
  }
  if (s.ai !== undefined) {
    const aiLocked = process.env.AI_ENABLED !== 'true' || !require('./ai').status().key;
    if (aiLocked && s.ai === true) throw new Error('AI is globally disabled while provider compliance is reviewed.');
    c.ai = aiLocked ? false : bool(s.ai, 'AI'); changed.push('ai');
  }
  if (s.npServer !== undefined) { c.npServer = bool(s.npServer, 'Server no-prefix'); changed.push('npServer'); }
  if (s.modlog !== undefined) { const id = channelId(s.modlog, 'Mod log channel'); if (id) c.modlog = id; else delete c.modlog; changed.push('modlog'); }

  if (s.welcome && typeof s.welcome === 'object') {
    const w = s.welcome;
    if (w.enabled !== undefined) { c.welcomeEnabled = bool(w.enabled, 'Welcome enabled'); changed.push('welcome.enabled'); }
    if (w.channel !== undefined) { const id = channelId(w.channel, 'Welcome channel'); if (id) c.welcomeChannel = id; else delete c.welcomeChannel; changed.push('welcome.channel'); }
    if (w.message !== undefined) { const m = text(w.message, 1500); if (!m) throw new Error('Welcome message cannot be empty.'); c.welcomeMessage = m; changed.push('welcome.message'); }
  }
  if (s.goodbye && typeof s.goodbye === 'object') {
    const g = s.goodbye;
    if (g.enabled !== undefined) { c.goodbyeEnabled = bool(g.enabled, 'Goodbye enabled'); changed.push('goodbye.enabled'); }
    if (g.channel !== undefined) { const id = channelId(g.channel, 'Goodbye channel'); if (id) c.goodbyeChannel = id; else delete c.goodbyeChannel; changed.push('goodbye.channel'); }
    if (g.message !== undefined) { const m = text(g.message, 1500); if (!m) throw new Error('Goodbye message cannot be empty.'); c.goodbyeMessage = m; changed.push('goodbye.message'); }
  }
  if (s.automod && typeof s.automod === 'object') {
    const a = s.automod; const cur = automod.settingsFor(rec); const next = { ...cur };
    for (const key of ['enabled', 'blockInvites', 'blockLinks', 'blockEveryone', 'spamEnabled', 'capsEnabled', 'badWordsEnabled', 'mentionSpamEnabled']) {
      if (a[key] !== undefined) next[key] = bool(a[key], 'automod.' + key);
    }
    if (a.spamThreshold !== undefined) next.spamThreshold = int(a.spamThreshold, 'Spam message threshold', 2, 30);
    if (a.spamWindowSec !== undefined) next.spamWindowSec = int(a.spamWindowSec, 'Spam window (seconds)', 2, 60);
    if (a.capsPercent !== undefined) next.capsPercent = int(a.capsPercent, 'Caps percentage', 30, 100);
    if (a.mentionLimit !== undefined) next.mentionLimit = int(a.mentionLimit, 'Mention limit', 2, 50);
    if (a.timeoutMinutes !== undefined) next.timeoutMinutes = int(a.timeoutMinutes, 'Timeout minutes', 1, 40320);
    if (a.action !== undefined) { if (!['delete', 'warn', 'timeout'].includes(a.action)) throw new Error('Automod action must be delete, warn or timeout.'); next.action = a.action; }
    if (a.logChannel !== undefined) next.logChannel = channelId(a.logChannel, 'Automod log channel');
    if (a.badWords !== undefined) {
      const raw = Array.isArray(a.badWords) ? a.badWords.join(',') : String(a.badWords || '');
      next.badWords = [...new Set(raw.split(/[\n,]+/).map((w) => w.trim().toLowerCase()).filter((w) => w.length >= 2 && w.length <= 60))].slice(0, 200);
    }
    for (const key of ['exemptRoles', 'exemptChannels']) {
      if (a[key] !== undefined) {
        if (!Array.isArray(a[key])) throw new Error('automod.' + key + ' must be a list of IDs.');
        next[key] = [...new Set(a[key].map((x) => String(x || '').trim()).filter(Boolean))];
        if (next[key].some((id) => !SNOWFLAKE.test(id))) throw new Error('automod.' + key + ' contains an invalid ID.');
        if (next[key].length > 50) throw new Error('automod.' + key + ' supports up to 50 entries.');
      }
    }
    if (JSON.stringify(next) !== JSON.stringify(cur)) { c.automod = next; changed.push('automod'); }
  }
  if (s.logs && typeof s.logs === 'object') {
    const l = s.logs;
    if (l.modlog !== undefined) { const id = channelId(l.modlog, 'Mod log channel'); if (id) c.modlog = id; else delete c.modlog; changed.push('logs.modlog'); }
    if (l.messageLog !== undefined) { const id = channelId(l.messageLog, 'Message log channel'); if (id) c.messageLogChannel = id; else delete c.messageLogChannel; changed.push('logs.messageLog'); }
    if (l.joinLeaveLog !== undefined) { const id = channelId(l.joinLeaveLog, 'Join/leave log channel'); if (id) c.joinLeaveLogChannel = id; else delete c.joinLeaveLogChannel; changed.push('logs.joinLeaveLog'); }
  }
  if (s.modshift && typeof s.modshift === 'object') {
    const m = s.modshift; const st = M.ensureState(rec);
    const map = { timezone: 'timezone', alertsChannel: 'alertsChannel', coverageChannel: 'coverageChannel', onDutyRole: 'onDutyRole', seniorRole: 'seniorRole', adminRole: 'adminRole', handoverChannel: 'handoverChannel' };
    for (const [key, msKey] of Object.entries(map)) {
      if (m[key] === undefined) continue;
      if (key === 'timezone') { M.applySetting(st, 'timezone', String(m[key])); changed.push('modshift.timezone'); continue; }
      const id = channelId(m[key], 'modshift.' + key);
      if (id && !guild.channels.cache.has(id) && guild.channels.cache.size > 0) throw new Error(`modshift.${key} is not a channel in this server.`);
      M.applySetting(st, msKey, id);
      changed.push('modshift.' + key);
    }
    if (m.autoDutyRole !== undefined) { M.applySetting(st, 'autoDutyRole', bool(m.autoDutyRole, 'modshift.autoDutyRole') ? 'on' : 'off'); changed.push('modshift.autoDutyRole'); }
    if (m.escalationEnabled !== undefined) { M.applySetting(st, 'escalationEnabled', bool(m.escalationEnabled, 'modshift.escalationEnabled') ? 'on' : 'off'); changed.push('modshift.escalationEnabled'); }
    if (m.pendingAgeMin !== undefined) { M.applySetting(st, 'pendingAgeMin', int(m.pendingAgeMin, 'modshift.pendingAgeMin', 1, 10080)); changed.push('modshift.pendingAgeMin'); }
  }
  if (s.music && typeof s.music === 'object') {
    const mu = s.music; c.music ||= {};
    if (mu.defaultStation !== undefined) {
      if (!music.byKey(mu.defaultStation)) throw new Error('Choose a valid default radio station.');
      c.music.defaultStation = mu.defaultStation; changed.push('music.defaultStation');
    }
    if (mu.defaultVolume !== undefined) { c.music.defaultVolume = int(mu.defaultVolume, 'Default volume', 1, 100); changed.push('music.defaultVolume'); }
    if (mu.djRole !== undefined) { const id = channelId(mu.djRole, 'DJ role'); if (id) c.music.djRole = id; else delete c.music.djRole; changed.push('music.djRole'); }
  }
  if (s.tickets && typeof s.tickets === 'object') {
    const t = s.tickets; c.ticketing ||= { categories: [] };
    for (const key of ['panelChannelId', 'logChannelId']) {
      if (t[key] !== undefined) { const id = channelId(t[key], 'tickets.' + key); if (id) c.ticketing[key] = id; else delete c.ticketing[key]; changed.push('tickets.' + key); }
    }
    if (t.panelTitle !== undefined) { c.ticketing.panelTitle = text(t.panelTitle, 256); changed.push('tickets.panelTitle'); }
    if (t.panelMessage !== undefined) { c.ticketing.panelMessage = text(t.panelMessage, 3500); changed.push('tickets.panelMessage'); }
  }
  if (changed.length) {
    rec.settingsUpdatedAt = Date.now();
    rec.settingsAudit ||= [];
    rec.settingsAudit.push({ at: rec.settingsUpdatedAt, by: String(actorId || ''), changed: [...new Set(changed)].slice(0, 40) });
    rec.settingsAudit = rec.settingsAudit.slice(-50);
    db.save();
  }
  return { changed: [...new Set(changed)] };
}

module.exports = { readSettings, applySettings };

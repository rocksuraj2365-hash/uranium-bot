// Message-based automod engine driven by dashboard settings (guild config.automod).
// Discord's native AutoMod rules stay available through /automod commands; this
// engine adds instant, editable filters that do not require creating rules.
const { EmbedBuilder, PermissionFlagsBits } = require('discord.js');

const DEFAULTS = {
  enabled: false,
  blockInvites: true,
  blockLinks: false,
  blockEveryone: false,
  spamEnabled: true,
  spamThreshold: 5,
  spamWindowSec: 6,
  capsEnabled: false,
  capsPercent: 70,
  badWordsEnabled: false,
  badWords: [],
  mentionSpamEnabled: true,
  mentionLimit: 6,
  action: 'delete',
  timeoutMinutes: 10,
  logChannel: '',
  exemptRoles: [],
  exemptChannels: [],
};

const INVITE_RE = /(discord\.(gg|com\/invite)|discordapp\.com\/invite)\/[a-z0-9-]+/i;
const LINK_RE = /https?:\/\/[^\s<>]+/i;
const spamBuckets = new Map();

function settingsFor(guildRecord) {
  const raw = guildRecord?.config?.automod || {};
  const merged = { ...DEFAULTS, ...raw };
  merged.badWords = Array.isArray(merged.badWords) ? merged.badWords : [];
  merged.exemptRoles = Array.isArray(merged.exemptRoles) ? merged.exemptRoles : [];
  merged.exemptChannels = Array.isArray(merged.exemptChannels) ? merged.exemptChannels : [];
  return merged;
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
function wordPattern(words) {
  const list = words.map((w) => String(w).trim().toLowerCase()).filter((w) => w.length >= 2).slice(0, 200);
  if (!list.length) return null;
  return new RegExp('(^|[^a-z0-9])(' + list.map(escapeRegex).join('|') + ')([^a-z0-9]|$)', 'i');
}
function capsRatio(content) {
  const letters = content.replace(/[^a-zA-Z]/g, '');
  if (letters.length < 8) return 0;
  return (letters.replace(/[^A-Z]/g, '').length / letters.length) * 100;
}

// Pure evaluation, exported for tests. Returns { rule, reason } or null.
function evaluate({ content, member, channelId, guildRecord, now = Date.now(), userKey }) {
  const cfg = settingsFor(guildRecord);
  if (!cfg.enabled) return null;
  if (cfg.exemptChannels.includes(channelId)) return null;
  if (member) {
    if (member.permissions?.has?.(PermissionFlagsBits.ManageGuild) || member.permissions?.has?.(PermissionFlagsBits.Administrator)) return null;
    const roles = member.roles?.cache ? [...member.roles.cache.keys()] : [];
    if (cfg.exemptRoles.some((id) => roles.includes(id))) return null;
  }
  const text = String(content || '');
  if (!text) return null;
  if (cfg.blockInvites && INVITE_RE.test(text)) return { rule: 'invites', reason: 'Discord invite links are not allowed here.' };
  if (cfg.blockLinks && LINK_RE.test(text)) return { rule: 'links', reason: 'Links are not allowed here.' };
  if (cfg.blockEveryone && /@(everyone|here)/i.test(text)) return { rule: 'mass-mentions', reason: '@everyone / @here pings are not allowed.' };
  if (cfg.badWordsEnabled) {
    const re = wordPattern(cfg.badWords);
    if (re && re.test(text)) return { rule: 'bad-words', reason: 'A blocked word was detected.' };
  }
  if (cfg.capsEnabled && capsRatio(text) >= Math.max(30, Math.min(100, cfg.capsPercent))) return { rule: 'caps', reason: 'Too many capital letters.' };
  if (cfg.mentionSpamEnabled) {
    const mentions = (text.match(/<@!?\d{15,25}>/g) || []).length + (text.match(/@(everyone|here)/g) || []).length;
    if (mentions >= Math.max(2, cfg.mentionLimit)) return { rule: 'mention-spam', reason: `Too many mentions (${mentions}).` };
  }
  if (cfg.spamEnabled) {
    const key = `${guildRecord?.id || 'g'}:${userKey || member?.id || 'u'}`;
    const windowMs = Math.max(2, cfg.spamWindowSec) * 1000;
    const list = (spamBuckets.get(key) || []).filter((t) => now - t < windowMs);
    list.push(now);
    spamBuckets.set(key, list);
    if (spamBuckets.size > 5000) for (const [k, v] of spamBuckets) if (!v.length || now - v[v.length - 1] > 60000) spamBuckets.delete(k);
    if (list.length >= Math.max(2, cfg.spamThreshold)) { spamBuckets.delete(key); return { rule: 'spam', reason: 'Slow down — you are sending messages too fast.' }; }
  }
  return null;
}

async function enforce(message, guildRecord) {
  const cfg = settingsFor(guildRecord);
  const verdict = evaluate({ content: message.content, member: message.member, channelId: message.channelId, guildRecord: { id: message.guildId, config: { automod: cfg } }, userKey: message.author?.id });
  if (!verdict) return false;
  try { if (message.deletable !== false) await message.delete().catch(() => {}); } catch { /* ignore */ }
  let actionNote = 'Message deleted';
  if (cfg.action === 'warn') {
    try { dbAddWarn(message, verdict); actionNote = 'Warned + message deleted'; } catch { /* ignore */ }
    await message.author.send({ content: `⚠️ **Automod warning in ${message.guild?.name || 'the server'}**\n${verdict.reason}` }).catch(() => {});
  } else if (cfg.action === 'timeout') {
    const minutes = Math.max(1, Math.min(40320, Number(cfg.timeoutMinutes) || 10));
    const ok = await message.member?.timeout?.(minutes * 60000, `Automod: ${verdict.rule}`).then(() => true).catch(() => false);
    actionNote = ok ? `Timed out ${minutes}m + message deleted` : 'Message deleted (timeout failed — missing permission?)';
  }
  if (cfg.logChannel) {
    try {
      const ch = await message.guild?.channels?.fetch(cfg.logChannel).catch(() => null);
      if (ch?.isTextBased?.()) {
        const e = new EmbedBuilder().setColor(0xff4d6d).setTitle('🛡️ Automod action').addFields(
          { name: 'User', value: `<@${message.author.id}>`, inline: true },
          { name: 'Channel', value: `<#${message.channelId}>`, inline: true },
          { name: 'Rule', value: verdict.rule, inline: true },
          { name: 'Action', value: actionNote, inline: true },
          { name: 'Content', value: String(message.content || '').slice(0, 900) || '—' },
        ).setTimestamp();
        await ch.send({ embeds: [e], allowedMentions: { parse: [] } });
      }
    } catch { /* log channel not reachable */ }
  }
  return true;
}
function dbAddWarn(message, verdict) {
  const db = require('./db');
  db.addWarn(message.guildId, { userId: message.author.id, modId: message.client?.user?.id || 'automod', reason: `Automod (${verdict.rule}): ${verdict.reason}` });
}

module.exports = { DEFAULTS, settingsFor, evaluate, enforce, capsRatio, wordPattern };

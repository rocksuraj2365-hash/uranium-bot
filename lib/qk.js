// Shared helpers for the quick, cleanup, incident and serverkit command groups.
const { PermissionFlagsBits: P, GatewayIntentBits } = require('discord.js');
const { UserError, sleep, trunc } = require('./util');

const DAY = 864e5;
const ID_RE = /\d{17,20}/g;

// Unique snowflakes found in free text (mentions, raw IDs, <@id>, <#id>).
const ids = (text, max = 25) => [...new Set(String(text || '').match(ID_RE) || [])].slice(0, max);

// Permission checks for both the moderator and Uranium, with a friendly error that says who is missing what.
function need(c, ch, bit, label) {
  const mine = ch.permissionsFor?.(c.me);
  if (!mine || !mine.has(bit)) throw new UserError(`I need **${label}** in <#${ch.id}>`, 'Give the Uranium role that permission, then run /info setup-check.');
  const yours = ch.permissionsFor?.(c.i.member);
  if (!yours || !yours.has(bit)) throw new UserError(`You need **${label}** in <#${ch.id}>`, 'Ask a moderator who has that permission.');
}
function needGuild(c, bit, label) {
  if (!c.me.permissions.has(bit)) throw new UserError(`I need the **${label}** permission`, 'Give the Uranium role that permission, then run /info setup-check.');
  if (!c.i.member.permissions.has(bit)) throw new UserError(`You need the **${label}** permission`, 'Ask a moderator who has that permission.');
}

const hasMembersIntent = (client) => !!client?.options?.intents?.has?.(GatewayIntentBits.GuildMembers);
function needMembers(c) {
  if (!hasMembersIntent(c.i.client)) {
    throw new UserError('This command needs the Server Members intent', 'Bot owner: turn on "Server Members Intent" in the Discord Developer Portal and set ENABLE_GUILD_MEMBERS_INTENT=true on Render.');
  }
}
// Loads the member list page by page. `complete` is false when the server is larger than the safety cap.
async function allMembers(c, cap = 5000) {
  needMembers(c);
  const list = [];
  let after;
  while (list.length < cap) {
    const page = await c.g.members.list({ limit: 1000, after, cache: true });
    if (!page.size) break;
    list.push(...page.values());
    after = page.last().id;
    if (page.size < 1000) break;
  }
  return { list, complete: list.length >= (c.g.memberCount || 0) || list.length < cap };
}
const joinedWithin = (member, minutes) => member.joinedTimestamp && member.joinedTimestamp > Date.now() - minutes * 6e4;

// Reads recent messages (newest first) and returns the ones matching `pred`.
async function scan(ch, max, pred) {
  const found = [];
  let before;
  let seen = 0;
  while (seen < max) {
    const batch = await ch.messages.fetch({ limit: Math.min(100, max - seen), before });
    if (!batch.size) break;
    seen += batch.size;
    before = batch.last().id;
    for (const message of batch.values()) if (pred(message)) found.push(message);
    if (batch.size < 100) break;
  }
  return { found, seen };
}
// Bulk delete works only for messages younger than 14 days; older ones are skipped and reported.
async function deleteMany(ch, messages) {
  const cutoff = Date.now() - 14 * DAY + 60e3;
  const fresh = messages.filter((m) => m.createdTimestamp > cutoff);
  let deleted = 0;
  for (let i = 0; i < fresh.length; i += 100) {
    const chunk = fresh.slice(i, i + 100);
    if (chunk.length === 1) { await chunk[0].delete().then(() => { deleted += 1; }).catch(() => {}); continue; }
    const removed = await ch.bulkDelete(chunk, true).catch(() => null);
    deleted += removed ? removed.size : 0;
  }
  return { deleted, skippedOld: messages.length - fresh.length };
}
const cleanSummary = (r, seen) => [['Checked', String(seen), true], ['Deleted', String(r.deleted), true], ...(r.skippedOld ? [['Too old to delete', String(r.skippedOld), true]] : [])];

// Runs `fn` for every item with a small pause so Discord rate limits are respected. Returns { ok, failed }.
async function each(items, fn, pause = 350) {
  const ok = []; const failed = [];
  for (const item of items) {
    try { await fn(item); ok.push(item); } catch (error) { failed.push({ item, error: String(error.message || error).slice(0, 80) }); }
    await sleep(pause);
  }
  return { ok, failed };
}
const failLines = (failed, label = (x) => String(x)) => failed.slice(0, 5).map((f) => `• ${label(f.item)} — ${f.error}`).join('\n');
const nameOf = (m) => m.displayName || m.user?.username || m.id;
const bar = (n, max) => '▁▂▃▄▅▆▇█'[Math.min(7, Math.floor((n / Math.max(1, max)) * 7.999))];
const lineList = (rows, empty = '_Nothing found._') => (rows.length ? rows.join('\n') : empty);
const safeName = (s, max = 100) => String(s).toLowerCase().replace(/[^a-z0-9\u00c0-\uffff _-]/g, '').trim().replace(/\s+/g, '-').slice(0, max);
const dehoist = (name) => { const s = String(name).replace(/^[^\p{L}\p{N}]+/u, '').trim(); return s.slice(0, 32) || 'Dehoisted'; };
const decancer = (name) => {
  const s = String(name).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, '').replace(/\s+/g, ' ').trim();
  return s.length >= 2 ? s.slice(0, 32) : 'Moderated Nickname';
};
const isCancer = (name) => { const t = [...String(name)]; return t.length > 0 && t.filter((ch) => ch.codePointAt(0) > 0x7e).length / t.length > 0.4; };
const isHoisted = (name) => /^[^\p{L}\p{N}]/u.test(String(name));

module.exports = { P, DAY, ids, need, needGuild, needMembers, hasMembersIntent, allMembers, joinedWithin, scan, deleteMany, cleanSummary, each, failLines, nameOf, bar, lineList, safeName, dehoist, decancer, isCancer, isHoisted, trunc };

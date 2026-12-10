// Quick Actions: one-command moderator combos that normally take several steps.
const { PermissionFlagsBits: P } = require('discord.js');
const { C, U, S, I, RS, DUR } = require('../lib/cmd');
const db = require('../lib/db');
const { UserError, res, ts, trunc, parseDuration, fmt, checkTarget } = require('../lib/util');
const qk = require('../lib/qk');

const MAXTO = 28 * 864e5;
const LADDER = [
  { label: 'Warning recorded' },
  { label: 'Timeout for 10 minutes', ms: 10 * 6e4 },
  { label: 'Timeout for 1 hour', ms: 36e5 },
  { label: 'Timeout for 1 day', ms: 864e5 },
  { label: 'Kicked from the server', kick: true },
];
const warnsOf = (gid, id) => db.g(gid).warns.filter((x) => x.userId === id);
const macros = (gid) => { const cfg = db.g(gid).config; cfg.reasons ||= {}; return cfg.reasons; };
const auditText = (c, reason) => `${reason} | by ${c.i.user.username}`.slice(0, 500);
const timeoutFor = (c, raw) => {
  const ms = parseDuration(raw);
  if (ms > MAXTO) throw new UserError('A timeout cannot be longer than 28 days', 'Try something like 10m, 2h or 7d.');
  return ms;
};
const macro = (c) => {
  const key = c.s('key').toLowerCase().trim();
  const text = macros(c.g.id)[key];
  if (!text) throw new UserError(`No saved reason called **${key}**`, 'Save one with /quick reason-add, or list them with /quick reason-list.');
  return { key, text };
};
const KEY = () => S('key', 'Saved reason name (see /quick reason-list)', true, { max: 20 });

// Shared body for warn-with / timeout-with / kick-with / ban-with.
async function withMacro(c, kind) {
  const { key, text } = macro(c);
  const m = await c.m('user');
  checkTarget(c, m, kind);
  const reason = text;
  const audit = auditText(c, reason);
  if (kind === 'warn') {
    const w = db.addWarn(c.g.id, { userId: m.id, modId: c.i.user.id, reason });
    const total = warnsOf(c.g.id, m.id).length;
    const dm = await c.notify(m.user, '⚠️ You received a warning', `In **${c.g.name}**\nReason: ${reason}\nTotal warnings: **${total}**`);
    return res('Member warned', `**${m.user.username}** now has **${total}** warning(s).`, { icon: '⚠️', color: 0xffb84d, user: m.user, case: c.case('warn', m.id, { reason }), fields: [['Saved reason', key, true], ['Warning ID', `#${w.id}`, true], ['Reason', reason], ['DM', dm, true]], undo: { label: `Warning #${w.id} removed`, fn: () => db.remove(c.g.id, 'warns', w.id) } });
  }
  if (kind === 'timeout') {
    const ms = timeoutFor(c, c.s('duration'));
    const dm = await c.notify(m.user, '🔇 You were timed out', `In **${c.g.name}** for **${fmt(ms)}**\nReason: ${reason}`);
    await m.timeout(ms, audit);
    return res('Member timed out', `**${m.user.username}** is muted until ${ts(Date.now() + ms)}.`, { user: m.user, case: c.case('timeout', m.id, { duration: ms, reason }), fields: [['Saved reason', key, true], ['Duration', fmt(ms), true], ['Reason', reason], ['DM', dm, true]], undo: { label: 'Timeout removed', fn: () => m.timeout(null, 'Undo') } });
  }
  if (kind === 'kick') {
    const dm = await c.notify(m.user, '👢 You were kicked', `From **${c.g.name}**\nReason: ${reason}`);
    await m.kick(audit);
    return res('Member kicked', `**${m.user.username}** was removed from the server.`, { user: m.user, case: c.case('kick', m.id, { reason }), fields: [['Saved reason', key, true], ['Reason', reason], ['DM', dm, true]] });
  }
  const dm = await c.notify(m.user, '🔨 You were banned', `From **${c.g.name}**\nReason: ${reason}`);
  await c.g.members.ban(m.id, { reason: audit });
  return res('Member banned', `**${m.user.username}** has been banned.`, { user: m.user, case: c.case('ban', m.id, { reason }), fields: [['Saved reason', key, true], ['Reason', reason], ['DM', dm, true]], undo: { label: `Unbanned ${m.user.username}`, fn: () => c.g.members.unban(m.id, 'Undo by ' + c.i.user.username) } });
}

async function quarantineRole(c) {
  let role = c.g.roles.cache.find((r) => r.name === 'Quarantined');
  if (role) return role;
  role = await c.g.roles.create({ name: 'Quarantined', color: 0x6b7280, permissions: [], reason: 'Uranium quarantine role' });
  const channels = [...c.g.channels.cache.values()].filter((ch) => ch.permissionOverwrites && !ch.isThread?.()).slice(0, 100);
  await qk.each(channels, (ch) => ch.permissionOverwrites.edit(role, { SendMessages: false, AddReactions: false, Speak: false, CreatePublicThreads: false, SendMessagesInThreads: false }, { reason: 'Uranium quarantine role' }), 200);
  return role;
}

module.exports = {
  name: 'quick',
  description: 'Quick moderation combos: strike, quarantine, saved reasons and undo-last',
  short: 'qk',
  aliases: {
    stk: 'quick strike', ctm: 'quick clean-timeout', ckk: 'quick clean-kick', cbn: 'quick clean-ban', wtm: 'quick warn-timeout', fgv: 'quick forgive',
    fst: 'quick fresh-start', shh: 'quick shush', ushh: 'quick unshush', mnk: 'quick mod-nick', qtn: 'quick quarantine', rls: 'quick release',
    mtm: 'quick mass-timeout', mutm: 'quick mass-untimeout', lj: 'quick last-joined', umsg: 'quick user-msgs', radd: 'quick reason-add',
    rlist: 'quick reason-list', rdel: 'quick reason-remove', ww: 'quick warn-with', tw: 'quick timeout-with', kw: 'quick kick-with',
    bw: 'quick ban-with', mbd: 'quick mod-board', ul: 'quick undo-last',
  },
  commands: [
    C('strike', 'Smart escalation: warn, then timeout, then kick based on past warnings', [U(), RS()], P.ModerateMembers, async (c) => {
      const m = await c.m('user'); checkTarget(c, m, 'strike');
      const w = db.addWarn(c.g.id, { userId: m.id, modId: c.i.user.id, reason: c.reason() });
      const total = warnsOf(c.g.id, m.id).length;
      const step = LADDER[Math.min(total, LADDER.length) - 1];
      let outcome = step.label;
      const dm = await c.notify(m.user, '⚠️ You received a strike', `In **${c.g.name}**\nReason: ${c.reason()}\nStrike: **${total}** • Action: ${step.label}`);
      if (step.ms) await m.timeout(step.ms, c.audit());
      if (step.kick) {
        if (c.i.member.permissions.has(P.KickMembers)) await m.kick(c.audit());
        else outcome = 'Warning recorded (kicking needs the Kick Members permission)';
      }
      const type = step.kick && outcome === step.label ? 'kick' : step.ms ? 'timeout' : 'warn';
      return res('Strike applied', `**${m.user.username}** is on strike **#${total}**.`, { icon: '⚡', color: 0xffb84d, user: m.user, case: c.case(type, m.id, step.ms ? { duration: step.ms } : {}), fields: [['Action', outcome, true], ['Strike', `#${total}`, true], ['Reason', c.reason()], ['DM', dm, true]], undo: step.kick ? undefined : { label: 'Strike undone', fn: async () => { db.remove(c.g.id, 'warns', w.id); if (step.ms) await m.timeout(null, 'Undo'); } } });
    }),
    C('clean-timeout', 'Timeout a member and delete their recent messages in this channel', [U(), DUR(), RS()], P.ModerateMembers, async (c) => {
      const m = await c.m('user'); checkTarget(c, m, 'timeout'); const ms = timeoutFor(c, c.s('duration'));
      qk.need(c, c.ch, P.ManageMessages, 'Manage Messages');
      const { found, seen } = await qk.scan(c.ch, 200, (x) => x.author.id === m.id);
      const r = await qk.deleteMany(c.ch, found);
      await m.timeout(ms, c.audit());
      return res('Cleaned and timed out', `**${m.user.username}** is muted until ${ts(Date.now() + ms)} and **${r.deleted}** message(s) were removed.`, { icon: '🧹', user: m.user, case: c.case('timeout', m.id, { duration: ms }), fields: [['Duration', fmt(ms), true], ...qk.cleanSummary(r, seen), ['Reason', c.reason()]], undo: { label: 'Timeout removed', fn: () => m.timeout(null, 'Undo') } });
    }),
    C('clean-kick', 'Kick a member and delete their recent messages in this channel', [U(), RS()], P.KickMembers, async (c) => {
      const m = await c.m('user'); checkTarget(c, m, 'kick');
      qk.need(c, c.ch, P.ManageMessages, 'Manage Messages');
      const { found, seen } = await qk.scan(c.ch, 200, (x) => x.author.id === m.id);
      const r = await qk.deleteMany(c.ch, found);
      await m.kick(c.audit());
      return res('Cleaned and kicked', `**${m.user.username}** was removed and **${r.deleted}** message(s) were deleted.`, { icon: '🧹', user: m.user, case: c.case('kick', m.id), fields: [...qk.cleanSummary(r, seen), ['Reason', c.reason()]] });
    }, { danger: 'This will **kick** the member and delete their recent messages.' }),
    C('clean-ban', 'Ban a user and delete their messages from the last day', [U(true, 'user', 'User to ban'), RS()], P.BanMembers, async (c) => {
      const u = c.u('user'); const m = await c.g.members.fetch(u.id).catch(() => null); if (m) checkTarget(c, m, 'ban');
      await c.g.members.ban(u.id, { deleteMessageSeconds: 86400, reason: c.audit() });
      return res('Banned and cleaned', `**${u.username}** was banned and their last 24 hours of messages were deleted.`, { icon: '🔨', user: u, case: c.case('ban', u.id), fields: [['Reason', c.reason()]], undo: { label: `Unbanned ${u.username}`, fn: () => c.g.members.unban(u.id, 'Undo by ' + c.i.user.username) } });
    }, { danger: 'This will **ban** the user and delete a day of their messages.' }),
    C('warn-timeout', 'Warn a member and timeout them in one step', [U(), DUR(), RS()], P.ModerateMembers, async (c) => {
      const m = await c.m('user'); checkTarget(c, m, 'warn'); const ms = timeoutFor(c, c.s('duration'));
      const w = db.addWarn(c.g.id, { userId: m.id, modId: c.i.user.id, reason: c.reason() });
      const total = warnsOf(c.g.id, m.id).length;
      const dm = await c.notify(m.user, '🔇 Warned and timed out', `In **${c.g.name}** for **${fmt(ms)}**\nReason: ${c.reason()}\nTotal warnings: **${total}**`);
      await m.timeout(ms, c.audit());
      return res('Warned and timed out', `**${m.user.username}** has **${total}** warning(s) and is muted until ${ts(Date.now() + ms)}.`, { icon: '🔇', color: 0xffb84d, user: m.user, case: c.case('timeout', m.id, { duration: ms }), fields: [['Warning ID', `#${w.id}`, true], ['Duration', fmt(ms), true], ['Reason', c.reason()], ['DM', dm, true]], undo: { label: 'Warning and timeout removed', fn: async () => { db.remove(c.g.id, 'warns', w.id); await m.timeout(null, 'Undo'); } } });
    }),
    C('forgive', 'Remove the latest warning and any timeout from a member', [U(), RS()], P.ModerateMembers, async (c) => {
      const m = await c.m('user'); if (!m) throw new UserError('That user is not in this server');
      const last = warnsOf(c.g.id, m.id).slice(-1)[0]; const timedOut = m.isCommunicationDisabled();
      if (!last && !timedOut) throw new UserError(`**${m.user.username}** has nothing to forgive`, 'No warnings and no active timeout.');
      if (last) db.remove(c.g.id, 'warns', last.id);
      if (timedOut) await m.timeout(null, c.audit());
      return res('Forgiven', `**${m.user.username}** got a clean break.`, { icon: '🕊️', user: m.user, fields: [['Warning removed', last ? `#${last.id}` : 'None', true], ['Timeout removed', timedOut ? 'Yes' : 'No', true]] });
    }),
    C('fresh-start', 'Clear all warnings, remove timeout and reset the nickname of a member', [U(), RS()], P.ModerateMembers, async (c) => {
      const m = await c.m('user'); checkTarget(c, m, 'reset');
      const n = db.removeWhere(c.g.id, 'warns', (x) => x.userId === m.id);
      const timedOut = m.isCommunicationDisabled(); if (timedOut) await m.timeout(null, c.audit());
      let nick = 'Unchanged';
      if (m.nickname && c.me.permissions.has(P.ManageNicknames)) { await m.setNickname(null, c.audit()); nick = 'Reset'; }
      return res('Fresh start', `**${m.user.username}** starts over.`, { icon: '✨', user: m.user, fields: [['Warnings cleared', String(n), true], ['Timeout', timedOut ? 'Removed' : 'None', true], ['Nickname', nick, true]] });
    }, { danger: 'This will clear **all warnings** of the member.' }),
    C('shush', 'Stop one member from writing in this channel only', [U(), RS()], P.ManageMessages, async (c) => {
      const m = await c.m('user'); checkTarget(c, m, 'shush');
      qk.need(c, c.ch, P.ManageRoles, 'Manage Permissions');
      await c.ch.permissionOverwrites.edit(m.id, { SendMessages: false, AddReactions: false, SendMessagesInThreads: false, CreatePublicThreads: false }, { reason: c.audit() });
      return res('Member shushed', `**${m.user.username}** cannot write in <#${c.ch.id}> until you run /quick unshush.`, { icon: '🤫', user: m.user, fields: [['Channel', `<#${c.ch.id}>`, true], ['Reason', c.reason()]], undo: { label: 'Shush removed', fn: () => c.ch.permissionOverwrites.edit(m.id, { SendMessages: null, AddReactions: null, SendMessagesInThreads: null, CreatePublicThreads: null }) } });
    }),
    C('unshush', 'Let a shushed member write in this channel again', [U(), RS()], P.ManageMessages, async (c) => {
      const m = await c.m('user'); if (!m) throw new UserError('That user is not in this server');
      qk.need(c, c.ch, P.ManageRoles, 'Manage Permissions');
      await c.ch.permissionOverwrites.edit(m.id, { SendMessages: null, AddReactions: null, SendMessagesInThreads: null, CreatePublicThreads: null }, { reason: c.audit() });
      return res('Shush removed', `**${m.user.username}** can write in <#${c.ch.id}> again.`, { icon: '🔊', user: m.user });
    }),
    C('mod-nick', 'Give a member a neutral moderated nickname', [U(), RS()], P.ManageNicknames, async (c) => {
      const m = await c.m('user'); checkTarget(c, m, 'rename'); const old = m.nickname; const next = `Moderated ${m.id.slice(-4)}`;
      await m.setNickname(next, c.audit());
      return res('Nickname moderated', `**${m.user.username}** is now **${next}**.`, { icon: '🏷️', user: m.user, undo: { label: 'Nickname restored', fn: () => m.setNickname(old) } });
    }),
    C('quarantine', 'Strip a member of roles and give them the Quarantined role', [U(), RS()], P.ManageRoles, async (c) => {
      const m = await c.m('user'); checkTarget(c, m, 'quarantine'); qk.needGuild(c, P.ManageRoles, 'Manage Roles');
      const role = await quarantineRole(c);
      if (m.roles.cache.has(role.id)) throw new UserError(`**${m.user.username}** is already quarantined`, 'Use /quick release to restore their roles.');
      const keep = []; const removed = [];
      for (const r of m.roles.cache.values()) {
        if (r.id === c.g.id) continue;
        if (r.managed || r.position >= c.me.roles.highest.position) keep.push(r.id); else removed.push(r.id);
      }
      await m.roles.set([...keep, role.id], c.audit());
      const cfg = db.g(c.g.id).config; cfg.quarantine ||= {}; cfg.quarantine[m.id] = removed; db.save();
      return res('Member quarantined', `**${m.user.username}** lost **${removed.length}** role(s) and received <@&${role.id}>.`, { icon: '🚧', color: 0xff4d6d, user: m.user, fields: [['Roles saved', String(removed.length), true], ['Reason', c.reason()]] });
    }, { danger: 'This will **remove the roles** of the member until you release them.' }),
    C('release', 'Release a quarantined member and restore their saved roles', [U(), RS()], P.ManageRoles, async (c) => {
      const m = await c.m('user'); if (!m) throw new UserError('That user is not in this server');
      qk.needGuild(c, P.ManageRoles, 'Manage Roles');
      const cfg = db.g(c.g.id).config; const saved = (cfg.quarantine || {})[m.id];
      const qRole = c.g.roles.cache.find((r) => r.name === 'Quarantined');
      if (!saved && !(qRole && m.roles.cache.has(qRole.id))) throw new UserError(`**${m.user.username}** is not quarantined`, 'Nothing to restore.');
      const restore = (saved || []).filter((id) => { const r = c.g.roles.cache.get(id); return r && !r.managed && r.position < c.me.roles.highest.position; });
      const current = [...m.roles.cache.keys()].filter((id) => id !== c.g.id && id !== qRole?.id);
      await m.roles.set([...new Set([...current, ...restore])], c.audit());
      if (cfg.quarantine) { delete cfg.quarantine[m.id]; db.save(); }
      return res('Member released', `**${m.user.username}** got **${restore.length}** role(s) back.`, { icon: '🔓', color: 0x39d98a, user: m.user, fields: [['Roles restored', String(restore.length), true]] });
    }),
    C('mass-timeout', 'Timeout up to 25 members at once (mentions or IDs)', [S('users', 'Mention members or paste their IDs', true, { max: 600 }), DUR(), RS()], P.ModerateMembers, async (c) => {
      const targets = qk.ids(c.s('users')); if (!targets.length) throw new UserError('No members found', 'Mention members or paste their user IDs.');
      const ms = timeoutFor(c, c.s('duration'));
      const out = await qk.each(targets, async (id) => {
        const m = await c.g.members.fetch(id).catch(() => null); checkTarget(c, m, 'timeout');
        await m.timeout(ms, c.audit()); c.case('timeout', id, { duration: ms });
      });
      return res('Mass timeout done', `Timed out **${out.ok.length}** of **${targets.length}** member(s) for **${fmt(ms)}**.`, { icon: '🔇', fields: [['Reason', c.reason()], ...(out.failed.length ? [['Skipped', qk.failLines(out.failed, (id) => `<@${id}>`)]] : [])] });
    }, { danger: 'This will **timeout several members** at once.' }),
    C('mass-untimeout', 'Remove timeouts from up to 25 members at once', [S('users', 'Mention members or paste their IDs', true, { max: 600 }), RS()], P.ModerateMembers, async (c) => {
      const targets = qk.ids(c.s('users')); if (!targets.length) throw new UserError('No members found', 'Mention members or paste their user IDs.');
      const out = await qk.each(targets, async (id) => {
        const m = await c.g.members.fetch(id).catch(() => null); if (!m) throw new Error('not in server');
        if (!m.isCommunicationDisabled()) throw new Error('not timed out');
        await m.timeout(null, c.audit()); c.case('untimeout', id);
      });
      return res('Mass untimeout done', `Released **${out.ok.length}** of **${targets.length}** member(s).`, { icon: '🔊', fields: out.failed.length ? [['Skipped', qk.failLines(out.failed, (id) => `<@${id}>`)]] : [] });
    }),
    C('last-joined', 'Show the newest members with their account age', [I('count', 'How many members to show (1-25)', false, 1, 25)], P.ModerateMembers, async (c) => {
      const { list } = await qk.allMembers(c);
      const rows = list.filter((m) => m.joinedTimestamp).sort((a, b) => b.joinedTimestamp - a.joinedTimestamp).slice(0, c.n('count') || 10)
        .map((m) => `<@${m.id}> • joined ${ts(m.joinedTimestamp)} • account ${ts(m.user.createdTimestamp)}`);
      return res('Newest members', qk.lineList(rows), { icon: '🆕', color: 0x5b8cff });
    }, { ephemeral: true }),
    C('user-msgs', 'Review the latest messages of a user in this channel', [U(true, 'user', 'User to review'), I('count', 'How many messages to show (1-15)', false, 1, 15)], P.ManageMessages, async (c) => {
      const u = c.u('user'); qk.need(c, c.ch, P.ReadMessageHistory, 'Read Message History');
      const { found } = await qk.scan(c.ch, 300, (x) => x.author.id === u.id);
      const rows = found.slice(0, c.n('count') || 8).map((x) => `${ts(x.createdTimestamp)} • ${trunc(x.content || '_attachment or embed_', 110).replace(/\n/g, ' ')}`);
      return res(`Recent messages of ${u.username}`, qk.lineList(rows, '_No recent messages from this user in this channel._'), { icon: '🔎', user: u, color: 0x5b8cff });
    }, { ephemeral: true }),
    C('reason-add', 'Save a reusable moderation reason', [S('key', 'Short name, e.g. spam or ads', true, { max: 20 }), S('text', 'The full reason text', true, { max: 200 })], P.ModerateMembers, async (c) => {
      const key = c.s('key').toLowerCase().trim().replace(/[^a-z0-9_-]/g, ''); if (!key) throw new UserError('Use letters, numbers, - or _ in the name');
      const all = macros(c.g.id); if (!all[key] && Object.keys(all).length >= 25) throw new UserError('You can save up to 25 reasons', 'Remove one with /quick reason-remove.');
      all[key] = c.s('text').trim(); db.save();
      return res('Reason saved', `**${key}** → ${all[key]}`, { icon: '💾', fields: [['Use it with', '`/quick warn-with`, `/quick timeout-with`, `/quick kick-with`, `/quick ban-with`']] });
    }),
    C('reason-list', 'List your saved moderation reasons', [], P.ModerateMembers, async (c) => {
      const rows = Object.entries(macros(c.g.id)).map(([k, v]) => `**${k}** — ${trunc(v, 120)}`);
      return res('Saved reasons', qk.lineList(rows, '_No saved reasons yet. Add one with /quick reason-add._'), { icon: '📚', color: 0x5b8cff });
    }, { ephemeral: true }),
    C('reason-remove', 'Delete a saved moderation reason', [KEY()], P.ModerateMembers, async (c) => {
      const key = c.s('key').toLowerCase().trim(); const all = macros(c.g.id);
      if (!all[key]) throw new UserError(`No saved reason called **${key}**`);
      delete all[key]; db.save();
      return res('Reason removed', `Deleted **${key}**.`, { icon: '🗑️' });
    }),
    C('warn-with', 'Warn a member using a saved reason', [U(), KEY()], P.ModerateMembers, (c) => withMacro(c, 'warn')),
    C('timeout-with', 'Timeout a member using a saved reason', [U(), KEY(), DUR()], P.ModerateMembers, (c) => withMacro(c, 'timeout')),
    C('kick-with', 'Kick a member using a saved reason', [U(), KEY()], P.KickMembers, (c) => withMacro(c, 'kick'), { danger: 'This will **kick** the member.' }),
    C('ban-with', 'Ban a member using a saved reason', [U(), KEY()], P.BanMembers, (c) => withMacro(c, 'ban'), { danger: 'This will **ban** the member.' }),
    C('mod-board', 'See which moderators were most active in the last 7 days', [], P.ModerateMembers, async (c) => {
      const since = Date.now() - 7 * 864e5; const cases = db.g(c.g.id).cases.filter((x) => x.at >= since);
      const by = new Map(); const types = new Map();
      for (const x of cases) { by.set(x.modId, (by.get(x.modId) || 0) + 1); types.set(x.type, (types.get(x.type) || 0) + 1); }
      const rows = [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([id, n], i) => `**${i + 1}.** <@${id}> — ${n} action(s)`);
      const mix = [...types.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([t, n]) => `${t}: ${n}`).join(' • ');
      return res('Moderator activity (7 days)', qk.lineList(rows, '_No moderation actions in the last 7 days._'), { icon: '🏅', color: 0xffd166, fields: mix ? [['Action mix', mix]] : [] });
    }, { ephemeral: true }),
    C('undo-last', 'Undo your most recent ban, timeout or warning (within 24 hours)', [], P.ModerateMembers, async (c) => {
      const mine = db.g(c.g.id).cases.filter((x) => x.modId === c.i.user.id && ['ban', 'tempban', 'timeout', 'warn'].includes(x.type)).slice(-1)[0];
      if (!mine) throw new UserError('Nothing to undo', 'Only your own ban, timeout or warning cases can be undone.');
      if (Date.now() - mine.at > 864e5) throw new UserError('Your last action is older than 24 hours', 'Use the matching unban, untimeout or unwarn command instead.');
      if (mine.type === 'ban' || mine.type === 'tempban') {
        if (!c.i.member.permissions.has(P.BanMembers)) throw new UserError('You need the **Ban Members** permission to undo a ban');
        await c.g.members.unban(mine.userId, 'Undo last action by ' + c.i.user.username).catch(() => { throw new UserError('That user is no longer banned'); });
      } else if (mine.type === 'timeout') {
        const m = await c.g.members.fetch(mine.userId).catch(() => null);
        if (!m || !m.isCommunicationDisabled()) throw new UserError('That timeout is already over');
        await m.timeout(null, 'Undo last action by ' + c.i.user.username);
      } else {
        const w = warnsOf(c.g.id, mine.userId).filter((x) => x.modId === c.i.user.id).slice(-1)[0];
        if (!w) throw new UserError('That warning was already removed');
        db.remove(c.g.id, 'warns', w.id);
      }
      return res('Last action undone', `Your **${mine.type}** on <@${mine.userId}> from ${ts(mine.at)} was reversed.`, { icon: '↩️', color: 0x39d98a });
    }),
  ],
};

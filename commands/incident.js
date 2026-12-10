// Incident response: raid and emergency tools for moderators.
const { PermissionFlagsBits: P, ChannelType: CT, GuildVerificationLevel } = require('discord.js');
const { C, U, I, S, R, CH, RS, DUR } = require('../lib/cmd');
const db = require('../lib/db');
const { UserError, res, ts, trunc, parseDuration, fmt, checkTarget, checkRole } = require('../lib/util');
const qk = require('../lib/qk');

const MAXTO = 28 * 864e5;
const MIN = () => I('minutes', 'Members who joined in the last N minutes (1-1440)', false, 1, 1440);
const minutes = (c) => c.n('minutes') || 10;
const cfgOf = (c) => db.g(c.g.id).config;
const textChannels = (c) => [...c.g.channels.cache.values()].filter((ch) => ch.type === CT.GuildText || ch.type === CT.GuildAnnouncement);

async function recentJoiners(c, min) {
  const { list } = await qk.allMembers(c);
  return list.filter((m) => !m.user.bot && qk.joinedWithin(m, min)).sort((a, b) => b.joinedTimestamp - a.joinedTimestamp);
}
const memberRow = (m) => `<@${m.id}> • joined ${ts(m.joinedTimestamp)} • account ${ts(m.user.createdTimestamp)}`;
const flagged = (m, days = 7) => (m.user.createdTimestamp > Date.now() - days * 864e5 ? ' ⚠️' : '') + (m.user.avatar ? '' : ' 🕳️');

// Discord only accepts both timestamps together, so the other one is always sent along.
async function setIncident(c, patch) {
  const cfg = cfgOf(c); cfg.incident = { ...(cfg.incident || {}), ...patch }; db.save();
  const iso = (v) => (v ? new Date(v).toISOString() : null);
  const body = { invites_disabled_until: iso(cfg.incident.invites), dms_disabled_until: iso(cfg.incident.dms) };
  if (typeof c.g.setIncidentActions === 'function') {
    return c.g.setIncidentActions({ invitesDisabledUntil: cfg.incident.invites ? new Date(cfg.incident.invites) : null, dmsDisabledUntil: cfg.incident.dms ? new Date(cfg.incident.dms) : null });
  }
  return c.i.client.rest.put(`/guilds/${c.g.id}/incident-actions`, { body });
}
const HOURS = () => I('hours', 'Pause for this many hours (1-24, default 1)', false, 1, 24);

async function massAct(c, title, icon, targets, act, doneVerb) {
  if (!targets.length) throw new UserError('Nobody matched', 'No recent joiners match those filters.');
  const picked = targets.slice(0, 50);
  const out = await qk.each(picked, async (m) => { checkTarget(c, m, 'moderate'); await act(m); }, 450);
  return res(title, `${doneVerb} **${out.ok.length}** of **${picked.length}** member(s)${targets.length > 50 ? ` (${targets.length - 50} more matched, run it again)` : ''}.`, { icon, color: 0xff4d6d, fields: out.failed.length ? [['Skipped', qk.failLines(out.failed, qk.nameOf)]] : [] });
}
const categoryOption = (d = 'Category to use') => CH('category', d, true, [CT.GuildCategory]);
const childrenOf = (cat) => [...cat.children.cache.values()];

module.exports = {
  name: 'incident',
  description: 'Raid and emergency response toolkit for moderators',
  short: 'inc',
  aliases: {
    pon: 'incident panic-on', poff: 'incident panic-off', ipause: 'incident invites-pause', iresume: 'incident invites-resume', dpause: 'incident dms-pause',
    dresume: 'incident dms-resume', rc: 'incident raid-check', rto: 'incident raid-timeout', rk: 'incident raid-kick', rbn: 'incident raid-ban',
    rrole: 'incident raid-role', nacc: 'incident new-accounts', noav: 'incident no-avatar', sla: 'incident slow-all', slao: 'incident slow-all-off',
    lcat: 'incident lock-category', ulcat: 'incident unlock-category', nop: 'incident no-pings', pr: 'incident pings-restore', inote: 'incident incident-note',
    ilist: 'incident incident-list', aw: 'incident audit-who', rsk: 'incident risk', ky: 'incident kick-young', jw: 'incident join-wave',
  },
  commands: [
    C('panic-on', 'Emergency mode: strict verification, slowmode everywhere and paused invites', [HOURS()], P.ManageGuild, async (c) => {
      qk.needGuild(c, P.ManageChannels, 'Manage Channels');
      const cfg = cfgOf(c); if (cfg.panic) throw new UserError('Panic mode is already on', 'Use /incident panic-off to end it.');
      const snap = { at: Date.now(), by: c.i.user.id, verification: c.g.verificationLevel, slow: {} };
      const hours = c.n('hours') || 1;
      await c.g.setVerificationLevel(GuildVerificationLevel.VeryHigh, c.audit());
      const chans = textChannels(c).filter((ch) => !ch.rateLimitPerUser).slice(0, 100);
      const out = await qk.each(chans, async (ch) => { await ch.setRateLimitPerUser(15, c.audit()); snap.slow[ch.id] = 0; }, 250);
      cfg.panic = snap; db.save();
      let invites = 'Paused';
      try { await setIncident(c, { invites: Date.now() + hours * 36e5 }); } catch { invites = 'Could not pause (needs Manage Server)'; }
      return res('Panic mode ON', 'The server is in lockdown-lite. New joiners face the strictest verification and chat is slowed.', { icon: '🚨', color: 0xff4d6d, fields: [['Verification', 'Highest', true], ['Slowmode 15s', `${out.ok.length} channel(s)`, true], ['Invites', `${invites} for ${hours}h`, true], ['End it with', '`/incident panic-off`']] });
    }, { danger: 'This will **raise verification, slow every channel and pause invites**.' }),
    C('panic-off', 'End emergency mode and restore verification and slowmode', [], P.ManageGuild, async (c) => {
      const cfg = cfgOf(c); const snap = cfg.panic; if (!snap) throw new UserError('Panic mode is not on');
      await c.g.setVerificationLevel(snap.verification, c.audit());
      const chans = Object.keys(snap.slow).map((id) => c.g.channels.cache.get(id)).filter(Boolean);
      const out = await qk.each(chans, (ch) => ch.setRateLimitPerUser(snap.slow[ch.id] || 0, c.audit()), 250);
      delete cfg.panic; db.save();
      try { await setIncident(c, { invites: null }); } catch { /* invites were not paused */ }
      return res('Panic mode OFF', 'Verification, slowmode and invites are back to normal.', { icon: '✅', color: 0x39d98a, fields: [['Channels restored', String(out.ok.length), true]] });
    }),
    C('invites-pause', 'Pause all invites so nobody new can join for a while', [HOURS()], P.ManageGuild, async (c) => {
      qk.needGuild(c, P.ManageGuild, 'Manage Server'); const hours = c.n('hours') || 1;
      await setIncident(c, { invites: Date.now() + hours * 36e5 });
      return res('Invites paused', `Nobody can join through invites until ${ts(Date.now() + hours * 36e5)}.`, { icon: '⏸️', color: 0xffb84d });
    }),
    C('invites-resume', 'Turn invites back on', [], P.ManageGuild, async (c) => {
      qk.needGuild(c, P.ManageGuild, 'Manage Server'); await setIncident(c, { invites: null });
      return res('Invites resumed', 'People can join through invites again.', { icon: '▶️', color: 0x39d98a });
    }),
    C('dms-pause', 'Pause direct messages between members for a while', [HOURS()], P.ManageGuild, async (c) => {
      qk.needGuild(c, P.ManageGuild, 'Manage Server'); const hours = c.n('hours') || 1;
      await setIncident(c, { dms: Date.now() + hours * 36e5 });
      return res('Member DMs paused', `Members cannot DM each other through this server until ${ts(Date.now() + hours * 36e5)}.`, { icon: '⏸️', color: 0xffb84d });
    }),
    C('dms-resume', 'Allow member direct messages again', [], P.ManageGuild, async (c) => {
      qk.needGuild(c, P.ManageGuild, 'Manage Server'); await setIncident(c, { dms: null });
      return res('Member DMs resumed', 'Members can DM each other again.', { icon: '▶️', color: 0x39d98a });
    }),
    C('raid-check', 'List members who joined in the last few minutes (spot a raid)', [MIN()], P.ModerateMembers, async (c) => {
      const joiners = await recentJoiners(c, minutes(c)); const young = joiners.filter((m) => m.user.createdTimestamp > Date.now() - 7 * 864e5).length;
      return res('Raid check', qk.lineList(joiners.slice(0, 15).map((m) => memberRow(m) + flagged(m)), `_Nobody joined in the last ${minutes(c)} minute(s)._`), { icon: '🛰️', color: joiners.length > 10 ? 0xff4d6d : 0x5b8cff, fields: [['Joined', String(joiners.length), true], ['Account under 7 days', String(young), true], ['Legend', '⚠️ new account • 🕳️ no avatar']] });
    }, { ephemeral: true }),
    C('raid-timeout', 'Timeout everyone who joined in the last few minutes (max 50)', [MIN(), DUR(false), RS()], P.ModerateMembers, async (c) => {
      const ms = parseDuration(c.s('duration') || '1h'); if (ms > MAXTO) throw new UserError('A timeout cannot be longer than 28 days');
      const targets = await recentJoiners(c, minutes(c));
      return massAct(c, 'Raid timeout done', '🔇', targets, async (m) => { await m.timeout(ms, c.audit()); c.case('timeout', m.id, { duration: ms }); }, 'Timed out');
    }, { danger: 'This will **timeout all recent joiners**.' }),
    C('raid-kick', 'Kick everyone who joined in the last few minutes (max 50)', [MIN(), RS()], P.KickMembers, async (c) => {
      const targets = await recentJoiners(c, minutes(c));
      return massAct(c, 'Raid kick done', '👢', targets, async (m) => { await m.kick(c.audit()); c.case('kick', m.id); }, 'Kicked');
    }, { danger: 'This will **kick all recent joiners**.' }),
    C('raid-ban', 'Ban everyone who joined in the last few minutes (max 50)', [MIN(), RS()], P.BanMembers, async (c) => {
      const targets = await recentJoiners(c, minutes(c));
      return massAct(c, 'Raid ban done', '🔨', targets, async (m) => { await c.g.members.ban(m.id, { deleteMessageSeconds: 3600, reason: c.audit() }); c.case('ban', m.id); }, 'Banned');
    }, { danger: 'This will **ban all recent joiners**.' }),
    C('raid-role', 'Give a role (like Quarantined) to everyone who joined recently', [MIN(), R('role', 'Role to give')], P.ManageRoles, async (c) => {
      const role = c.r('role'); checkRole(c, role);
      const targets = await recentJoiners(c, minutes(c));
      return massAct(c, 'Role given to recent joiners', '🎭', targets, (m) => m.roles.add(role, c.audit()), 'Updated');
    }, { danger: 'This will **give a role to all recent joiners**.' }),
    C('new-accounts', 'List members whose Discord account is brand new', [I('days', 'Account younger than this many days (1-60, default 7)', false, 1, 60)], P.ModerateMembers, async (c) => {
      const days = c.n('days') || 7; const { list } = await qk.allMembers(c);
      const young = list.filter((m) => !m.user.bot && m.user.createdTimestamp > Date.now() - days * 864e5).sort((a, b) => b.user.createdTimestamp - a.user.createdTimestamp);
      return res('New accounts', qk.lineList(young.slice(0, 20).map((m) => `<@${m.id}> • account ${ts(m.user.createdTimestamp)} • joined ${m.joinedTimestamp ? ts(m.joinedTimestamp) : 'unknown'}`), `_No account under ${days} day(s) old._`), { icon: '🆕', color: 0xffb84d, fields: [['Matches', String(young.length), true]] });
    }, { ephemeral: true }),
    C('no-avatar', 'List recent joiners who still have a default avatar', [I('days', 'Joined within this many days (1-30, default 7)', false, 1, 30)], P.ModerateMembers, async (c) => {
      const days = c.n('days') || 7; const { list } = await qk.allMembers(c);
      const rows = list.filter((m) => !m.user.bot && !m.user.avatar && m.joinedTimestamp > Date.now() - days * 864e5).sort((a, b) => b.joinedTimestamp - a.joinedTimestamp);
      return res('Default avatars', qk.lineList(rows.slice(0, 20).map(memberRow), '_Nobody matched._'), { icon: '🕳️', color: 0xffb84d, fields: [['Matches', String(rows.length), true]] });
    }, { ephemeral: true }),
    C('slow-all', 'Set slowmode on every text channel at once', [I('seconds', 'Slowmode seconds (1-21600)', true, 1, 21600)], P.ManageChannels, async (c) => {
      qk.needGuild(c, P.ManageChannels, 'Manage Channels'); const chans = textChannels(c).slice(0, 100);
      const out = await qk.each(chans, (ch) => ch.setRateLimitPerUser(c.n('seconds'), c.audit()), 250);
      return res('Slowmode set', `**${out.ok.length}** channel(s) now have **${fmt(c.n('seconds') * 1000)}** slowmode.`, { icon: '🐌', color: 0xffb84d, fields: out.failed.length ? [['Skipped', qk.failLines(out.failed, (ch) => ch.name)]] : [] });
    }, { danger: 'This will change slowmode in **every text channel**.' }),
    C('slow-all-off', 'Remove slowmode from every text channel', [], P.ManageChannels, async (c) => {
      qk.needGuild(c, P.ManageChannels, 'Manage Channels'); const chans = textChannels(c).filter((ch) => ch.rateLimitPerUser > 0).slice(0, 100);
      if (!chans.length) throw new UserError('No channel has slowmode right now');
      const out = await qk.each(chans, (ch) => ch.setRateLimitPerUser(0, c.audit()), 250);
      return res('Slowmode removed', `Cleared slowmode in **${out.ok.length}** channel(s).`, { icon: '🐇', color: 0x39d98a });
    }),
    C('lock-category', 'Lock every channel inside a category', [categoryOption('Category to lock')], P.ManageChannels, async (c) => {
      const cat = c.c('category'); qk.needGuild(c, P.ManageChannels, 'Manage Channels'); const kids = childrenOf(cat).slice(0, 50);
      const out = await qk.each(kids, (ch) => (ch.isVoiceBased() ? ch.permissionOverwrites.edit(c.g.roles.everyone, { Connect: false }, { reason: c.audit() }) : ch.permissionOverwrites.edit(c.g.roles.everyone, { SendMessages: false, AddReactions: false, SendMessagesInThreads: false }, { reason: c.audit() })), 300);
      return res('Category locked', `Locked **${out.ok.length}** channel(s) in **${cat.name}**.`, { icon: '🔒', color: 0xff4d6d, fields: [['Undo', '`/incident unlock-category`']] });
    }, { danger: 'This will **lock all channels** in that category.' }),
    C('unlock-category', 'Unlock every channel inside a category', [categoryOption('Category to unlock')], P.ManageChannels, async (c) => {
      const cat = c.c('category'); qk.needGuild(c, P.ManageChannels, 'Manage Channels'); const kids = childrenOf(cat).slice(0, 50);
      const out = await qk.each(kids, (ch) => (ch.isVoiceBased() ? ch.permissionOverwrites.edit(c.g.roles.everyone, { Connect: null }, { reason: c.audit() }) : ch.permissionOverwrites.edit(c.g.roles.everyone, { SendMessages: null, AddReactions: null, SendMessagesInThreads: null }, { reason: c.audit() })), 300);
      return res('Category unlocked', `Unlocked **${out.ok.length}** channel(s) in **${cat.name}**.`, { icon: '🔓', color: 0x39d98a });
    }),
    C('no-pings', 'Stop @everyone and @here pings server-wide', [], P.ManageRoles, async (c) => {
      qk.needGuild(c, P.ManageRoles, 'Manage Roles'); const everyone = c.g.roles.everyone;
      if (!everyone.permissions.has(P.MentionEveryone)) throw new UserError('@everyone pings are already blocked');
      await everyone.setPermissions(everyone.permissions.remove(P.MentionEveryone), c.audit());
      cfgOf(c).noPings = true; db.save();
      return res('Mass pings blocked', 'Regular members can no longer ping @everyone or @here.', { icon: '🔕', color: 0xffb84d, fields: [['Undo', '`/incident pings-restore`']] });
    }, { danger: 'This will remove the **Mention Everyone** permission from @everyone.' }),
    C('pings-restore', 'Allow @everyone pings for the @everyone role again', [], P.ManageRoles, async (c) => {
      qk.needGuild(c, P.ManageRoles, 'Manage Roles'); const everyone = c.g.roles.everyone;
      if (everyone.permissions.has(P.MentionEveryone)) throw new UserError('@everyone pings are already allowed');
      await everyone.setPermissions(everyone.permissions.add(P.MentionEveryone), c.audit()); cfgOf(c).noPings = false; db.save();
      return res('Mass pings restored', 'The @everyone role can ping @everyone and @here again.', { icon: '🔔', color: 0x39d98a });
    }),
    C('incident-note', 'Write a timestamped incident note for your mod team', [S('text', 'What happened and what you did', true, { max: 500 })], P.ModerateMembers, async (c) => {
      const cfg = cfgOf(c); cfg.incidents ||= []; const note = { id: (cfg.incidents.slice(-1)[0]?.id || 0) + 1, at: Date.now(), by: c.i.user.id, text: c.s('text').trim() };
      cfg.incidents.push(note); if (cfg.incidents.length > 50) cfg.incidents.shift(); db.save();
      const log = cfg.modlog && c.g.channels.cache.get(cfg.modlog);
      if (log) await log.send({ content: `📝 **Incident #${note.id}** by <@${note.by}>\n${note.text}`, allowedMentions: { parse: [] } }).catch(() => {});
      return res('Incident note saved', `**#${note.id}** — ${trunc(note.text, 300)}`, { icon: '📝', color: 0x5b8cff, fields: [['Mod log', log ? 'Posted' : 'No mod log set', true]] });
    }),
    C('incident-list', 'Show the latest incident notes', [], P.ModerateMembers, async (c) => {
      const rows = (cfgOf(c).incidents || []).slice(-10).reverse().map((n) => `**#${n.id}** • ${ts(n.at)} • <@${n.by}>\n${trunc(n.text, 160)}`);
      return res('Incident notes', qk.lineList(rows, '_No incident notes yet. Add one with /incident incident-note._'), { icon: '📒', color: 0x5b8cff });
    }, { ephemeral: true }),
    C('audit-who', 'See who moderated a user recently (from the audit log)', [U(true, 'user', 'User to look up')], P.ViewAuditLog, async (c) => {
      qk.needGuild(c, P.ViewAuditLog, 'View Audit Log'); const u = c.u('user');
      const logs = await c.g.fetchAuditLogs({ limit: 100 });
      const rows = [...logs.entries.values()].filter((e) => e.targetId === u.id).slice(0, 10).map((e) => `${ts(e.createdTimestamp)} • **${e.actionType || 'Action'}** by <@${e.executorId}>${e.reason ? ' • ' + trunc(e.reason, 80) : ''}`);
      return res(`Audit trail for ${u.username}`, qk.lineList(rows, '_No recent audit log entries about this user._'), { icon: '🕵️', color: 0x5b8cff, user: u });
    }, { ephemeral: true }),
    C('risk', 'Quick risk score for a user from account age, warnings and history', [U(true, 'user', 'User to check')], P.ModerateMembers, async (c) => {
      const u = c.u('user'); const m = await c.g.members.fetch(u.id).catch(() => null); const day = 864e5;
      const age = Date.now() - u.createdTimestamp; const f = []; let score = 0;
      if (age < day) { score += 35; f.push('Account is under 1 day old (+35)'); } else if (age < 7 * day) { score += 25; f.push('Account is under 7 days old (+25)'); } else if (age < 30 * day) { score += 10; f.push('Account is under 30 days old (+10)'); }
      if (!u.avatar) { score += 10; f.push('Default avatar (+10)'); }
      const warns = db.g(c.g.id).warns.filter((x) => x.userId === u.id).length; if (warns) { const add = Math.min(32, warns * 8); score += add; f.push(`${warns} warning(s) (+${add})`); }
      const acts = db.g(c.g.id).cases.filter((x) => x.userId === u.id && x.at > Date.now() - 30 * day && ['timeout', 'kick', 'ban', 'tempban', 'softban'].includes(x.type)).length; if (acts) { const add = Math.min(24, acts * 6); score += add; f.push(`${acts} recent punishment(s) (+${add})`); }
      if (m?.joinedTimestamp && Date.now() - m.joinedTimestamp < day) { score += 10; f.push('Joined within the last day (+10)'); }
      const level = score >= 55 ? 'High' : score >= 25 ? 'Medium' : 'Low';
      return res(`Risk check: ${u.username}`, `**${level}** risk • score **${score}/100**`, { icon: '🎯', color: level === 'High' ? 0xff4d6d : level === 'Medium' ? 0xffb84d : 0x39d98a, user: u, fields: [['Why', qk.lineList(f.map((x) => `• ${x}`), '• Nothing suspicious found')], ['In server', m ? 'Yes' : 'No', true]] });
    }, { ephemeral: true }),
    C('kick-young', 'Kick recent joiners whose account is also very new (max 50)', [I('days', 'Account younger than this many days (1-30, default 3)', false, 1, 30), MIN(), RS()], P.KickMembers, async (c) => {
      const days = c.n('days') || 3;
      const targets = (await recentJoiners(c, minutes(c))).filter((m) => m.user.createdTimestamp > Date.now() - days * 864e5);
      return massAct(c, 'Young accounts kicked', '👢', targets, async (m) => { await m.kick(c.audit()); c.case('kick', m.id); }, 'Kicked');
    }, { danger: 'This will **kick recent joiners with brand new accounts**.' }),
    C('join-wave', 'Chart how many members joined per hour', [I('hours', 'Look back this many hours (1-48, default 24)', false, 1, 48)], P.ModerateMembers, async (c) => {
      const hours = c.n('hours') || 24; const { list } = await qk.allMembers(c); const now = Date.now();
      const buckets = Array.from({ length: hours }, () => 0);
      for (const m of list) { if (!m.joinedTimestamp) continue; const back = Math.floor((now - m.joinedTimestamp) / 36e5); if (back >= 0 && back < hours) buckets[hours - 1 - back] += 1; }
      const max = Math.max(...buckets); const chart = buckets.map((n) => qk.bar(n, max)).join('');
      return res('Join wave', `\`${chart}\`\n_oldest ← → newest, one bar per hour_`, { icon: '📈', color: 0x5b8cff, fields: [['Joined', String(buckets.reduce((a, b) => a + b, 0)), true], ['Busiest hour', `${max} join(s)`, true]] });
    }, { ephemeral: true }),
  ],
};

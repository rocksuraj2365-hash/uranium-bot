// Cleanup: fast bulk message cleanup, dehoist and decancer tools.
const { PermissionFlagsBits: P } = require('discord.js');
const { C, U, I, S, R } = require('../lib/cmd');
const { UserError, res, trunc, checkTarget, checkRole } = require('../lib/util');
const qk = require('../lib/qk');

const COUNT = () => I('count', 'How many recent messages to check (1-500, default 100)', false, 1, 500);
const wantCount = (c) => c.n('count') || 100;

// One message-purge command built from a filter. Pinned messages are always kept.
function purge(name, desc, opts, pred, label) {
  return C(name, desc, [COUNT(), ...opts], P.ManageMessages, async (c) => {
    qk.need(c, c.ch, P.ManageMessages, 'Manage Messages');
    qk.need(c, c.ch, P.ReadMessageHistory, 'Read Message History');
    const { found, seen } = await qk.scan(c.ch, wantCount(c), (m) => !m.pinned && pred(c, m));
    const r = await qk.deleteMany(c.ch, found);
    return res('Cleanup finished', `Removed **${r.deleted}** ${label(c)} from <#${c.ch.id}>.`, { icon: '🧹', color: 0x39d98a, fields: qk.cleanSummary(r, seen) });
  });
}
const URL_GIF = /(tenor\.com|giphy\.com|\.gif(\?|$))/i;
const PREFIXES = ['!', '/', '.', '?', '-', '$', ';', '+', '%', '>'];
const upperRatio = (s) => { const letters = [...s].filter((ch) => ch.toLowerCase() !== ch.toUpperCase()); return letters.length ? letters.filter((ch) => ch === ch.toUpperCase()).length / letters.length : 0; };

async function renameMember(c, m, next) {
  checkTarget(c, m, 'rename');
  if (!c.me.permissions.has(P.ManageNicknames)) throw new UserError('I need the **Manage Nicknames** permission');
  await m.setNickname(next, c.audit());
}
const badName = (m, test) => test(m.displayName) && !m.user.bot && m.id !== m.guild.ownerId;
async function bulkRename(c, test, make, limit) {
  qk.needGuild(c, P.ManageNicknames, 'Manage Nicknames');
  const { list } = await qk.allMembers(c);
  const targets = list.filter((m) => badName(m, test)).slice(0, limit);
  const out = await qk.each(targets, (m) => renameMember(c, m, make(m.displayName)), 450);
  return { total: list.filter((m) => badName(m, test)).length, ...out };
}
const renameReport = (title, icon, r) => res(title, `Renamed **${r.ok.length}** member(s). **${r.total}** matched in total.`, { icon, color: 0x39d98a, fields: r.failed.length ? [['Skipped', qk.failLines(r.failed, (m) => m.displayName)]] : [] });

async function emptyRoles(c) {
  qk.needGuild(c, P.ManageRoles, 'Manage Roles');
  const { list, complete } = await qk.allMembers(c);
  if (!complete) throw new UserError('Your server is too large to check safely', 'Empty-role cleanup needs the full member list.');
  const used = new Set(); for (const m of list) for (const id of m.roles.cache.keys()) used.add(id);
  return [...c.g.roles.cache.values()].filter((r) => r.id !== c.g.id && !r.managed && !used.has(r.id) && r.position < c.me.roles.highest.position);
}
async function unusedInvites(c, days) {
  qk.needGuild(c, P.ManageGuild, 'Manage Server');
  const invites = await c.g.invites.fetch();
  return [...invites.values()].filter((inv) => !inv.uses && !inv.temporary && inv.createdTimestamp && inv.createdTimestamp < Date.now() - days * 864e5);
}
const DAYS = () => I('days', 'Only invites older than this many days (default 7)', false, 1, 365);

module.exports = {
  name: 'cleanup',
  description: 'Fast bulk cleanup, dehoist and decancer tools',
  short: 'cln',
  aliases: {
    swp: 'cleanup sweep', wipe: 'cleanup wipe-recent', pcaps: 'cleanup purge-caps', pshort: 'cleanup purge-short', plong: 'cleanup purge-long',
    pdup: 'cleanup purge-duplicates', pwh: 'cleanup purge-webhooks', pkp: 'cleanup purge-keep-pins', prole: 'cleanup purge-role',
    pnew: 'cleanup purge-new-members', pcmd: 'cleanup purge-commands', pstk: 'cleanup purge-stickers', pgif: 'cleanup purge-gifs',
    pevery: 'cleanup purge-everyone', bclean: 'cleanup bot-clean', upall: 'cleanup unpin-all', er: 'cleanup empty-roles', erd: 'cleanup empty-roles-delete',
    iu: 'cleanup invites-unused', iud: 'cleanup invites-unused-delete', dh: 'cleanup dehoist', dha: 'cleanup dehoist-all', dc: 'cleanup decancer',
    dca: 'cleanup decancer-all', prep: 'cleanup purge-replies',
  },
  commands: [
    C('sweep', 'Delete a user\'s recent messages from every channel you can manage', [U(true, 'user', 'User whose messages to delete'), I('hours', 'Look back this many hours (1-72, default 24)', false, 1, 72)], P.ManageMessages, async (c) => {
      const u = c.u('user'); const since = Date.now() - (c.n('hours') || 24) * 36e5;
      const channels = [...c.g.channels.cache.values()].filter((ch) => ch.isTextBased?.() && !ch.isThread?.() && !ch.isVoiceBased?.()
        && ch.permissionsFor(c.me)?.has([P.ViewChannel, P.ReadMessageHistory, P.ManageMessages]) && ch.permissionsFor(c.i.member)?.has(P.ManageMessages)).slice(0, 40);
      let deleted = 0; const where = [];
      for (const ch of channels) {
        const { found } = await qk.scan(ch, 100, (m) => m.author.id === u.id && m.createdTimestamp > since && !m.pinned);
        if (!found.length) continue;
        const r = await qk.deleteMany(ch, found); deleted += r.deleted; if (r.deleted) where.push(`<#${ch.id}> — ${r.deleted}`);
      }
      return res('Sweep finished', `Removed **${deleted}** message(s) from **${u.username}** across **${channels.length}** channel(s).`, { icon: '🧹', color: 0x39d98a, user: u, fields: where.length ? [['Where', where.slice(0, 10).join('\n')]] : [] });
    }, { danger: 'This will delete messages of that user in **many channels**.' }),
    C('wipe-recent', 'Delete everything posted here in the last few minutes', [I('minutes', 'Look back this many minutes (1-1440)', true, 1, 1440), COUNT()], P.ManageMessages, async (c) => {
      qk.need(c, c.ch, P.ManageMessages, 'Manage Messages');
      const since = Date.now() - c.n('minutes') * 6e4;
      const { found, seen } = await qk.scan(c.ch, wantCount(c), (m) => !m.pinned && m.createdTimestamp > since);
      const r = await qk.deleteMany(c.ch, found);
      return res('Recent messages wiped', `Removed **${r.deleted}** message(s) from the last **${c.n('minutes')}** minute(s).`, { icon: '🧹', color: 0x39d98a, fields: qk.cleanSummary(r, seen) });
    }, { danger: 'This will delete **every recent message** in this channel.' }),
    purge('purge-caps', 'Delete messages that are mostly CAPITAL LETTERS', [], (c, m) => m.content.length >= 8 && upperRatio(m.content) >= 0.7, () => 'shouting message(s)'),
    purge('purge-short', 'Delete tiny text-only messages (spam like "a" or ".")', [I('max_chars', 'Delete messages up to this many characters (1-10, default 3)', false, 1, 10)], (c, m) => m.content.trim().length > 0 && m.content.trim().length <= (c.n('max_chars') || 3) && !m.attachments.size && !m.embeds.length && !m.stickers.size, () => 'tiny message(s)'),
    purge('purge-long', 'Delete walls of text above a length', [I('min_chars', 'Delete messages with at least this many characters (500-4000, default 1500)', false, 500, 4000)], (c, m) => m.content.length >= (c.n('min_chars') || 1500), () => 'long message(s)'),
    C('purge-duplicates', 'Delete repeated copy-pasted messages and keep the first one', [COUNT()], P.ManageMessages, async (c) => {
      qk.need(c, c.ch, P.ManageMessages, 'Manage Messages');
      const { found: all, seen } = await qk.scan(c.ch, wantCount(c), (m) => !m.pinned && m.content.trim().length >= 4);
      const first = new Map(); const dupes = [];
      for (const m of [...all].reverse()) { const key = m.author.id + '|' + m.content.trim().toLowerCase(); if (first.has(key)) dupes.push(m); else first.set(key, m); }
      const r = await qk.deleteMany(c.ch, dupes);
      return res('Duplicates removed', `Removed **${r.deleted}** repeated message(s). The first copy of each was kept.`, { icon: '🧹', color: 0x39d98a, fields: qk.cleanSummary(r, seen) });
    }),
    purge('purge-webhooks', 'Delete messages sent by webhooks', [], (c, m) => !!m.webhookId, () => 'webhook message(s)'),
    purge('purge-keep-pins', 'Delete recent messages but never touch pinned ones', [], () => true, () => 'message(s) (pins kept)'),
    purge('purge-role', 'Delete messages from members who have a role', [R('role', 'Role to match')], (c, m) => !!m.member?.roles.cache.has(c.r('role').id), (c) => `message(s) from **${c.r('role').name}** members`),
    purge('purge-new-members', 'Delete messages from members who joined recently', [I('days', 'Joined within this many days (1-30, default 3)', false, 1, 30)], (c, m) => !!m.member?.joinedTimestamp && m.member.joinedTimestamp > Date.now() - (c.n('days') || 3) * 864e5, () => 'message(s) from new members'),
    purge('purge-commands', 'Delete command-style messages like !play or /help', [], (c, m) => !m.author.bot && PREFIXES.includes(m.content.trim()[0]) && m.content.trim().length > 1, () => 'command message(s)'),
    purge('purge-stickers', 'Delete messages that contain stickers', [], (c, m) => m.stickers.size > 0, () => 'sticker message(s)'),
    purge('purge-gifs', 'Delete GIF links and GIF attachments', [], (c, m) => URL_GIF.test(m.content) || m.attachments.some((a) => (a.contentType || '').includes('gif')) || m.embeds.some((e) => e.type === 'gifv'), () => 'GIF message(s)'),
    purge('purge-everyone', 'Delete messages that mention @everyone or @here', [], (c, m) => /@(everyone|here)/.test(m.content), () => 'mass-ping message(s)'),
    purge('purge-replies', 'Delete messages that are replies', [], (c, m) => !!m.reference?.messageId, () => 'reply message(s)'),
    C('bot-clean', 'Delete Uranium\'s own recent messages in this channel', [COUNT()], P.ManageMessages, async (c) => {
      const { found, seen } = await qk.scan(c.ch, wantCount(c), (m) => m.author.id === c.me.id && !m.pinned);
      let r;
      if (c.ch.permissionsFor(c.me)?.has(P.ManageMessages)) r = await qk.deleteMany(c.ch, found);
      else { let deleted = 0; for (const m of found.slice(0, 30)) { await m.delete().then(() => { deleted += 1; }).catch(() => {}); } r = { deleted, skippedOld: 0 }; }
      return res('Bot messages cleaned', `Removed **${r.deleted}** of my own message(s).`, { icon: '🤖', color: 0x39d98a, fields: qk.cleanSummary(r, seen) });
    }),
    C('unpin-all', 'Unpin every pinned message in this channel', [], P.ManageMessages, async (c) => {
      qk.need(c, c.ch, P.ManageMessages, 'Manage Messages');
      const raw = await (c.ch.messages.fetchPinned ? c.ch.messages.fetchPinned() : c.ch.messages.fetchPins());
      const pins = raw?.items ? raw.items.map((x) => x.message) : [...(raw?.values?.() || [])];
      if (!pins.length) throw new UserError('This channel has no pinned messages');
      const out = await qk.each(pins, (m) => m.unpin(), 300);
      return res('Pins cleared', `Unpinned **${out.ok.length}** of **${pins.length}** message(s).`, { icon: '📌', color: 0x39d98a });
    }, { danger: 'This will **unpin all messages** in this channel.' }),
    C('empty-roles', 'List roles that nobody has (safe preview)', [], P.ManageRoles, async (c) => {
      const roles = await emptyRoles(c);
      return res('Empty roles', qk.lineList(roles.slice(0, 40).map((r) => `<@&${r.id}>`), '_Every role is in use._'), { icon: '🧾', color: 0x5b8cff, fields: [['Cleanup', 'Run `/cleanup empty-roles-delete` to remove them.']] });
    }, { ephemeral: true }),
    C('empty-roles-delete', 'Delete up to 25 roles that nobody has', [], P.ManageRoles, async (c) => {
      const roles = (await emptyRoles(c)).slice(0, 25);
      if (!roles.length) throw new UserError('There are no empty roles to delete');
      const out = await qk.each(roles, (r) => { checkRole(c, r); return r.delete(c.audit()); }, 400);
      return res('Empty roles deleted', `Deleted **${out.ok.length}** unused role(s).`, { icon: '🗑️', color: 0x39d98a, fields: out.failed.length ? [['Skipped', qk.failLines(out.failed, (r) => r.name)]] : [] });
    }, { danger: 'This will **delete roles** that no member has.' }),
    C('invites-unused', 'List invites that were never used', [DAYS()], P.ManageGuild, async (c) => {
      const old = await unusedInvites(c, c.n('days') || 7);
      return res('Unused invites', qk.lineList(old.slice(0, 25).map((i) => `\`${i.code}\` • <#${i.channelId}> • created <t:${Math.floor(i.createdTimestamp / 1000)}:R>`), '_No unused invites found._'), { icon: '🔗', color: 0x5b8cff });
    }, { ephemeral: true }),
    C('invites-unused-delete', 'Delete up to 25 invites that were never used', [DAYS()], P.ManageGuild, async (c) => {
      const old = (await unusedInvites(c, c.n('days') || 7)).slice(0, 25);
      if (!old.length) throw new UserError('There are no unused invites to delete');
      const out = await qk.each(old, (i) => i.delete(c.audit()), 300);
      return res('Unused invites deleted', `Deleted **${out.ok.length}** invite(s).`, { icon: '🔗', color: 0x39d98a });
    }, { danger: 'This will **delete invites** that nobody used.' }),
    C('dehoist', 'Remove symbols from the start of a member\'s name so they stop hoisting', [U()], P.ManageNicknames, async (c) => {
      const m = await c.m('user'); if (!m) throw new UserError('That user is not in this server');
      if (!qk.isHoisted(m.displayName)) throw new UserError(`**${m.displayName}** is not hoisted`, 'Names starting with a letter or number are fine.');
      const old = m.nickname; const next = qk.dehoist(m.displayName); await renameMember(c, m, next);
      return res('Member dehoisted', `**${m.user.username}** is now **${next}**.`, { icon: '⬇️', user: m.user, undo: { label: 'Nickname restored', fn: () => m.setNickname(old) } });
    }),
    C('dehoist-all', 'Dehoist up to 50 members whose names start with a symbol', [], P.ManageNicknames, async (c) => renameReport('Dehoist finished', '⬇️', await bulkRename(c, qk.isHoisted, qk.dehoist, 50)), { danger: 'This will **rename members** whose names start with symbols.' }),
    C('decancer', 'Turn a member\'s fancy unicode name into plain readable text', [U()], P.ManageNicknames, async (c) => {
      const m = await c.m('user'); if (!m) throw new UserError('That user is not in this server');
      const next = qk.decancer(m.displayName); if (next === m.displayName) throw new UserError(`**${m.displayName}** is already plain text`);
      const old = m.nickname; await renameMember(c, m, next);
      return res('Name decancered', `**${m.user.username}** is now **${next}**.`, { icon: '🪄', user: m.user, undo: { label: 'Nickname restored', fn: () => m.setNickname(old) } });
    }),
    C('decancer-all', 'Clean up to 50 members whose names are mostly fancy unicode', [], P.ManageNicknames, async (c) => renameReport('Decancer finished', '🪄', await bulkRename(c, qk.isCancer, qk.decancer, 50)), { danger: 'This will **rename members** with fancy unicode names.' }),
  ],
};

const { PermissionFlagsBits: P } = require('discord.js');
const { C, S, I, U, CH, R } = require('../lib/cmd');
const { UserError, res, ts, trunc, parseDuration } = require('../lib/util');
const db = require('../lib/db');
const cv2 = require('../lib/cv2');
const icons = require('../lib/emojis');
const M = require('../lib/modshift');

const E = (name) => icons.E(name) || '◆';
const title = (name) => E('load') + ' ModShift • ' + name;
const stateOf = (c) => M.ensureState(db.g(c.g.id));
const save = () => db.save();
const mention = (id) => id ? '<@' + id + '>' : '—';
const fmtTs = (ms) => ms ? ts(ms, 'R') : '—';
const fmtMs = (ms) => ms == null ? 'n/a' : (ms < 60000 ? Math.round(ms / 1000) + 's' : Math.round(ms / 60000) + 'm');
const isManager = (c) => c.i.user.id === c.g.ownerId || c.i.memberPermissions?.has?.(P.ManageGuild);
function requireManager(c) {
  if (!isManager(c)) throw new UserError('Manage Server permission required', 'Ask a server administrator to change ModShift settings.');
}
function durationToMs(value, fallbackMs = 0) {
  if (!value) return fallbackMs;
  try { return parseDuration(value); } catch { throw new UserError('Invalid duration', 'Use a duration such as 30m, 4h or 1d.'); }
}
async function setDutyRole(c, userId, add) {
  const st = stateOf(c);
  const roleId = st.roles.onDuty || st.settings.onDutyRole;
  if (!roleId || !st.settings.autoDutyRole) return;
  try {
    const member = c.i.member?.id === userId ? c.i.member : await c.g.members.fetch(userId).catch(() => null);
    if (!member) return;
    if (add) await member.roles.add(roleId, 'ModShift on-duty').catch(() => {});
    else await member.roles.remove(roleId, 'ModShift off-duty').catch(() => {});
  } catch { /* role not manageable */ }
}
function coverageGrid(blocks, tz) {
  const rows = [];
  for (let day = 0; day < 7; day += 1) {
    const cells = [];
    for (let hour = 0; hour < 24; hour += 1) cells.push(blocks[day * 24 + hour].covered ? '█' : '░');
    rows.push('**' + M.DAY_LABELS[day].slice(0, 3) + '** `' + cells.join('') + '`');
  }
  return rows.join('\n') + '\n-# Hours 00–23 · timezone ' + tz;
}
function progressBar(percent) {
  const filled = Math.max(0, Math.min(10, Math.round((Number(percent) || 0) / 10)));
  return '▰'.repeat(filled) + '▱'.repeat(10 - filled);
}
function panelCard(c) {
  const st = stateOf(c);
  const cases = db.g(c.g.id).cases || [];
  const onDuty = M.onDutyNow(st);
  const scheduled = M.scheduledNow(st);
  const gaps = M.findCoverageGaps(st);
  const due = M.dueEscalations(st, cases);
  const pending = M.pendingCases(cases);
  const cov = M.coverageSummary(st);
  const oc = st.onCall;
  const header = [
    '# ' + E('load') + ' ModShift Control Center',
    '-# ' + E('lightning') + ' Moderator duty · handover · coverage · escalation · ' + (st.enabled === false ? 'PAUSED' : 'ACTIVE'),
  ].join('\n');
  const body = [
    '**' + E('sword') + ' On duty now** · ' + (onDuty.length ? onDuty.map((x) => mention(x.id)).join(', ') : 'nobody'),
    '**' + E('schedule') + ' Scheduled now** · ' + (scheduled.length ? scheduled.map((x) => mention(x.id)).join(', ') : 'nobody'),
    '**' + E('alertani') + ' Pending cases** · ' + pending.length + '   **Escalations due** · ' + due.length,
    '**' + E('crown3') + ' On-call** · ' + mention(oc.primary) + (oc.secondary ? ' · backup ' + mention(oc.secondary) : ''),
    '**' + E('hp') + ' Burnout guard** · ' + (st.settings.burnoutGuard ? 'ON' : 'OFF') + ' · limit ' + st.burnout.limit + ' / shift',
  ].join('\n');
  const coverage = [
    '## ' + E('stats') + ' Weekly coverage · ' + cov.percent + '%',
    '`' + progressBar(cov.percent) + '` **' + cov.covered + '/' + cov.total + ' hours** · ' + (gaps.length ? E('alertani') + ' **' + gaps.length + ' gap(s)**' : E('check') + ' no gaps'),
    '-# Timezone ' + st.timezone + ' · use /modshift coverage for the full weekly map',
  ].join('\n');
  return cv2.message([
    cv2.text(header),
    cv2.separator(),
    cv2.text(body),
    cv2.separator(),
    cv2.text(coverage),
    cv2.separator(),
    cv2.row([
      cv2.button('modshift:handover', 'Handover', 1, E('hyper')),
      cv2.button('modshift:duty', 'Duty status', 2, E('sword')),
      cv2.button('modshift:coverage', 'Coverage', 1, E('stats')),
      cv2.button('modshift:schedule', 'Schedule', 2, E('schedule')),
    ]),
    cv2.row([
      cv2.button('modshift:sos', 'SOS', 4, E('alertani')),
      cv2.button('modshift:refresh', 'Refresh', 2, E('load')),
      cv2.button('modshift:help', 'Help', 2, E('help')),
    ]),
  ], 0x5b8cff);
}

const commands = [
  C('panel', 'Open the ModShift control center dashboard', [], null, async (c) => {
    const payload = panelCard(c);
    await c.i.editReply(payload);
    return { handled: true };
  }, { custom: true }),

  C('duty', 'Go on/off duty or show who is on duty now', [
    S('action', 'on, off or status', true, { choices: ['on', 'off', 'status'] }),
    S('note', 'Optional duty note', false, { max: 200 }),
    S('duration', 'Optional shift length, e.g. 4h', false, { max: 30 }),
    S('timezone', 'Optional IANA timezone, e.g. Asia/Kolkata', false, { max: 50 }),
  ], null, async (c) => {
    const st = stateOf(c);
    const action = String(c.s('action') || 'status').toLowerCase();
    const me = c.i.user.id;
    if (action === 'on') {
      if (st.enabled === false) throw new UserError('ModShift is disabled in this server.');
      const until = c.s('duration') ? Date.now() + durationToMs(c.s('duration')) : null;
      const tz = c.s('timezone') ? M.normalizeTimezone(c.s('timezone'), st.timezone) : st.timezone;
      if (c.s('timezone') && tz !== c.s('timezone')) throw new UserError('Unknown timezone', 'Use an IANA zone like Asia/Kolkata or UTC.');
      const d = M.setDuty(st, me, true, { note: c.s('note'), until, tz });
      M.addAction(st, { userId: me, action: 'duty-on', note: d.note });
      st.lastHandoverAt = st.lastHandoverAt || 0;
      save();
      await setDutyRole(c, me, true);
      return res(title('You are on duty'), '**' + mention(me) + '** started duty ' + fmtTs(d.since) + (d.until ? ' until ' + fmtTs(d.until) : ' with no end time') + '.' + (d.note ? '\n**Note:** ' + d.note : ''), { icon: E('sword'), fields: [['On duty now', String(M.onDutyNow(st).length), true], ['Timezone', d.tz, true]] });
    }
    if (action === 'off') {
      const prev = st.duty[me];
      if (!prev?.active) throw new UserError('You are not on duty.');
      M.setDuty(st, me, false);
      M.addAction(st, { userId: me, action: 'duty-off' });
      save();
      await setDutyRole(c, me, false);
      return res(title('You are off duty'), '**' + mention(me) + '** ended duty ' + fmtTs(Date.now()) + '.', { icon: E('check') });
    }
    const on = M.onDutyNow(st);
    const sched = M.scheduledNow(st);
    const breaks = Object.keys(st.breaks || {}).filter((id) => M.isOnBreak(st, id));
    return res(title('Duty status'), null, {
      icon: E('sword'),
      fields: [
        ['On duty now', on.length ? on.map((x) => mention(x.id) + (x.until ? ' (until ' + fmtTs(x.until) + ')' : '') + (x.note ? ' — ' + x.note : '')).join('\n') : 'Nobody is on duty right now.', false],
        ['Scheduled now', sched.length ? sched.map((x) => mention(x.id) + ' · ' + M.formatSlot(x.slot)).join('\n') : 'No scheduled slots are active.', false],
        ['On break', breaks.length ? breaks.map(mention).join(', ') : 'None', true],
        ['Server timezone', st.timezone, true],
      ],
    });
  }),

  C('schedule', 'Set, clear or list weekly availability slots', [
    S('action', 'set, clear or list', true, { choices: ['set', 'clear', 'list'] }),
    S('slot', 'Slot like "mon 18:00-22:00" or "mon-fri 09:00-17:00"', false, { max: 60 }),
    S('day', 'Day to clear, e.g. mon (optional)', false, { max: 12 }),
    U(false, 'member', 'Moderator (defaults to you)'),
    S('timezone', 'IANA timezone for this slot', false, { max: 50 }),
  ], null, async (c) => {
    const st = stateOf(c);
    const action = String(c.s('action') || 'list').toLowerCase();
    const target = c.u('member') || c.i.user;
    if (action === 'set') {
      if (!c.s('slot')) throw new UserError('Slot is required', 'Example: /modshift schedule action:set slot:"mon 18:00-22:00"');
      const tz = c.s('timezone') ? M.normalizeTimezone(c.s('timezone'), '') : st.timezone;
      if (c.s('timezone') && !tz) throw new UserError('Unknown timezone', 'Use an IANA zone like Asia/Kolkata or UTC.');
      let list;
      try { list = M.addSlot(st, target.id, c.s('slot'), tz); } catch (e) { throw new UserError('Invalid slot', e.message); }
      save();
      return res(title('Schedule saved'), 'Availability for **' + mention(target.id) + '** updated. Total slots: ' + list.length + '.', {
        icon: E('schedule'),
        fields: [['Slots', list.map((s) => M.formatSlot(s) + ' (' + (s.tz || st.timezone) + ')').join('\n') || '—', false]],
      });
    }
    if (action === 'clear') {
      let removed;
      try { removed = M.clearSlots(st, target.id, c.s('day')); } catch (e) { throw new UserError('Invalid day', e.message); }
      save();
      return res(title('Schedule cleared'), removed ? 'Removed ' + removed + ' slot(s) from **' + mention(target.id) + '**.' : 'No matching slots were found for **' + mention(target.id) + '**.', { icon: E('check') });
    }
    const entries = Object.entries(st.slots || {}).filter(([, list]) => list?.length);
    const fields = entries.length
      ? entries.map(([id, list]) => [mention(id), list.map((s) => M.formatSlot(s) + ' (' + (s.tz || st.timezone) + ')').join('\n'), false])
      : [['No schedules', 'Use /modshift schedule action:set slot:"mon 18:00-22:00" to add availability.', false]];
    return res(title('Weekly moderator schedules'), null, { icon: E('schedule'), fields });
  }),

  C('handover', 'Build a shift handover briefing card', [], null, async (c) => {
    const st = stateOf(c);
    const d = db.g(c.g.id);
    const cases = d.cases || [];
    const brief = M.handoverBriefing(st, cases, {}, Date.now());
    st.lastHandoverAt = Date.now();
    save();
    const fmtCase = (x) => '#' + x.id + ' · `' + x.type + '` · ' + mention(x.userId) + ' · ' + fmtTs(x.at) + (x.reason ? ' — ' + trunc(x.reason, 60) : '');
    return res(title('Shift handover briefing'), '-# ' + E('hyper') + ' Since ' + fmtTs(brief.since) + ' · generated ' + fmtTs(brief.generatedAt), {
      icon: E('hyper'),
      fields: [
        ['Open / pending cases (' + brief.pending.length + ')', brief.pending.slice(0, 8).map(fmtCase).join('\n') || 'No pending cases.', false],
        ['Escalations due (' + brief.overdue.length + ')', brief.overdue.slice(0, 6).map((x) => '#' + x.case.id + ' · ' + x.ageMin + 'm · ' + x.rule.role).join('\n') || 'None overdue.', false],
        ['Recent actions (' + brief.recentActions.length + ')', brief.recentActions.slice(0, 8).map((a) => mention(a.userId) + ' · ' + a.action + ' · ' + fmtTs(a.at)).join('\n') || 'No actions since last handover.', false],
        ['Recent decisions (' + brief.recentDecisions.length + ')', brief.recentDecisions.slice(0, 5).map((x) => '#' + (x.caseId ?? '—') + ' · ' + trunc(x.note, 80)).join('\n') || 'No decision notes.', false],
        ['Watchlist (' + brief.watchlist.length + ')', brief.watchlist.slice(0, 6).map((w) => mention(w.userId) + ' — ' + trunc(w.reason, 60)).join('\n') || 'Watchlist is empty.', false],
        ['Repeat users (7d)', brief.repeatUsers.slice(0, 5).map((r) => mention(r.userId) + ' ×' + r.count).join('\n') || 'None', true],
        ['On duty / on-call', 'Duty: ' + (brief.onDuty.map((x) => mention(x.id)).join(', ') || 'nobody') + '\nOn-call: ' + mention(brief.onCall.primary) + (brief.onCall.secondary ? ' / ' + mention(brief.onCall.secondary) : ''), false],
        ['Coverage / fortress', 'Coverage ' + brief.covered + '% · gaps ' + brief.gaps.length + ' · on break: ' + (brief.breaks.map(mention).join(', ') || 'none') + '\nFortress status: ' + (d.config?.fortress?.enabled ? 'enabled' : 'not recorded as enabled'), false],
        ['What you missed', brief.recentActions.length + ' action(s), ' + brief.recentDecisions.length + ' decision note(s), ' + brief.pending.length + ' pending case(s).', false],
      ],
    });
  }),

  C('coverage', 'Show the weekly coverage map and detect gaps', [
    S('timezone', 'Optional IANA timezone override', false, { max: 50 }),
  ], null, async (c) => {
    const st = stateOf(c);
    const tz = c.s('timezone') ? M.normalizeTimezone(c.s('timezone'), '') : st.timezone;
    if (c.s('timezone') && !tz) throw new UserError('Unknown timezone', 'Use an IANA zone like Asia/Kolkata or UTC.');
    const cov = M.coverageSummary(st, tz);
    st.coverage = { lastCheckAt: Date.now(), lastGaps: cov.gaps };
    M.addAction(st, { userId: c.i.user.id, action: 'coverage-check', note: cov.percent + '% coverage' });
    save();
    const gapText = cov.gaps.length ? cov.gaps.slice(0, 12).map((g) => E('alertani') + ' ' + g.label).join('\n') : E('check') + ' No coverage gaps detected.';
    return res(title('Weekly coverage map'), coverageGrid(cov.blocks, tz), {
      icon: E('stats'),
      fields: [
        ['Coverage', cov.percent + '% (' + cov.covered + '/' + cov.total + ' hours)', true],
        ['Gaps', String(cov.gaps.length), true],
        ['Gap warning', cov.gaps.length ? gapText : 'Fully covered week.', false],
      ],
    });
  }),

  C('escalate', 'Manage escalation rules and run overdue-case escalation', [
    S('action', 'rules, add, remove, run or status', true, { choices: ['rules', 'add', 'remove', 'run', 'status'] }),
    I('after', 'Pending age threshold in minutes', false, 1, 10080),
    S('role', 'Notify senior, admin or oncall', false, { choices: ['senior', 'admin', 'oncall'] }),
    I('id', 'Rule ID to remove', false, 1, 2147483647),
    S('label', 'Optional rule label', false, { max: 120 }),
  ], null, async (c) => {
    const st = stateOf(c);
    const action = String(c.s('action') || 'status').toLowerCase();
    if (action === 'rules') {
      const rules = st.escalation.rules || [];
      return res(title('Escalation rules'), rules.length ? rules.map((r) => '#' + r.id + ' · ' + M.ruleLabel(r) + (r.label ? ' — ' + r.label : '')).join('\n') : 'No custom rules yet. Default threshold is ' + st.escalation.pendingAgeMin + 'm → senior.', { icon: E('alertani') });
    }
    if (action === 'add') {
      requireManager(c);
      const rule = M.addEscalationRule(st, { afterMinutes: c.n('after') || st.escalation.pendingAgeMin, role: c.s('role') || 'senior', label: c.s('label') });
      save();
      return res(title('Escalation rule added'), 'Rule #' + rule.id + ': ' + M.ruleLabel(rule), { icon: E('alertani') });
    }
    if (action === 'remove') {
      requireManager(c);
      if (!c.n('id')) throw new UserError('Rule ID is required');
      const ok = M.removeEscalationRule(st, c.n('id'));
      save();
      return res(title(ok ? 'Escalation rule removed' : 'Rule not found'), ok ? 'Removed rule #' + c.n('id') + '.' : 'No rule has ID #' + c.n('id') + '.', { icon: E('check') });
    }
    if (action === 'run') {
      const d = db.g(c.g.id);
      const due = M.dueEscalations(st, d.cases || []);
      for (const item of due) M.markEscalated(st, item.case.id, item.rule);
      if (due.length) {
        const target = st.settings.alertsChannel || st.channels.alerts || c.ch?.id;
        const roleId = itemRoleId(st, due[0].rule.role);
        const lines = due.slice(0, 10).map((x) => 'Case #' + x.case.id + ' · ' + x.ageMin + 'm old · ' + x.rule.role + ' · ' + mention(x.case.userId)).join('\n');
        const channel = target ? await c.g.channels.fetch(target).catch(() => null) : null;
        if (channel?.send) await channel.send({ content: (roleId ? '<@&' + roleId + '> ' : '') + '**' + E('alertani') + ' ModShift escalation**\n' + lines, allowedMentions: { roles: roleId ? [roleId] : [], users: [] } }).catch(() => {});
      }
      M.addAction(st, { userId: c.i.user.id, action: 'escalation-run', note: due.length + ' escalated' });
      save();
      return res(title('Escalation check complete'), due.length ? 'Escalated ' + due.length + ' overdue case(s).' : 'No cases crossed an escalation threshold.', {
        icon: E('alertani'),
        fields: due.length ? [['Escalated cases', due.slice(0, 10).map((x) => '#' + x.case.id + ' · ' + x.ageMin + 'm · ' + x.rule.role).join('\n'), false]] : [],
      });
    }
    const due = M.dueEscalations(st, db.g(c.g.id).cases || []);
    return res(title('Escalation status'), null, {
      icon: E('alertani'),
      fields: [
        ['Escalation enabled', st.settings.escalationEnabled ? 'Yes' : 'No', true],
        ['Default pending age', st.escalation.pendingAgeMin + 'm', true],
        ['Custom rules', String((st.escalation.rules || []).length), true],
        ['Due right now', String(due.length), true],
        ['Notify role', c.s('role') || 'senior', true],
      ],
    });
  }),

  C('sos', 'SOS / second opinion: ping on-call and senior mods with context', [
    S('reason', 'What do you need a second opinion on?', false, { max: 300 }),
    I('case', 'Optional case ID for context', false, 1, 2147483647),
  ], null, async (c) => {
    const st = stateOf(c);
    const d = db.g(c.g.id);
    const caseId = c.n('case') || null;
    const kase = caseId ? (d.cases || []).find((x) => x.id === caseId) : null;
    const targets = [];
    if (st.onCall.primary) targets.push(st.onCall.primary);
    if (st.onCall.secondary && !targets.includes(st.onCall.secondary)) targets.push(st.onCall.secondary);
    const seniorRole = st.settings.seniorRole || st.roles.senior;
    if (!targets.length && seniorRole) targets.push('role:' + seniorRole);
    if (!targets.length) targets.push('role:' + (st.settings.adminRole || st.roles.admin || c.g.id));
    const userMentions = targets.filter((t) => !String(t).startsWith('role:')).map((id) => '<@' + id + '>');
    const roleMentions = targets.filter((t) => String(t).startsWith('role:')).map((t) => '<@&' + String(t).slice(5) + '>');
    const contextLines = [
      '# ' + E('alertani') + ' ModShift SOS — second opinion requested',
      '**Requested by:** ' + mention(c.i.user.id),
      '**Reason:** ' + (c.s('reason') || 'No reason provided'),
      kase ? '**Case #' + kase.id + ':** `' + kase.type + '` · ' + mention(kase.userId) + ' · ' + (kase.reason || 'no reason') : (caseId ? '**Case #' + caseId + '** (not found in DB)' : '**Case:** not linked'),
      '**On-call:** ' + mention(st.onCall.primary) + (st.onCall.secondary ? ' · backup ' + mention(st.onCall.secondary) : ''),
      '-# ' + E('lightning') + ' Respond in this channel or press Second opinion to acknowledge.',
    ];
    const payload = cv2.message([
      cv2.text(contextLines.join('\n')),
      cv2.separator(),
      cv2.row([cv2.button('modshift:secondopinion:' + c.i.user.id, 'Second opinion', 1, E('sword'))]),
    ], 0xff4d4d);
    const targetChannelId = st.settings.alertsChannel || st.channels.alerts || c.ch?.id;
    const channel = targetChannelId ? (c.ch?.id === targetChannelId ? c.ch : await c.g.channels.fetch(targetChannelId).catch(() => null)) : c.ch;
    let sent = false;
    if (channel?.send) {
      await channel.send({ ...payload, content: [...userMentions, ...roleMentions].join(' ') || undefined, allowedMentions: { users: userMentions.map((m) => m.replace(/[<@>]/g, '')), roles: roleMentions.map((m) => m.replace(/[<@&>]/g, '')) } }).then(() => { sent = true; }).catch(() => {});
    }
    M.addAction(st, { userId: c.i.user.id, action: 'sos', caseId, note: c.s('reason') || '' });
    if (kase && c.s('reason')) M.addDecision(st, { caseId, userId: c.i.user.id, note: 'SOS: ' + c.s('reason'), tags: 'sos second-opinion' });
    save();
    return res(title('SOS sent'), sent ? 'Pinged ' + (userMentions.concat(roleMentions).join(', ') || 'the alert channel') + ' with full case context.' : 'No alert channel was reachable, so the SOS was recorded but not delivered.', {
      icon: E('alertani'),
      fields: [['Pinged', userMentions.concat(roleMentions).join(', ') || 'Nobody configured', false], ['Context', c.s('reason') || 'No reason provided', false]],
    });
  }),

  C('break', 'Turn break mode on/off or check your burnout status', [
    S('action', 'on, off or status', true, { choices: ['on', 'off', 'status'] }),
    S('reason', 'Optional break reason', false, { max: 200 }),
    S('duration', 'Optional break length, e.g. 30m', false, { max: 30 }),
  ], null, async (c) => {
    const st = stateOf(c);
    const action = String(c.s('action') || 'status').toLowerCase();
    const me = c.i.user.id;
    if (action === 'on') {
      const until = c.s('duration') ? Date.now() + durationToMs(c.s('duration')) : null;
      const b = M.startBreak(st, me, { reason: c.s('reason'), until });
      st.shifts.push({ id: st.counters.shift++, at: Date.now(), userId: me, type: 'break', reason: b.reason, until: b.until });
      if (st.shifts.length > 300) st.shifts = st.shifts.slice(-300);
      M.addAction(st, { userId: me, action: 'break-on', note: b.reason });
      save();
      return res(title('Break mode enabled'), '**' + mention(me) + '** is on break' + (until ? ' until ' + fmtTs(until) : ' until turned off') + '. New assignments will skip you.', { icon: E('hp'), fields: [['Reason', b.reason, false], ['Status', M.burnoutStatus(st, me).handled + '/' + st.burnout.limit + ' handled this shift', true]] });
    }
    if (action === 'off') {
      const had = M.endBreak(st, me);
      M.addAction(st, { userId: me, action: 'break-off' });
      save();
      return res(title(had ? 'Break ended' : 'You were not on break'), had ? '**' + mention(me) + '** is available for assignments again.' : 'Break mode was already off.', { icon: E('check') });
    }
    const s = M.burnoutStatus(st, me);
    return res(title('Burnout status'), null, {
      icon: E('hp'),
      fields: [
        ['Handled this shift', s.handled + ' / ' + s.limit, true],
        ['Cases handled', String(s.cases), true],
        ['On break', s.onBreak ? 'Yes' : 'No', true],
        ['Limit warning', s.overLimit ? E('alertani') + ' Over limit — take a break.' : s.overShift ? E('alertani') + ' Over shift soft limit.' : E('check') + ' Healthy load.', false],
      ],
    });
  }),

  C('report', 'Generate the weekly moderator report', [
    I('days', 'Report window in days (default 7)', false, 1, 30),
  ], null, async (c) => {
    const st = stateOf(c);
    const d = db.g(c.g.id);
    const days = c.n('days') || 7;
    const r = M.weeklyReport(st, d.cases || [], Date.now(), days);
    const modLines = r.mods.length ? r.mods.map((m) => mention(m.userId) + ' · cases **' + m.cases + '** · actions ' + m.actions + ' · decisions ' + m.decisions + ' · avg response ' + fmtMs(m.avgResponseMs) + ' · load ' + m.load).join('\n') : 'No moderator activity in this window.';
    st.lastReportAt = Date.now();
    M.addAction(st, { userId: c.i.user.id, action: 'report', note: days + 'd' });
    save();
    return res(title('Weekly moderator report'), '-# ' + E('stats') + ' ' + days + '-day window · ' + fmtTs(r.from) + ' → ' + fmtTs(r.to), {
      icon: E('stats'),
      fields: [
        ['Case volume', r.totalCases + ' case(s) in window', true],
        ['Coverage', r.coverage.percent + '% · ' + r.gaps.length + ' gap(s)', true],
        ['Escalations', r.escalationCount + ' fired · ' + r.overdueCount + ' overdue', true],
        ['Decisions / duty', r.decisions + ' decision(s) · ' + r.dutySessions + ' duty session(s) · ' + r.breaks + ' break(s)', false],
        ['Per moderator', trunc(modLines, 1000), false],
        ['Coverage gaps', r.gaps.length ? r.gaps.slice(0, 10).map((g) => g.label).join('\n') : 'None', false],
      ],
    });
  }),

  C('decisions', 'Log, search and review moderator decision notes', [
    S('action', 'add, search, list or similar', true, { choices: ['add', 'search', 'list', 'similar'] }),
    S('note', 'Short "why" note (for add)', false, { max: 500 }),
    I('case', 'Related case ID', false, 1, 2147483647),
    S('query', 'Search text or case type/reason for similar cases', false, { max: 200 }),
    S('tags', 'Comma-separated tags', false, { max: 100 }),
  ], null, async (c) => {
    const st = stateOf(c);
    const action = String(c.s('action') || 'list').toLowerCase();
    const fmtDecision = (x) => '**#' + x.id + '** · case ' + (x.caseId ? '#' + x.caseId : '—') + ' · ' + mention(x.userId) + ' · ' + fmtTs(x.at) + '\n' + trunc(x.note, 220) + (x.tags?.length ? '\n-# tags: ' + x.tags.join(', ') : '');
    if (action === 'add') {
      if (!c.s('note')) throw new UserError('A short decision note is required', 'Explain why the action or decision was made.');
      const entry = M.addDecision(st, { caseId: c.n('case') || null, userId: c.i.user.id, note: c.s('note'), tags: c.s('tags') }, Date.now());
      M.addAction(st, { userId: c.i.user.id, action: 'decision-log', caseId: entry.caseId, note: entry.note });
      save();
      return res(title('Decision logged'), fmtDecision(entry), { icon: E('crown3'), fields: [['Decision ID', String(entry.id), true], ['Case', entry.caseId ? '#' + entry.caseId : '—', true]] });
    }
    if (action === 'search') {
      const list = M.searchDecisions(st, c.s('query') || '', 10);
      return res(title('Decision search'), list.length ? list.map(fmtDecision).join('\n\n') : 'No matching decisions found.', { icon: E('search') });
    }
    if (action === 'similar') {
      let seed = c.s('query') || '';
      if (c.n('case')) {
        const k = (db.g(c.g.id).cases || []).find((x) => x.id === c.n('case'));
        if (k) seed = [k.type, k.reason].filter(Boolean).join(' ');
      }
      if (!seed) throw new UserError('Provide a case ID or query', 'Example: /modshift decisions action:similar case:12');
      const list = M.similarDecisions(st, seed, 5);
      return res(title('Similar past cases'), list.length ? list.map(fmtDecision).join('\n\n') : 'No similar past decisions were found for "' + trunc(seed, 80) + '".', { icon: E('infinity'), fields: [['Seed', trunc(seed, 120), false]] });
    }
    const list = M.searchDecisions(st, '', 10);
    return res(title('Recent decisions'), list.length ? list.map(fmtDecision).join('\n\n') : 'No decisions logged yet. Use /modshift decisions action:add case:12 note:"why" to start the log.', { icon: E('crown3') });
  }),

  C('settings', 'View or change ModShift toggles and thresholds', [
    S('key', 'Setting key (leave empty to view all)', false, { max: 60 }),
    S('value', 'New value for the setting', false, { max: 100 }),
  ], null, async (c) => {
    const st = stateOf(c);
    if (!c.s('key')) {
      const s = M.settingSnapshot(st);
      return res(title('ModShift settings'), null, {
        icon: E('settings'),
        fields: Object.entries(s).map(([k, v]) => [k, v == null ? '—' : String(v), true]),
      });
    }
    requireManager(c);
    let value;
    try { value = M.applySetting(st, c.s('key'), c.s('value')); } catch (e) { throw new UserError('Invalid setting', e.message); }
    M.addAction(st, { userId: c.i.user.id, action: 'setting', note: c.s('key') + '=' + value });
    save();
    return res(title('Setting updated'), '**' + c.s('key') + '** is now `' + String(value ?? '—') + '`.', { icon: E('settings') });
  }),

  C('setup', 'Configure ModShift roles, channels, timezone and role sync', [
    S('timezone', 'Server timezone, e.g. Asia/Kolkata', false, { max: 50 }),
    R('onduty_role', 'Role assigned while on duty', false),
    R('senior_role', 'Senior moderator role for escalations', false),
    R('admin_role', 'Admin role for escalations', false),
    CH('alerts_channel', 'Channel for SOS and escalations', false),
    CH('handover_channel', 'Channel for handover cards', false),
    CH('coverage_channel', 'Channel for coverage warnings', false),
    S('auto_role', 'Sync on-duty role on/off', false, { choices: ['on', 'off'] }),
  ], null, async (c) => {
    requireManager(c);
    const st = stateOf(c);
    const changed = [];
    try {
      if (c.s('timezone')) { M.applySetting(st, 'timezone', c.s('timezone')); changed.push('timezone=' + st.timezone); }
      if (c.r('onduty_role')) { M.applySetting(st, 'onDutyRole', c.r('onduty_role').id); changed.push('onDutyRole'); }
      if (c.r('senior_role')) { M.applySetting(st, 'seniorRole', c.r('senior_role').id); changed.push('seniorRole'); }
      if (c.r('admin_role')) { M.applySetting(st, 'adminRole', c.r('admin_role').id); changed.push('adminRole'); }
      if (c.c('alerts_channel')) { M.applySetting(st, 'alertsChannel', c.c('alerts_channel').id); changed.push('alertsChannel'); }
      if (c.c('handover_channel')) { M.applySetting(st, 'handoverChannel', c.c('handover_channel').id); changed.push('handoverChannel'); }
      if (c.c('coverage_channel')) { M.applySetting(st, 'coverageChannel', c.c('coverage_channel').id); changed.push('coverageChannel'); }
      if (c.s('auto_role')) { M.applySetting(st, 'autoDutyRole', c.s('auto_role')); changed.push('autoDutyRole=' + st.settings.autoDutyRole); }
    } catch (e) { throw new UserError('Setup failed', e.message); }
    if (!changed.length) throw new UserError('Nothing to configure', 'Provide at least one role, channel, timezone or auto_role option.');
    M.addAction(st, { userId: c.i.user.id, action: 'setup', note: changed.join(', ') });
    save();
    const s = M.settingSnapshot(st);
    return res(title('ModShift setup updated'), 'Updated: ' + changed.join(', '), {
      icon: E('settings'),
      fields: [
        ['Timezone', s.timezone, true],
        ['On-duty role', s.onDutyRole ? '<@&' + s.onDutyRole + '>' : '—', true],
        ['Senior role', s.seniorRole ? '<@&' + s.seniorRole + '>' : '—', true],
        ['Alerts channel', s.alertsChannel ? '<#' + s.alertsChannel + '>' : '—', true],
        ['Handover channel', s.handoverChannel ? '<#' + s.handoverChannel + '>' : '—', true],
        ['Auto duty role', s.autoDutyRole ? 'ON' : 'OFF', true],
      ],
    });
  }),

  C('on-call', 'Manage the on-call moderator rotation', [
    S('action', 'show, set, clear, add, remove or rotate', true, { choices: ['show', 'set', 'clear', 'add', 'remove', 'rotate'] }),
    U(false, 'member', 'Primary on-call moderator'),
    U(false, 'backup', 'Backup on-call moderator'),
    I('hours', 'Rotation interval in hours', false, 1, 168),
  ], null, async (c) => {
    const st = stateOf(c);
    const action = String(c.s('action') || 'show').toLowerCase();
    const oc = st.onCall;
    if (action === 'set' || action === 'add' || action === 'remove' || action === 'clear' || action === 'rotate') requireManager(c);
    if (action === 'set') {
      const m = c.u('member');
      if (!m) throw new UserError('Member is required', 'Choose the primary on-call moderator.');
      const b = c.u('backup');
      M.setOnCall(st, m.id, b ? b.id : undefined);
      if (c.n('hours')) oc.intervalHours = c.n('hours');
      for (const id of [m.id, b?.id].filter(Boolean)) if (!oc.rotation.includes(id)) oc.rotation.push(id);
      M.addAction(st, { userId: c.i.user.id, action: 'oncall-set', note: m.id });
      save();
    } else if (action === 'add') {
      const m = c.u('member'); if (!m) throw new UserError('Member is required');
      if (!oc.rotation.includes(m.id)) oc.rotation.push(m.id);
      if (c.n('hours')) oc.intervalHours = c.n('hours');
      if (!oc.primary) M.setOnCall(st, m.id, oc.secondary);
      save();
    } else if (action === 'remove') {
      const m = c.u('member'); if (!m) throw new UserError('Member is required');
      oc.rotation = oc.rotation.filter((id) => id !== m.id);
      if (oc.primary === m.id) oc.primary = oc.secondary || oc.rotation[0] || null;
      if (oc.secondary === m.id) oc.secondary = oc.rotation[1] || null;
      save();
    } else if (action === 'clear') {
      M.setOnCall(st, null, null); oc.rotation = []; oc.nextRotationAt = 0; save();
    } else if (action === 'rotate') {
      if (!oc.rotation.length) throw new UserError('Rotation is empty', 'Add moderators first with /modshift on-call action:add member:@mod');
      if (!oc.primary) M.setOnCall(st, oc.rotation[0], oc.rotation[1] || null);
      else {
        const idx = Math.max(0, oc.rotation.indexOf(oc.primary));
        oc.secondary = oc.primary;
        oc.primary = oc.rotation[(idx + 1) % oc.rotation.length];
        oc.since = Date.now(); oc.nextRotationAt = Date.now() + (oc.intervalHours || 24) * M.HOUR;
      }
      save();
    } else if (c.n('hours') && isManager(c)) { oc.intervalHours = c.n('hours'); save(); }
    const auto = M.rotateOnCall(st, Date.now());
    if (auto.rotated) save();
    return res(title('On-call rotation'), null, {
      icon: E('crown3'),
      fields: [
        ['Primary on-call', mention(st.onCall.primary), true],
        ['Backup on-call', mention(st.onCall.secondary), true],
        ['Rotation', (st.onCall.rotation || []).length ? st.onCall.rotation.map(mention).join(' → ') : 'Not configured', false],
        ['Next rotation', st.onCall.nextRotationAt ? fmtTs(st.onCall.nextRotationAt) : '—', true],
        ['Interval', (st.onCall.intervalHours || 24) + 'h', true],
      ],
    });
  }),

  C('load', 'Admin team load report with burnout warnings', [], null, async (c) => {
    const st = stateOf(c);
    const rows = M.teamLoad(st, Date.now());
    if (!rows.length) return res(title('Team load report'), 'No moderator activity has been recorded yet.', { icon: E('stats') });
    const lines = rows.map((r) => {
      const flags = [r.onDuty ? 'on duty' : null, r.onBreak ? 'ON BREAK' : null, r.onCall ? 'on-call' : null, r.overLimit ? E('alertani') + ' OVER LIMIT' : r.overShift ? E('alertani') + ' over soft limit' : null].filter(Boolean);
      return mention(r.userId) + ' · **' + r.handled + '/' + r.limit + '** handled (' + r.cases + ' cases) · slots ' + r.scheduled + (flags.length ? ' · ' + flags.join(' · ') : '');
    }).join('\n');
    const over = rows.filter((r) => r.overLimit || r.onBreak).length;
    return res(title('Team load report'), '-# ' + E('stats') + ' Current shift window · ' + (st.burnout.windowHours || 8) + 'h · limit ' + st.burnout.limit, {
      icon: E('stats'),
      fields: [
        ['Moderators tracked', String(rows.length), true],
        ['Over limit / on break', String(over), true],
        ['Load by moderator', trunc(lines, 1200), false],
      ],
    });
  }),

  C('status', 'Quick ModShift health overview', [], null, async (c) => {
    const st = stateOf(c);
    const d = db.g(c.g.id);
    const cov = M.coverageSummary(st);
    const due = M.dueEscalations(st, d.cases || []);
    return res(title('ModShift status'), null, {
      icon: E('lightning'),
      fields: [
        ['Enabled', st.enabled === false ? 'OFF' : 'ON', true],
        ['On duty', String(M.onDutyNow(st).length), true],
        ['Scheduled now', String(M.scheduledNow(st).length), true],
        ['Pending cases', String(M.pendingCases(d.cases || []).length), true],
        ['Coverage', cov.percent + '% · ' + cov.gaps.length + ' gap(s)', true],
        ['Escalations due', String(due.length), true],
        ['On-call', mention(st.onCall.primary) + (st.onCall.secondary ? ' / ' + mention(st.onCall.secondary) : ''), false],
        ['Breaks', Object.keys(st.breaks || {}).filter((id) => M.isOnBreak(st, id)).map(mention).join(', ') || 'None', false],
      ],
    });
  }),

  C('swap', 'Request a shift swap with another moderator', [
    U(true, 'member', 'Moderator to swap with'),
    S('slot', 'Slot or note to swap, e.g. "mon 18:00-22:00"', false, { max: 100 }),
  ], null, async (c) => {
    const st = stateOf(c);
    const target = c.u('member');
    if (!target || target.id === c.i.user.id) throw new UserError('Choose another moderator to swap with.');
    const entry = { id: st.counters.swap++, from: c.i.user.id, to: target.id, slot: String(c.s('slot') || 'next available slot').slice(0, 100), at: Date.now(), status: 'pending' };
    st.swaps.push(entry);
    if (st.swaps.length > 100) st.swaps = st.swaps.slice(-100);
    M.addAction(st, { userId: c.i.user.id, action: 'swap-request', note: entry.slot });
    save();
    const targetCh = st.settings.alertsChannel || st.channels.alerts;
    const channel = targetCh ? await c.g.channels.fetch(targetCh).catch(() => null) : c.ch;
    if (channel?.send) await channel.send({ content: mention(target.id) + ' **Shift swap requested** by ' + mention(c.i.user.id) + ' for `' + entry.slot + '` (request #' + entry.id + ').', allowedMentions: { users: [target.id] } }).catch(() => {});
    return res(title('Shift swap requested'), '**' + mention(c.i.user.id) + '** asked **' + mention(target.id) + '** to swap `' + entry.slot + '`. Request #' + entry.id + '.', { icon: E('schedule') });
  }),

  C('roster', 'List moderators, duty state, schedules and on-call', [], null, async (c) => {
    const st = stateOf(c);
    const rows = M.teamLoad(st, Date.now());
    const fields = rows.length ? rows.map((r) => [
      mention(r.userId),
      (r.onDuty ? E('sword') + ' On duty' : 'Off duty') + ' · ' + r.scheduled + ' slot(s)' + (r.onCall ? ' · ' + E('crown3') + ' on-call' : '') + (r.onBreak ? ' · ' + E('hp') + ' on break' : '') + ' · load ' + r.handled + '/' + r.limit,
      false,
    ]) : [['No moderators', 'Set schedules with /modshift schedule or go on duty with /modshift duty.', false]];
    return res(title('Moderator roster'), 'Timezone: **' + st.timezone + '** · on-call ' + mention(st.onCall.primary), { icon: E('sword'), fields });
  }),

  C('watchlist', 'Manage the handover watchlist of repeat users', [
    S('action', 'add, remove or list', true, { choices: ['add', 'remove', 'list'] }),
    U(false, 'member', 'Member to watch'),
    S('reason', 'Why this member is being watched', false, { max: 200 }),
  ], null, async (c) => {
    const st = stateOf(c);
    const action = String(c.s('action') || 'list').toLowerCase();
    if (action === 'add') {
      const m = c.u('member'); if (!m) throw new UserError('Member is required');
      const w = M.addWatch(st, m.id, c.s('reason'), c.i.user.id);
      save();
      return res(title('Watchlist updated'), 'Added ' + mention(w.userId) + ' — ' + w.reason, { icon: E('alertani') });
    }
    if (action === 'remove') {
      const m = c.u('member'); if (!m) throw new UserError('Member is required');
      const ok = M.removeWatch(st, m.id); save();
      return res(title(ok ? 'Removed from watchlist' : 'Not on watchlist'), ok ? 'Removed ' + mention(m.id) + '.' : mention(m.id) + ' is not on the watchlist.', { icon: E('check') });
    }
    const list = st.watchlist || [];
    return res(title('Handover watchlist'), list.length ? list.map((w) => mention(w.userId) + ' — ' + trunc(w.reason, 100) + ' · by ' + mention(w.by) + ' · ' + fmtTs(w.at)).join('\n') : 'Watchlist is empty.', { icon: E('alertani') });
  }),

  C('assign', 'Assign a case to an available on-duty moderator', [
    I('case', 'Case ID to assign', false, 1, 2147483647),
    U(false, 'member', 'Force a specific moderator'),
    S('note', 'Assignment note', false, { max: 200 }),
  ], null, async (c) => {
    const st = stateOf(c);
    const d = db.g(c.g.id);
    const forced = c.u('member');
    const caseId = c.n('case') || null;
    const kase = caseId ? (d.cases || []).find((x) => x.id === caseId) : null;
    let chosen = forced?.id || null;
    let reason = forced ? 'manually selected' : '';
    if (!chosen) {
      const onDuty = M.onDutyNow(st).map((x) => x.id);
      const scheduled = M.scheduledNow(st).map((x) => x.id);
      const pool = [...new Set([...onDuty, ...scheduled])];
      const eligible = pool.filter((id) => !M.isOnBreak(st, id) && !M.burnoutStatus(st, id).overLimit)
        .sort((a, b) => M.burnoutStatus(st, a).handled - M.burnoutStatus(st, b).handled);
      chosen = eligible[0] || null;
      reason = chosen ? 'lowest current load among on-duty/scheduled mods' : '';
    }
    if (!chosen) throw new UserError('No available moderator', 'Nobody is on duty or scheduled, or everyone is on break / over limit. Set duty with /modshift duty action:on.');
    const burnout = M.burnoutStatus(st, chosen);
    if (M.isOnBreak(st, chosen)) throw new UserError('That moderator is on break', 'Pick someone else or wait until their break ends.');
    const track = M.trackHandled(st, chosen, 'case');
    M.addAction(st, { userId: chosen, action: 'assigned', caseId, note: c.s('note') || (kase ? kase.type : '') });
    save();
    return res(title('Case assigned'), 'Assigned ' + (caseId ? 'case **#' + caseId + '**' : 'the new assignment') + ' to **' + mention(chosen) + '** (' + reason + ').', {
      icon: E('sword'),
      fields: [
        ['Moderator load', track.counts.handled + ' / ' + track.limit + ' this shift', true],
        ['Break mode', M.isOnBreak(st, chosen) ? 'On' : 'Off', true],
        ['Burnout warning', track.overLimit ? E('alertani') + ' Over limit — rotate or break soon.' : E('check') + ' Within limit.', false],
        ['Note', c.s('note') || '—', false],
      ],
    });
  }),

  C('help', 'Show the ModShift command guide', [], null, async (c) => {
    const st = stateOf(c);
    return res(title('ModShift guide'), [
      '**' + E('sword') + ' Duty** — `/modshift duty action:on duration:4h` marks you available; `status` shows coverage now.',
      '**' + E('schedule') + ' Schedule** — `/modshift schedule action:set slot:"mon-fri 09:00-17:00" timezone:Asia/Kolkata` sets weekly availability.',
      '**' + E('hyper') + ' Handover** — `/modshift handover` builds the briefing: pending cases, actions, watchlist, coverage, escalations.',
      '**' + E('stats') + ' Coverage** — `/modshift coverage` shows the weekly map and warns about uncovered hours.',
      '**' + E('alertani') + ' Escalation / SOS** — `/modshift escalate action:add after:60 role:senior`, `/modshift escalate action:run`, `/modshift sos case:12 reason:"..."`.',
      '**' + E('crown3') + ' On-call** — `/modshift on-call action:set member:@mod backup:@mod2 hours:24` rotates coverage.',
      '**' + E('hp') + ' Burnout guard** — `/modshift break action:on duration:30m` pauses assignments; `/modshift load` shows the team report.',
      '**' + E('infinity') + ' Decisions** — `/modshift decisions action:add case:12 note:"why"`; search recent notes or similar past cases.',
      '**' + E('lightning') + ' Report & settings** — `/modshift report`, `/modshift settings`, `/modshift setup`, `/modshift roster`, `/modshift status`.',
      'Shortcuts: `!ms`, `!msh`, `!duty`, `!handover`, `!coverage`, `!sos`, `!modbreak`, `!modreport`.',
    ].join('\n'), { icon: E('help'), fields: [['Server timezone', st.timezone, true], ['Commands', String(commands.length), true]] });
  }),
];

function itemRoleId(st, role) {
  if (role === 'admin') return st.settings.adminRole || st.roles.admin || null;
  if (role === 'senior') return st.settings.seniorRole || st.roles.senior || null;
  return null;
}

async function onButton(i) {
  const parts = String(i.customId || '').split(':');
  const action = parts[1];
  const { UserError, res } = require('../lib/util');
  const ui = require('../lib/ui');
  try {
    if (action === 'secondopinion') {
      const requester = parts[2];
      await i.reply({ content: E('sword') + ' ' + (requester ? '<@' + requester + '> ' : '') + 'Second opinion acknowledged by <@' + i.user.id + '>.', flags: ui.EPH, allowedMentions: { users: requester ? [requester] : [] } });
      return;
    }
    if (!i.guild) return;
    const fake = { i, g: i.guild, ch: i.channel, s: (n) => i.options?.getString?.(n) ?? null, u: (n) => i.options?.getUser?.(n) ?? null, n: (n) => i.options?.getInteger?.(n) ?? null };
    if (action === 'handover') {
      const st = M.ensureState(db.g(i.guildId));
      const brief = M.handoverBriefing(st, db.g(i.guildId).cases || {});
      st.lastHandoverAt = Date.now(); save();
      const payload = cv2.ephemeralMessage([
        cv2.text('# ' + E('hyper') + ' Handover briefing\n-# ' + mention(brief.onCall.primary) + ' on-call · coverage ' + brief.covered + '%'),
        cv2.separator(),
        cv2.text([
          '**Pending cases** · ' + (brief.pending.length ? brief.pending.slice(0, 8).map((x) => '#' + x.id).join(', ') : 'none'),
          '**Recent actions** · ' + brief.recentActions.length + '   **Watchlist** · ' + brief.watchlist.length,
          '**Coverage gaps** · ' + brief.gaps.length,
        ].join('\n')),
      ], 0x5b8cff);
      await i.reply(payload);
      return;
    }
    if (action === 'duty') {
      const st = M.ensureState(db.g(i.guildId));
      const on = M.onDutyNow(st);
      const sched = M.scheduledNow(st);
      const payload = cv2.ephemeralMessage([
        cv2.text('# ' + E('sword') + ' Duty status\n-# ' + st.timezone),
        cv2.separator(),
        cv2.text('**On duty now**\n' + (on.length ? on.map((x) => mention(x.id) + (x.until ? ' · until ' + fmtTs(x.until) : '')).join('\n') : 'Nobody is on duty right now.') + '\n\n**Scheduled now**\n' + (sched.length ? sched.map((x) => mention(x.id) + ' · ' + M.formatSlot(x.slot)).join('\n') : 'No active schedule slots.')),
      ], 0x5b8cff);
      await i.reply(payload);
      return;
    }
    if (action === 'coverage') {
      const st = M.ensureState(db.g(i.guildId));
      const cov = M.coverageSummary(st);
      const gapText = cov.gaps.length ? cov.gaps.slice(0, 8).map((g) => E('alertani') + ' ' + g.label).join('\n') : E('check') + ' No coverage gaps detected.';
      const payload = cv2.ephemeralMessage([
        cv2.text('# ' + E('stats') + ' Weekly coverage\n-# ' + progressBar(cov.percent) + ' **' + cov.percent + '%** · ' + cov.covered + '/' + cov.total + ' hours'),
        cv2.separator(),
        cv2.text(coverageGrid(cov.blocks, st.timezone)),
        cv2.separator(),
        cv2.text('**Gaps**\n' + gapText),
      ], 0x5b8cff);
      await i.reply(payload);
      return;
    }
    if (action === 'schedule') {
      const st = M.ensureState(db.g(i.guildId));
      const entries = Object.entries(st.slots || {}).filter(([, list]) => list?.length);
      const text = entries.length
        ? entries.slice(0, 10).map(([id, list]) => '**' + mention(id) + '** · ' + list.map((slot) => M.formatSlot(slot)).join(', ')).join('\n')
        : 'No schedules yet. Use `/modshift schedule action:set slot:"mon 18:00-22:00"`.';
      const payload = cv2.ephemeralMessage([
        cv2.text('# ' + E('schedule') + ' Weekly schedules\n-# ' + entries.length + ' moderator(s) with availability'),
        cv2.separator(),
        cv2.text(text),
      ], 0x5b8cff);
      await i.reply(payload);
      return;
    }
    if (action === 'help') {
      const payload = cv2.ephemeralMessage([
        cv2.text('# ' + E('help') + ' ModShift quick guide'),
        cv2.separator(),
        cv2.text('**Duty** · `/modshift duty action:on duration:4h`\n**Schedule** · `/modshift schedule action:set slot:"mon-fri 09:00-17:00"`\n**Handover** · `/modshift handover`\n**Coverage** · `/modshift coverage`\n**SOS** · `/modshift sos reason:"..."`\n**Break** · `/modshift break action:on duration:30m`\n**Report** · `/modshift report`'),
      ], 0x5b8cff);
      await i.reply(payload);
      return;
    }
    if (action === 'sos') {
      const st = M.ensureState(db.g(i.guildId));
      const target = st.onCall.primary || st.onCall.secondary;
      await i.reply({ content: E('alertani') + ' SOS opened. Run `/modshift sos reason:"..."` so ' + (target ? mention(target) : 'the senior team') + ' gets full context.', flags: ui.EPH });
      return;
    }
    if (action === 'refresh') {
      const payload = panelCard(fake);
      await i.update(payload);
      return;
    }
  } catch (e) {
    if (i.replied || i.deferred) await i.followUp({ content: '⚠️ ' + (e?.message || 'ModShift button failed'), flags: 64 }).catch(() => {});
    else await i.reply({ content: '⚠️ ' + (e?.message || 'ModShift button failed'), flags: 64 }).catch(() => {});
  }
}

module.exports = {
  name: 'modshift',
  description: 'Moderator duty shifts, handover, coverage, escalation, on-call, burnout guard and decision logs.',
  commands,
  onButton,
};

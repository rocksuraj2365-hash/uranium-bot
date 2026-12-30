// ModShift engine: moderator duty, schedules, handover, coverage, escalation,
// on-call rotation, burnout guard, decision log and weekly reports.
// Pure helpers are exported for tests; state lives under db.g(guildId).modshift.
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DAY_LABELS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const HOUR = 3600000;
const DAY = 24 * HOUR;

function defaultState() {
  return {
    enabled: true,
    timezone: 'UTC',
    settings: {
      onDutyRole: null, seniorRole: null, adminRole: null, modRole: null,
      alertsChannel: null, handoverChannel: null, coverageChannel: null, logChannel: null,
      autoDutyRole: false, escalationEnabled: true, burnoutGuard: true, reportEnabled: true,
      handoverOnDuty: true, reportDay: 1, reportChannel: null,
    },
    roles: { onDuty: null, senior: null, admin: null, mod: null },
    channels: { alerts: null, handover: null, coverage: null, log: null },
    slots: {},
    duty: {},
    onCall: { primary: null, secondary: null, rotation: [], since: 0, nextRotationAt: 0, intervalHours: 24 },
    breaks: {},
    decisions: [],
    escalation: { pendingAgeMin: 60, secondOpinionMin: 180, rules: [], fired: {} },
    burnout: { limit: 12, shiftLimit: 8, windowHours: 8, counts: {} },
    shifts: [],
    actions: [],
    watchlist: [],
    swaps: [],
    coverage: { lastCheckAt: 0, lastGaps: [] },
    counters: { decision: 1, rule: 1, shift: 1, action: 1, swap: 1 },
  };
}

function ensureState(guildRecord) {
  if (!guildRecord.modshift) guildRecord.modshift = defaultState();
  const s = guildRecord.modshift;
  const d = defaultState();
  for (const key of Object.keys(d)) {
    if (s[key] == null) s[key] = d[key];
    else if (d[key] && typeof d[key] === 'object' && !Array.isArray(d[key])) {
      for (const sub of Object.keys(d[key])) if (s[key][sub] === undefined) s[key][sub] = d[key][sub];
    }
  }
  s.roles = { ...d.roles, ...(s.roles || {}) };
  s.channels = { ...d.channels, ...(s.channels || {}) };
  s.settings = { ...d.settings, ...(s.settings || {}) };
  s.counters = { ...d.counters, ...(s.counters || {}) };
  s.burnout = { ...d.burnout, ...(s.burnout || {}) };
  s.escalation = { ...d.escalation, ...(s.escalation || {}) };
  s.onCall = { ...d.onCall, ...(s.onCall || {}) };
  return s;
}

function validTimezone(tz) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date()); return true; } catch { return false; }
}
function normalizeTimezone(tz, fallback = 'UTC') {
  const value = String(tz || '').trim();
  return value && validTimezone(value) ? value : fallback;
}
function localParts(now, tz = 'UTC') {
  const zone = normalizeTimezone(tz);
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(now));
  const get = (type) => parts.find((p) => p.type === type)?.value || '';
  const day = DAYS.indexOf(get('weekday').slice(0, 3).toLowerCase());
  const hour = Number(get('hour')) % 24;
  const minute = Number(get('minute'));
  return { day: day < 0 ? 0 : day, minutes: hour * 60 + minute, hour, minute };
}

function parseTime(value) {
  const m = /^(\d{1,2}):?(\d{2})$/.exec(String(value || '').trim());
  if (!m) throw new Error('Use a time like 18:00');
  const h = Number(m[1]), min = Number(m[2]);
  if (h === 24 && min === 0) return 1440;
  if (h < 0 || h > 23 || min < 0 || min > 59) throw new Error('Time must be between 00:00 and 24:00');
  return h * 60 + min;
}
function fmtTime(minutes) {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
}
function parseDay(token) {
  const t = String(token || '').trim().toLowerCase().slice(0, 3);
  const idx = DAYS.indexOf(t);
  if (idx < 0) throw new Error('Unknown day "' + token + '" (use mon, tue, wed, thu, fri, sat, sun)');
  return idx;
}
function parseSlot(text) {
  const raw = String(text || '').trim().toLowerCase();
  if (!raw) throw new Error('Slot is empty');
  const m = /^([a-z]+(?:\s*-\s*[a-z]+)?|daily|everyday|all)\s+(\d{1,2}:?\d{2})\s*-\s*(\d{1,2}:?\d{2})$/.exec(raw);
  if (!m) throw new Error('Use a slot like "mon 18:00-22:00" or "mon-fri 09:00-17:00"');
  let days;
  const d = m[1].replace(/\s+/g, '');
  if (['daily', 'everyday', 'all'].includes(d)) days = [0, 1, 2, 3, 4, 5, 6];
  else if (d.includes('-')) {
    const [a, b] = d.split('-').map(parseDay);
    days = []; let cur = a;
    for (let i = 0; i < 7; i += 1) { days.push(cur); if (cur === b) break; cur = (cur + 1) % 7; }
  } else days = [parseDay(d)];
  const start = parseTime(m[2]), end = parseTime(m[3]);
  if (start === end) throw new Error('Slot start and end must differ');
  return days.map((day) => ({ day, start, end }));
}
function slotCovers(slot, day, minutes) {
  const { start, end } = slot;
  if (start < end) return day === slot.day && minutes >= start && minutes < end;
  // Overnight slot: active late on its day and early the following day.
  return (day === slot.day && minutes >= start) || (((slot.day + 1) % 7) === day && minutes < end);
}
function formatSlot(slot) {
  return DAY_LABELS[slot.day].slice(0, 3) + ' ' + fmtTime(slot.start) + '–' + fmtTime(slot.end);
}
function userSlots(state, userId) { return state.slots[String(userId)] || []; }
function addSlot(state, userId, text, tz) {
  const parsed = parseSlot(text);
  const zone = normalizeTimezone(tz || state.timezone);
  const list = state.slots[String(userId)] ||= [];
  for (const slot of parsed) {
    if (!list.some((x) => x.day === slot.day && x.start === slot.start && x.end === slot.end && (x.tz || state.timezone) === zone)) {
      list.push({ ...slot, tz: zone, addedAt: Date.now() });
    }
  }
  return list;
}
function clearSlots(state, userId, dayToken) {
  const key = String(userId);
  if (!dayToken) { const n = (state.slots[key] || []).length; state.slots[key] = []; return n; }
  const day = parseDay(dayToken);
  const before = (state.slots[key] || []).length;
  state.slots[key] = (state.slots[key] || []).filter((s) => s.day !== day);
  return before - state.slots[key].length;
}

function isOnDuty(state, userId, now = Date.now()) {
  const d = state.duty[String(userId)];
  if (!d || !d.active) return false;
  if (d.until && d.until <= now) return false;
  return true;
}
function onDutyNow(state, now = Date.now()) {
  return Object.keys(state.duty).filter((id) => isOnDuty(state, id, now)).map((id) => ({ id, ...state.duty[id] }));
}
function setDuty(state, userId, active, opts = {}, now = Date.now()) {
  const key = String(userId);
  if (!active) {
    const prev = state.duty[key];
    if (prev) { prev.active = false; prev.endedAt = now; }
    return { active: false, since: prev?.since || now };
  }
  const until = opts.until && opts.until > now ? opts.until : null;
  state.duty[key] = { active: true, since: now, until, note: String(opts.note || '').slice(0, 200), tz: normalizeTimezone(opts.tz || state.timezone), startedAt: now };
  return state.duty[key];
}
function isOnBreak(state, userId, now = Date.now()) {
  const b = state.breaks[String(userId)];
  if (!b || !b.active) return false;
  if (b.until && b.until <= now) return false;
  return true;
}
function startBreak(state, userId, opts = {}, now = Date.now()) {
  const until = opts.until && opts.until > now ? opts.until : null;
  state.breaks[String(userId)] = { active: true, since: now, until, reason: String(opts.reason || 'Break').slice(0, 200) };
  return state.breaks[String(userId)];
}
function endBreak(state, userId) {
  const key = String(userId);
  const had = !!state.breaks[key]?.active;
  if (state.breaks[key]) { state.breaks[key].active = false; state.breaks[key].endedAt = Date.now(); }
  return had;
}

function scheduledNow(state, now = Date.now()) {
  const out = [];
  for (const [userId, slots] of Object.entries(state.slots || {})) {
    for (const slot of slots || []) {
      const zone = slot.tz || state.timezone;
      const p = localParts(now, zone);
      if (slotCovers(slot, p.day, p.minutes)) { out.push({ id: userId, slot, local: p }); break; }
    }
  }
  return out;
}
function coverageBlocks(state, tz) {
  const zone = normalizeTimezone(tz || state.timezone);
  const blocks = [];
  for (let day = 0; day < 7; day += 1) {
    for (let hour = 0; hour < 24; hour += 1) {
      const covered = Object.values(state.slots || {}).some((slots) => (slots || []).some((slot) => {
        if ((slot.tz || state.timezone) !== zone) return false;
        return slotCovers(slot, day, hour * 60 + 30);
      }));
      blocks.push({ day, hour, covered });
    }
  }
  return blocks;
}
function findCoverageGaps(state, tz) {
  const blocks = coverageBlocks(state, tz);
  const gaps = [];
  for (let day = 0; day < 7; day += 1) {
    let start = null;
    for (let hour = 0; hour <= 24; hour += 1) {
      const covered = hour < 24 ? blocks[day * 24 + hour].covered : true;
      if (!covered && start == null) start = hour;
      if (covered && start != null) { gaps.push({ day, startMin: start * 60, endMin: hour * 60, label: DAY_LABELS[day].slice(0, 3) + ' ' + fmtTime(start * 60) + '–' + (hour >= 24 ? '24:00' : fmtTime(hour * 60)) }); start = null; }
    }
  }
  return gaps;
}
function coverageSummary(state, tz) {
  const blocks = coverageBlocks(state, tz);
  const total = blocks.length, covered = blocks.filter((b) => b.covered).length;
  return { total, covered, percent: Math.round((covered / total) * 100), gaps: findCoverageGaps(state, tz), blocks };
}

function pendingCases(cases, now = Date.now()) {
  return (cases || []).filter((x) => {
    if (!x || x.closed || x.resolved) return false;
    if (['unban', 'untimeout', 'unmute', 'unwarn', 'case-delete'].includes(x.type)) return false;
    if (x.status === 'open' || x.status === 'pending') return true;
    return !x.status && now - Number(x.at || 0) <= DAY;
  }).sort((a, b) => Number(a.at || 0) - Number(b.at || 0));
}
function ruleLabel(rule) {
  return 'after ' + rule.afterMinutes + 'm → ' + rule.role;
}
function addEscalationRule(state, { afterMinutes, role, label }) {
  const rule = { id: state.counters.rule++, afterMinutes: Math.max(1, Number(afterMinutes) || 60), role: ['senior', 'admin', 'oncall'].includes(role) ? role : 'senior', label: String(label || '').slice(0, 120), createdAt: Date.now() };
  state.escalation.rules.push(rule);
  state.escalation.rules.sort((a, b) => a.afterMinutes - b.afterMinutes);
  return rule;
}
function removeEscalationRule(state, id) {
  const before = state.escalation.rules.length;
  state.escalation.rules = state.escalation.rules.filter((r) => r.id !== Number(id));
  return before !== state.escalation.rules.length;
}
function dueEscalations(state, cases, now = Date.now()) {
  const rules = state.escalation.rules?.length ? state.escalation.rules : [{ id: 0, afterMinutes: state.escalation.pendingAgeMin || 60, role: 'senior', label: 'default pending case age' }];
  const due = [];
  for (const item of pendingCases(cases, now)) {
    const ageMin = Math.floor((now - Number(item.at || now)) / 60000);
    const rule = rules.find((r) => ageMin >= r.afterMinutes);
    if (!rule) continue;
    const fired = state.escalation.fired[item.id];
    if (fired && fired.ruleId === rule.id && now - fired.at < 6 * HOUR) continue;
    due.push({ case: item, rule, ageMin });
  }
  return due;
}
function markEscalated(state, caseId, rule, now = Date.now()) {
  state.escalation.fired[caseId] = { ruleId: rule.id, at: now, role: rule.role };
}

function rotateOnCall(state, now = Date.now()) {
  const oc = state.onCall;
  if (!oc.rotation?.length) return { rotated: false, primary: oc.primary, secondary: oc.secondary };
  if (!oc.primary) { oc.primary = oc.rotation[0]; oc.secondary = oc.rotation[1] || null; oc.since = now; oc.nextRotationAt = now + (oc.intervalHours || 24) * HOUR; return { rotated: true, primary: oc.primary, secondary: oc.secondary }; }
  if (oc.nextRotationAt && now >= oc.nextRotationAt) {
    const idx = Math.max(0, oc.rotation.indexOf(oc.primary));
    oc.secondary = oc.primary;
    oc.primary = oc.rotation[(idx + 1) % oc.rotation.length];
    oc.since = now; oc.nextRotationAt = now + (oc.intervalHours || 24) * HOUR;
    return { rotated: true, primary: oc.primary, secondary: oc.secondary };
  }
  return { rotated: false, primary: oc.primary, secondary: oc.secondary };
}
function setOnCall(state, primary, secondary, now = Date.now()) {
  state.onCall.primary = primary || null;
  if (secondary !== undefined) state.onCall.secondary = secondary || null;
  state.onCall.since = now;
  state.onCall.nextRotationAt = now + (state.onCall.intervalHours || 24) * HOUR;
  return state.onCall;
}

function trackHandled(state, userId, kind = 'case', now = Date.now()) {
  const key = String(userId);
  const cfg = state.burnout;
  const counts = state.burnout.counts[key] ||= { handled: 0, cases: 0, shiftStart: now, lastAt: now };
  if (!counts.shiftStart || now - counts.shiftStart > (cfg.windowHours || 8) * HOUR) { counts.handled = 0; counts.cases = 0; counts.shiftStart = now; }
  counts.handled += 1;
  if (kind === 'case') counts.cases += 1;
  counts.lastAt = now;
  const limit = cfg.limit || 12;
  return { counts, overLimit: counts.handled > limit, remaining: Math.max(0, limit - counts.handled), limit };
}
function burnoutStatus(state, userId, now = Date.now()) {
  const cfg = state.burnout;
  const key = String(userId);
  let counts = state.burnout.counts[key];
  if (counts && counts.shiftStart && now - counts.shiftStart > (cfg.windowHours || 8) * HOUR) {
    counts = { handled: 0, cases: 0, shiftStart: now, lastAt: counts.lastAt };
  }
  const handled = counts?.handled || 0;
  const limit = cfg.limit || 12;
  const shiftLimit = cfg.shiftLimit || 8;
  return {
    userId: key, handled, cases: counts?.cases || 0, limit, shiftLimit,
    overLimit: handled >= limit, overShift: handled >= shiftLimit,
    remaining: Math.max(0, limit - handled), onBreak: isOnBreak(state, key, now),
    shiftStart: counts?.shiftStart || null,
  };
}
function teamLoad(state, now = Date.now()) {
  const ids = new Set([...Object.keys(state.burnout.counts || {}), ...Object.keys(state.duty || {}), ...Object.keys(state.slots || {})]);
  return [...ids].map((id) => ({
    ...burnoutStatus(state, id, now),
    onDuty: isOnDuty(state, id, now),
    scheduled: (state.slots[id] || []).length,
    onCall: state.onCall.primary === id || state.onCall.secondary === id,
  })).sort((a, b) => b.handled - a.handled);
}

function addDecision(state, { caseId, userId, note, tags }, now = Date.now()) {
  const entry = {
    id: state.counters.decision++, caseId: caseId == null ? null : Number(caseId),
    userId: String(userId), note: String(note || '').slice(0, 500),
    tags: String(tags || '').split(/[,\s]+/).filter(Boolean).slice(0, 8), at: now,
  };
  state.decisions.push(entry);
  if (state.decisions.length > 500) state.decisions = state.decisions.slice(-500);
  return entry;
}
function searchDecisions(state, query, limit = 10) {
  const q = String(query || '').trim().toLowerCase();
  const list = [...(state.decisions || [])].sort((a, b) => b.at - a.at);
  if (!q) return list.slice(0, limit);
  return list.filter((d) => [d.note, String(d.caseId || ''), d.tags.join(' '), d.userId].join(' ').toLowerCase().includes(q)).slice(0, limit);
}
function similarDecisions(state, caseLike, limit = 3) {
  const text = typeof caseLike === 'string' ? caseLike : [caseLike?.type, caseLike?.reason].filter(Boolean).join(' ');
  const words = String(text).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4);
  if (!words.length) return [];
  return [...(state.decisions || [])].map((d) => {
    const hay = (d.note + ' ' + d.tags.join(' ')).toLowerCase();
    const score = words.reduce((n, w) => n + (hay.includes(w) ? 1 : 0), 0);
    return { d, score };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score || b.d.at - a.d.at).slice(0, limit).map((x) => x.d);
}
function addAction(state, { userId, action, caseId, note }, now = Date.now()) {
  const entry = { id: state.counters.action++, userId: String(userId), action: String(action || '').slice(0, 80), caseId: caseId == null ? null : Number(caseId), note: String(note || '').slice(0, 200), at: now };
  state.actions.push(entry);
  if (state.actions.length > 1000) state.actions = state.actions.slice(-1000);
  return entry;
}
function addWatch(state, userId, reason, by, now = Date.now()) {
  const key = String(userId);
  const existing = state.watchlist.find((w) => w.userId === key);
  if (existing) { existing.reason = String(reason || existing.reason).slice(0, 200); existing.by = String(by); existing.at = now; return existing; }
  const entry = { userId: key, reason: String(reason || 'Watchlist').slice(0, 200), by: String(by), at: now };
  state.watchlist.push(entry);
  return entry;
}
function removeWatch(state, userId) {
  const before = state.watchlist.length;
  state.watchlist = state.watchlist.filter((w) => w.userId !== String(userId));
  return before !== state.watchlist.length;
}

function handoverBriefing(state, cases, opts = {}, now = Date.now()) {
  const since = opts.since || state.lastHandoverAt || (now - 12 * HOUR);
  const pending = pendingCases(cases, now);
  const recentActions = (state.actions || []).filter((a) => a.at >= since).slice(-12).reverse();
  const recentDecisions = (state.decisions || []).filter((d) => d.at >= since).slice(-8).reverse();
  const overdue = dueEscalations(state, cases, now);
  const watch = [...(state.watchlist || [])];
  const repeatUsers = new Map();
  for (const c of cases || []) if (c.at >= now - 7 * DAY) repeatUsers.set(String(c.userId), (repeatUsers.get(String(c.userId)) || 0) + 1);
  const repeat = [...repeatUsers.entries()].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([userId, count]) => ({ userId, count }));
  return {
    generatedAt: now, since, pending, recentActions, recentDecisions, overdue, watchlist: watch, repeatUsers: repeat,
    onDuty: onDutyNow(state, now), onCall: state.onCall, gaps: findCoverageGaps(state), breaks: Object.keys(state.breaks || {}).filter((id) => isOnBreak(state, id, now)),
    covered: coverageSummary(state).percent,
  };
}

function weeklyReport(state, cases, now = Date.now(), days = 7) {
  const start = now - days * DAY;
  const inWindow = (cases || []).filter((c) => Number(c.at || 0) >= start);
  const perMod = new Map();
  for (const c of inWindow) {
    const id = String(c.modId || 'unknown');
    const row = perMod.get(id) || { userId: id, cases: 0, actions: 0, decisions: 0, responseSamples: [] };
    row.cases += 1;
    if (Number.isFinite(Number(c.firstResponseMs))) row.responseSamples.push(Number(c.firstResponseMs));
    perMod.set(id, row);
  }
  for (const a of state.actions || []) if (a.at >= start) { const row = perMod.get(a.userId) || { userId: a.userId, cases: 0, actions: 0, decisions: 0, responseSamples: [] }; row.actions += 1; perMod.set(a.userId, row); }
  for (const d of state.decisions || []) if (d.at >= start) { const row = perMod.get(d.userId) || { userId: d.userId, cases: 0, actions: 0, decisions: 0, responseSamples: [] }; row.decisions += 1; perMod.set(d.userId, row); }
  const mods = [...perMod.values()].map((row) => ({
    ...row,
    avgResponseMs: row.responseSamples.length ? Math.round(row.responseSamples.reduce((a, b) => a + b, 0) / row.responseSamples.length) : null,
    load: burnoutStatus(state, row.userId, now).handled,
  })).sort((a, b) => b.cases - a.cases);
  const coverage = coverageSummary(state);
  const escalations = Object.entries(state.escalation.fired || {}).filter(([, v]) => v.at >= start);
  const overdue = dueEscalations(state, cases, now);
  const breaks = (state.shifts || []).filter((s) => s.at >= start && s.type === 'break').length;
  return {
    from: start, to: now, days, totalCases: inWindow.length, mods, coverage,
    gaps: coverage.gaps, escalationCount: escalations.length, overdueCount: overdue.length,
    decisions: (state.decisions || []).filter((d) => d.at >= start).length,
    dutySessions: Object.values(state.duty || {}).filter((d) => d.since >= start || (d.active && !d.until)).length,
    breaks,
  };
}

function parseDurationMinutes(value, fallback = 60) {
  if (value == null || value === '') return fallback;
  if (typeof value === 'number') return value;
  const s = String(value).trim().toLowerCase();
  if (/^\d+$/.test(s)) return Number(s);
  const m = /^(\d+)\s*(m|h|d)$/.exec(s);
  if (!m) throw new Error('Use a duration like 30m, 2h or 1d');
  return Number(m[1]) * ({ m: 1, h: 60, d: 1440 })[m[2]];
}

function settingSnapshot(state) {
  const s = state.settings;
  return {
    enabled: state.enabled !== false,
    timezone: state.timezone,
    onDutyRole: s.onDutyRole || state.roles.onDuty,
    seniorRole: s.seniorRole || state.roles.senior,
    adminRole: s.adminRole || state.roles.admin,
    alertsChannel: s.alertsChannel || state.channels.alerts,
    handoverChannel: s.handoverChannel || state.channels.handover,
    coverageChannel: s.coverageChannel || state.channels.coverage,
    autoDutyRole: !!s.autoDutyRole,
    escalationEnabled: s.escalationEnabled !== false,
    burnoutGuard: s.burnoutGuard !== false,
    reportEnabled: s.reportEnabled !== false,
    pendingAgeMin: state.escalation.pendingAgeMin,
    burnoutLimit: state.burnout.limit,
    burnoutShiftLimit: state.burnout.shiftLimit,
    burnoutWindowHours: state.burnout.windowHours,
    reportDay: s.reportDay,
  };
}
function applySetting(state, key, value) {
  const s = state.settings;
  const k = String(key || '').toLowerCase();
  const truthy = /^(on|true|yes|1|enabled)$/i.test(String(value));
  const falsy = /^(off|false|no|0|disabled)$/i.test(String(value));
  const bool = (v) => truthy || falsy ? truthy : null;
  if (k === 'timezone') { if (!validTimezone(String(value))) throw new Error('Unknown timezone. Use an IANA zone like Asia/Kolkata or UTC.'); state.timezone = String(value); return state.timezone; }
  if (k === 'ondutyrole') { s.onDutyRole = state.roles.onDuty = String(value || '').replace(/[^\d]/g, '') || null; return s.onDutyRole; }
  if (k === 'seniorrole') { s.seniorRole = state.roles.senior = String(value || '').replace(/[^\d]/g, '') || null; return s.seniorRole; }
  if (k === 'adminrole') { s.adminRole = state.roles.admin = String(value || '').replace(/[^\d]/g, '') || null; return s.adminRole; }
  if (k === 'alertschannel') { s.alertsChannel = state.channels.alerts = String(value || '').replace(/[^\d]/g, '') || null; return s.alertsChannel; }
  if (k === 'handoverchannel') { s.handoverChannel = state.channels.handover = String(value || '').replace(/[^\d]/g, '') || null; return s.handoverChannel; }
  if (k === 'coveragechannel') { s.coverageChannel = state.channels.coverage = String(value || '').replace(/[^\d]/g, '') || null; return s.coverageChannel; }
  if (['autodutyrole', 'escalationenabled', 'burnoutguard', 'reportenabled'].includes(k)) {
    const b = bool(value); if (b == null) throw new Error('Value must be on/off');
    s[{ autodutyrole: 'autoDutyRole', escalationenabled: 'escalationEnabled', burnoutguard: 'burnoutGuard', reportenabled: 'reportEnabled' }[k]] = b; return b;
  }
  if (k === 'pendingagemin') { state.escalation.pendingAgeMin = Math.max(1, Number(value) || 60); return state.escalation.pendingAgeMin; }
  if (k === 'burnoutlimit') { state.burnout.limit = Math.max(1, Number(value) || 12); return state.burnout.limit; }
  if (k === 'burnoutshiftlimit') { state.burnout.shiftLimit = Math.max(1, Number(value) || 8); return state.burnout.shiftLimit; }
  if (k === 'burnoutwindowhours') { state.burnout.windowHours = Math.max(1, Number(value) || 8); return state.burnout.windowHours; }
  if (k === 'reportday') { s.reportDay = Math.max(0, Math.min(6, Number(value) || 1)); return s.reportDay; }
  throw new Error('Unknown setting "' + key + '". Try timezone, onDutyRole, seniorRole, adminRole, alertsChannel, handoverChannel, coverageChannel, autoDutyRole, escalationEnabled, burnoutGuard, reportEnabled, pendingAgeMin, burnoutLimit, burnoutShiftLimit, burnoutWindowHours, reportDay.');
}

module.exports = {
  DAYS, DAY_LABELS, HOUR, DAY, defaultState, ensureState, validTimezone, normalizeTimezone, localParts,
  parseTime, fmtTime, parseDay, parseSlot, slotCovers, formatSlot, userSlots, addSlot, clearSlots,
  isOnDuty, onDutyNow, setDuty, isOnBreak, startBreak, endBreak, scheduledNow,
  coverageBlocks, findCoverageGaps, coverageSummary,
  pendingCases, addEscalationRule, removeEscalationRule, dueEscalations, markEscalated, ruleLabel,
  rotateOnCall, setOnCall,
  trackHandled, burnoutStatus, teamLoad,
  addDecision, searchDecisions, similarDecisions, addAction, addWatch, removeWatch,
  handoverBriefing, weeklyReport, parseDurationMinutes, settingSnapshot, applySetting,
};

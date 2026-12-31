/* Uranium Owner Admin — live stats, payments, servers, flags, broadcast, activity. */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const fmt = (n) => Number(n || 0).toLocaleString();
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const dur = (s) => { s = Math.floor(s || 0); const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60); return d ? d + 'd ' + h + 'h' : h ? h + 'h ' + m + 'm' : m + 'm'; };
  const state = { stats: null, payments: [], flags: { maintenance: false, musicEnabled: true, maintenanceMessage: '' }, activity: [], timer: null, busy: false };
  let toastTimer = null;
  function toast(msg, err) { const t = $('toast'); t.textContent = msg; t.className = 'toast show' + (err ? ' err' : ''); clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = 'toast'; }, 3200); }
  function showError(msg) { const e = $('error'); if (!msg) { e.style.display = 'none'; return; } e.textContent = msg; e.style.display = 'block'; }
  async function api(url, opts) {
    const r = await fetch(url, Object.assign({ credentials: 'same-origin', cache: 'no-store' }, opts || {}));
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(d.error || ('Request failed (' + r.status + ')')); e.status = r.status; throw e; }
    return d;
  }
  function bump(id, value) { const el = $(id); if (!el) return; if (el.textContent !== String(value)) { el.textContent = value; el.closest('.stat')?.classList.remove('pulse'); void el.offsetWidth; el.closest('.stat')?.classList.add('pulse'); } }

  async function loadStats() {
    const d = await api('/api/admin/stats');
    state.stats = d; state.flags = d.flags || state.flags;
    bump('guilds', fmt(d.guildCount)); bump('members', fmt(d.memberTotal)); bump('cases', fmt(d.caseCount)); bump('warns', fmt(d.warnCount));
    bump('ping', d.pingMs == null ? '—' : Math.round(d.pingMs) + ' ms'); bump('uptime', dur(d.uptimeSeconds)); bump('memory', (d.memoryMb || 0) + ' MB');
    bump('storage', d.storage ? String(d.storage.mode || 'sqlite').toUpperCase() : '—');
    const bot = $('bot'); bot.textContent = d.ready ? '● Bot online' : '● Bot offline'; bot.classList.toggle('down', !d.ready);
    const mp = $('maintenancePill'); mp.textContent = 'Maintenance: ' + (state.flags.maintenance ? 'ON' : 'off'); mp.className = 'pill' + (state.flags.maintenance ? ' warn' : '');
    const mu = $('musicPill'); mu.textContent = 'Music: ' + (state.flags.musicEnabled === false ? 'disabled' : 'enabled'); mu.className = 'pill' + (state.flags.musicEnabled === false ? ' down' : '');
    syncFlagInputs(); renderGuilds();
  }
  function syncFlagInputs() {
    if (document.activeElement && ['flagMessage'].includes(document.activeElement.id)) return;
    $('flagMaintenance').checked = !!state.flags.maintenance; $('flagMusic').checked = state.flags.musicEnabled !== false;
    if (!$('flagMessage').value) $('flagMessage').value = state.flags.maintenanceMessage || '';
  }
  function renderGuilds() {
    const rows = $('rows'); const q = ($('guildSearch').value || '').trim().toLowerCase();
    const servers = ((state.stats && state.stats.servers) || []).filter((g) => !q || (g.name + ' ' + g.id).toLowerCase().includes(q));
    rows.replaceChildren();
    if (!servers.length) { rows.innerHTML = '<tr><td colspan="5">No servers match.</td></tr>'; return; }
    servers.forEach((g) => {
      const tr = document.createElement('tr');
      tr.innerHTML = '<td><b>' + esc(g.name) + '</b><small>' + esc(g.id) + '</small></td><td>' + fmt(g.memberCount) + '</td><td>' + (g.createdAt ? new Date(g.createdAt).toLocaleDateString() : '—') + '</td><td>' + fmt(g.caseCount) + ' / ' + fmt(g.warnCount) + '</td>';
      const act = document.createElement('td'); act.style.whiteSpace = 'nowrap';
      const open = document.createElement('a'); open.className = 'action sm'; open.href = '/dashboard'; open.textContent = 'Settings'; open.title = 'Open dashboard settings';
      const copy = document.createElement('button'); copy.className = 'action sm'; copy.type = 'button'; copy.textContent = 'Copy ID'; copy.style.marginLeft = '6px';
      copy.addEventListener('click', async () => { try { await navigator.clipboard.writeText(g.id); copy.textContent = 'Copied'; setTimeout(() => { copy.textContent = 'Copy ID'; }, 1200); } catch { toast('Copy failed', true); } });
      const leave = document.createElement('button'); leave.className = 'action sm danger'; leave.type = 'button'; leave.textContent = 'Leave'; leave.style.marginLeft = '6px';
      leave.addEventListener('click', async () => { if (!confirm('Make Uranium leave "' + g.name + '"? This cannot be undone from here.')) return; try { leave.disabled = true; await api('/api/admin/guilds/' + g.id + '/leave', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); toast('Left ' + g.name); await refreshAll(); } catch (e) { toast(e.message, true); leave.disabled = false; } });
      act.append(open, copy, leave); tr.append(act); rows.append(tr);
    });
  }
  async function loadPayments() {
    const d = await api('/api/admin/payments');
    state.payments = d.orders || []; $('autoVerify').textContent = d.auto_verification ? 'enabled' : 'not configured (manual UTR approval)';
    renderPayments();
  }
  function renderPayments() {
    const body = $('payRows'); const f = $('payFilter').value; const q = ($('paySearch').value || '').trim().toLowerCase();
    const list = state.payments.filter((o) => (f === 'all' || o.status === f) && (!q || [o.id, o.utr, o.plan, o.plan_name, String(o.amount_inr)].join(' ').toLowerCase().includes(q)));
    $('payCount').textContent = state.payments.filter((o) => o.status === 'awaiting_verification').length + ' awaiting · ' + state.payments.length + ' total';
    body.replaceChildren();
    if (!list.length) { body.innerHTML = '<tr><td colspan="7">No payment orders match.</td></tr>'; return; }
    list.forEach((o) => {
      const tr = document.createElement('tr');
      const who = document.createElement('td'); who.innerHTML = '<b>' + esc(o.plan_name || o.plan) + '</b><small>User ' + esc(o.user_id || o.userId || '—') + (o.guild_id ? ' · Server ' + esc(o.guild_id) : ' · Account') + '</small>';
      const idc = document.createElement('td'); idc.innerHTML = '<b>' + esc(o.id) + '</b><small>' + new Date(o.created_at).toLocaleString() + '</small>';
      const plan = document.createElement('td'); plan.textContent = o.plan;
      const amt = document.createElement('td'); amt.textContent = '₹' + o.amount_inr;
      const utr = document.createElement('td'); utr.textContent = o.utr || '—';
      const st = document.createElement('td'); st.innerHTML = '<span class="chip ' + esc(o.status) + '">' + esc(o.status) + '</span>';
      const act = document.createElement('td'); act.style.whiteSpace = 'nowrap';
      if (o.status !== 'verified' && o.status !== 'rejected') {
        const v = document.createElement('button'); v.className = 'action sm ok'; v.type = 'button'; v.textContent = 'Verify';
        v.addEventListener('click', () => actOn(o, 'verify', v)); act.append(v);
      }
      if (o.status !== 'verified' && o.status !== 'rejected') {
        const r = document.createElement('button'); r.className = 'action sm danger'; r.type = 'button'; r.textContent = 'Reject'; r.style.marginLeft = '6px';
        r.addEventListener('click', () => actOn(o, 'reject', r)); act.append(r);
      }
      if (!act.children.length) act.innerHTML = '<span class="muted" style="font-size:.75rem">' + (o.status === 'verified' ? 'Granted' + (o.verified_at ? ' · ' + new Date(o.verified_at).toLocaleDateString() : '') : 'Closed') + '</span>';
      tr.append(idc, who, plan, amt, utr, st, act); body.append(tr);
    });
  }
  async function actOn(o, action, btn) {
    if (action === 'reject' && !confirm('Reject order ' + o.id + '? Any granted entitlement will be revoked.')) return;
    if (action === 'verify' && !confirm('Verify order ' + o.id + ' (₹' + o.amount_inr + ') and grant access now?')) return;
    btn.disabled = true; const old = btn.textContent; btn.textContent = '…';
    try {
      await api('/api/admin/payments/' + encodeURIComponent(o.id) + '/' + action, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ note: action === 'reject' ? 'Rejected from admin panel' : 'Verified from admin panel' }) });
      toast(action === 'verify' ? 'Order verified — access granted' : 'Order rejected'); await Promise.all([loadPayments(), loadActivity()]);
    } catch (e) { toast(e.message, true); btn.disabled = false; btn.textContent = old; }
  }
  async function loadActivity() {
    try {
      const d = await api('/api/admin/activity'); state.activity = d.activity || [];
      if (d.flags) { state.flags = d.flags; syncFlagInputs(); }
      const box = $('activity'); box.replaceChildren();
      if (!state.activity.length) { box.innerHTML = '<div class="feed-item">No recent activity yet.</div>'; return; }
      state.activity.slice(0, 40).forEach((a) => {
        const item = document.createElement('div'); item.className = 'feed-item';
        item.innerHTML = '<time>' + new Date(a.at || Date.now()).toLocaleString() + '</time><div><span class="tag">' + esc(a.type || 'event') + '</span><div>' + esc(a.text || '') + '</div></div>';
        box.append(item);
      });
    } catch { /* keep old activity */ }
  }
  async function saveFlags() {
    const btn = $('saveFlags'); btn.disabled = true; $('flagsFeedback').textContent = 'Saving…';
    try {
      const d = await api('/api/admin/flags', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ maintenance: $('flagMaintenance').checked, musicEnabled: $('flagMusic').checked, maintenanceMessage: $('flagMessage').value }) });
      state.flags = d.flags || state.flags; $('flagsFeedback').textContent = 'Saved ✓'; toast('Feature flags saved'); await loadStats(); await loadActivity();
    } catch (e) { $('flagsFeedback').textContent = ''; toast(e.message, true); }
    finally { btn.disabled = false; setTimeout(() => { $('flagsFeedback').textContent = ''; }, 2500); }
  }
  async function sendBroadcast() {
    const message = $('bcMessage').value.trim(); const guildId = $('bcGuild').value.trim();
    if (!message) { toast('Write a message first', true); return; }
    if (!confirm('Send this announcement to ' + (guildId ? 'server ' + guildId : 'ALL servers') + '?')) return;
    const btn = $('sendBroadcast'); btn.disabled = true; btn.textContent = 'Sending…'; $('bcFeedback').textContent = '';
    try {
      const d = await api('/api/admin/broadcast', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message, guildId: guildId || null }) });
      $('bcFeedback').textContent = 'Sent ' + d.sent + '/' + d.total + (d.failed ? ' · ' + d.failed + ' failed' : '');
      toast('Broadcast sent to ' + d.sent + ' server(s)'); $('bcMessage').value = ''; await loadActivity();
    } catch (e) { toast(e.message, true); }
    finally { btn.disabled = false; btn.textContent = 'Send broadcast'; }
  }
  async function refreshAll() {
    if (state.busy) return; state.busy = true;
    try { await Promise.all([loadStats(), loadPayments()]); await loadActivity(); showError(''); }
    catch (e) {
      showError(e.message);
      if (e.status === 401 || e.status === 403) { clearInterval(state.timer); state.timer = null; }
    }
    finally { state.busy = false; $('refresh').disabled = false; }
  }
  async function boot() {
    $('refresh').disabled = true;
    try {
      const me = await fetch('/api/me', { cache: 'no-store' });
      if (!me.ok) throw new Error('Login expired. Sign in again.');
      const u = await me.json(); $('welcome').textContent = 'Signed in as ' + (u.username || 'owner') + ' • ' + u.id;
      await refreshAll();
    } catch (e) {
      showError(e.message);
      if (e.status === 401 || e.status === 403) { clearInterval(state.timer); state.timer = null; return; }
    }
    finally { $('refresh').disabled = false; }
    clearInterval(state.timer); state.timer = setInterval(() => { if (!document.hidden) refreshAll(); }, 8000);
  }
  $('refresh').addEventListener('click', refreshAll);
  $('payFilter').addEventListener('change', renderPayments); $('paySearch').addEventListener('input', renderPayments);
  $('guildSearch').addEventListener('input', renderGuilds);
  $('saveFlags').addEventListener('click', saveFlags); $('sendBroadcast').addEventListener('click', sendBroadcast);
  boot();
})();

/* Uranium Premium checkout: real orders, UPI QR, UTR submission and live status. */
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const state = { config: null, me: null, guilds: [], orders: [], entitlements: [], plan: null, order: null, poll: null, submitting: false, orderSeq: 0, configError: '' };
  const STATUS_TEXT = {
    pending: 'Waiting for payment…',
    awaiting_verification: 'UTR submitted — verification in progress',
    verified: 'Payment verified — access granted',
    rejected: 'Payment could not be verified',
    expired: 'Order expired',
  };

  function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  async function api(url, opts) {
    const r = await fetch(url, Object.assign({ credentials: 'same-origin', cache: 'no-store' }, opts || {}));
    const data = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(data.error || ('Request failed (' + r.status + ')')); e.status = r.status; throw e; }
    return data;
  }
  function toast(msg) { if (window.UraniumToast) window.UraniumToast(msg); }

  async function load() {
    state.configError = '';
    try { state.config = await api('/api/payment/config'); }
    catch (e) { state.config = { upi: {}, plans: [], gateway_enabled: false }; state.configError = e.message || 'Could not load payment configuration.'; }
    renderBanner(); renderPlans();
    try {
      const session = await api('/api/session');
      state.me = session.user || null;
      if (state.me) state.guilds = await api('/api/guilds');
    } catch { state.me = null; }
    if (state.me) await refreshOrders(); else renderOrders();
    if (state.plan) openCheckout(state.plan.id, true);
  }

  function renderBanner() {
    const box = $('#payModeBanner'); if (!box) return;
    const c = state.config || {}; const upiOk = c.upi && c.upi.configured;
    box.replaceChildren();
    const span = el('span');
    if (state.configError) { span.innerHTML = '<strong>Payment settings could not be loaded.</strong> Please refresh the page in a moment.'; box.className = 'premium-status'; }
    else if (!upiOk && !c.razorpay_enabled) { span.innerHTML = '<strong>Payments are temporarily unavailable.</strong> The payment UPI ID has not been configured on the server yet.'; box.className = 'premium-status'; }
    else if (c.auto_verification) { span.innerHTML = '<strong>Automatic verification is active.</strong> Pay via UPI below; verified gateway payments unlock access instantly. Manual UTR review stays available as a fallback.'; box.className = 'premium-status ok'; }
    else { span.innerHTML = '<strong>UPI checkout is open.</strong> Pay via UPI, then submit your 12-digit UTR. The owner reviews it and access is granted instantly on approval — automatic gateway verification activates once webhook keys are configured.'; box.className = 'premium-status'; }
    box.append(span);
  }

  function renderPlans() {
    const grid = $('#planGrid'); if (!grid) return;
    const plans = (state.config && state.config.plans) || [];
    grid.replaceChildren();
    if (!state.config) { grid.append(el('p', 'small muted', 'Loading plans…')); return; }
    if (state.configError || !plans.length) {
      const box = el('div', 'included-card');
      box.append(el('b', null, 'Plans could not be loaded'));
      box.append(el('p', null, state.configError || 'No plans are available right now.'));
      const retry = el('button', 'btn btn-ghost btn-sm', 'Retry'); retry.type = 'button';
      retry.style.marginTop = '10px'; retry.addEventListener('click', () => { state.config = null; renderPlans(); void load(); });
      box.append(retry); grid.append(box); return;
    }
    plans.forEach((p, i) => {
      const card = el('article', 'plan-card anim' + (i === 1 ? ' featured' : '') + (state.plan && state.plan.id === p.id ? ' selected' : ''));
      card.style.setProperty('--d', (i * 70) + 'ms');
      card.append(el('span', 'plan-tag', p.tag));
      card.append(el('h2', null, p.name));
      card.append(el('p', 'desc', p.description));
      const price = el('div', 'price'); price.append(document.createTextNode('₹' + p.price + ' '));
      price.append(el('small', null, p.period === 'once' ? '/ once' : '/ ' + p.period)); card.append(price);
      const foot = el('div', 'plan-foot'); const btn = el('button', 'choose-plan', 'Pay ₹' + p.price); btn.type = 'button';
      btn.disabled = !(state.config.upi && state.config.upi.configured) && !state.config.razorpay_enabled;
      btn.addEventListener('click', () => openCheckout(p.id));
      foot.append(btn); card.append(foot); grid.append(card);
    });
  }

  function openCheckout(planId, keepOrder) {
    const plan = ((state.config && state.config.plans) || []).find((p) => p.id === planId); if (!plan) return;
    state.plan = plan;
    const wrap = $('#checkout'); wrap.hidden = false;
    $('#checkoutTitle').textContent = plan.name + ' — ₹' + plan.price;
    $('#checkoutSubtitle').textContent = plan.period === 'once' ? 'One-time payment' : ('Billed for ' + plan.period + ' (' + plan.days + ' days)');
    renderPlans();
    const login = $('#checkoutLogin'), body = $('#checkoutBody');
    if (!state.me) { login.hidden = false; body.hidden = true; wrap.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    login.hidden = true; body.hidden = false;
    const sel = $('#checkoutGuild'); const needGuild = plan.grants.includes('premium');
    sel.replaceChildren();
    if (!needGuild) sel.append(new Option('No server — applies to my account', ''));
    const manageable = (state.guilds || []).filter((g) => g.manageable);
    manageable.forEach((g) => sel.append(new Option(g.name, g.id)));
    if (!manageable.length && needGuild) sel.append(new Option('No manageable servers found', ''));
    $('#stepGuild').hidden = !needGuild;
    $('#guildHint').textContent = needGuild ? 'Premium is granted to the server you select. You need Manage Server permission there.' : 'Standalone No Prefix applies to your Discord account (all servers).';
    $('#verifyModeNote').textContent = (state.config.auto_verification)
      ? 'Automatic verification is enabled: once the payment reaches the gateway it unlocks instantly. You can also submit the UTR for manual review.'
      : 'Automatic gateway verification is not configured yet, so your UTR is reviewed and access is granted on approval.';
    if (!keepOrder || !state.order || state.order.plan !== plan.id) { state.order = null; resetPayPane(); }
    wrap.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (!state.order && !keepOrder) void createOrder();
    else if (state.order) renderOrder();
  }

  function resetPayPane() {
    const qr = $('#qrBox'); if (qr) qr.replaceChildren();
    $('#orderRef').textContent = '—'; $('#payAmount').textContent = '—'; $('#upiIdText').textContent = '—';
    $('#openUpiApp').setAttribute('href', '#'); $('#utrInput').value = ''; $('#utrFeedback').textContent = '';
    setStatus('pending', 'Choose a server and creating order…'); stopPolling();
  }
  function setStatus(kind, text) {
    const box = $('#orderStatus'); if (!box) return;
    box.className = 'order-status' + (kind === 'verified' ? ' ok' : kind === 'rejected' || kind === 'expired' ? ' err' : '');
    $('#orderStatusText').textContent = text || STATUS_TEXT[kind] || kind;
  }
  function stopPolling() { if (state.poll) { clearInterval(state.poll); state.poll = null; } }
  function startPolling() { stopPolling(); state.poll = setInterval(() => { void pollOrder(); }, 4000); }

  async function createOrder() {
    if (!state.plan) return;
    const guildId = $('#checkoutGuild').value || null;
    if (state.plan.grants.includes('premium') && !guildId) { setStatus('rejected', 'Select a server you manage for Premium.'); toast('Select a server first'); return; }
    const seq = ++state.orderSeq;
    try {
      setStatus('pending', 'Creating order…');
      const data = await api('/api/payment/order', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ plan: state.plan.id, guildId }) });
      if (seq !== state.orderSeq) return; // a newer order request superseded this one
      state.order = data.order; state.order._upi_link = data.upi_link; state.order._upi_id = data.upi_id;
      renderOrder(); startPolling();
      void refreshOrders();
    } catch (e) {
      if (seq !== state.orderSeq) return;
      setStatus('rejected', e.message || 'Could not create order.'); toast(e.message || 'Could not create order.');
    }
  }

  function renderQr(link) {
    const box = $('#qrBox'); box.replaceChildren(); if (!link) { box.append(el('p', 'small muted', 'UPI ID not configured')); return; }
    try {
      if (typeof window.qrcode !== 'function') throw new Error('qr lib missing');
      const qr = window.qrcode(0, 'M'); qr.addData(link); qr.make();
      box.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 1, scalable: true });
    } catch { const img = el('img'); img.alt = 'UPI QR'; img.src = 'https://api.qrserver.com/v1/create-qr-code/?size=186x186&data=' + encodeURIComponent(link); box.append(img); }
  }

  function renderOrder() {
    const o = state.order; if (!o) return;
    $('#orderRef').textContent = o.id; $('#payAmount').textContent = '₹' + o.amount_inr;
    const upiId = o._upi_id || (state.config.upi && state.config.upi.id) || '';
    $('#upiIdText').textContent = upiId || 'Not configured';
    const link = o._upi_link || (state.config.upi && state.config.upi.configured ? ('upi://pay?' + new URLSearchParams({ pa: upiId, pn: state.config.upi.payee_name || 'Uranium', am: Number(o.amount_inr).toFixed(2), cu: 'INR', tn: 'Uranium ' + o.id }).toString()) : null);
    renderQr(link);
    const open = $('#openUpiApp'); if (link) { open.href = link; open.classList.remove('disabled'); open.setAttribute('aria-disabled', 'false'); } else { open.href = '#'; open.setAttribute('aria-disabled', 'true'); }
    if (o.utr) $('#utrInput').value = o.utr;
    setStatus(o.status, STATUS_TEXT[o.status]);
    if (o.status === 'verified' || o.status === 'rejected' || o.status === 'expired') stopPolling();
  }

  async function pollOrder() {
    if (!state.order) return;
    try {
      const data = await api('/api/payment/orders');
      state.orders = data.orders || []; state.entitlements = data.entitlements || [];
      const fresh = state.orders.find((x) => x.id === state.order.id);
      if (fresh) {
        const was = state.order.status; state.order = Object.assign({}, state.order, fresh, { _upi_link: state.order._upi_link, _upi_id: state.order._upi_id });
        renderOrder();
        if (fresh.status !== was) { void refreshOrders(); if (fresh.status === 'verified') toast('Payment verified — access granted'); }
      }
    } catch { /* keep polling */ }
  }

  async function submitUtr() {
    if (!state.order || state.submitting) return;
    const utr = ($('#utrInput').value || '').replace(/\s+/g, '').toUpperCase();
    const fb = $('#utrFeedback');
    if (!/^[A-Z0-9]{12,22}$/.test(utr) || !/\d/.test(utr)) { fb.textContent = 'Enter the 12-digit UTR from your UPI app.'; fb.style.color = '#ff8fa3'; return; }
    state.submitting = true; const btn = $('#submitUtr'); btn.disabled = true; btn.textContent = 'Submitting…';
    try {
      const data = await api('/api/payment/utr', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ orderId: state.order.id, utr }) });
      state.order = Object.assign({}, state.order, data.order, { _upi_link: state.order._upi_link, _upi_id: state.order._upi_id });
      renderOrder(); fb.textContent = 'UTR submitted. Keep this page open — status updates automatically.'; fb.style.color = '#c6ff3d';
      startPolling(); void refreshOrders();
    } catch (e) { fb.textContent = e.message || 'Could not submit UTR.'; fb.style.color = '#ff8fa3'; }
    finally { state.submitting = false; btn.disabled = false; btn.textContent = 'Submit UTR'; }
  }

  async function refreshOrders() {
    if (!state.me) { renderOrders(); return; }
    try { const data = await api('/api/payment/orders'); state.orders = data.orders || []; state.entitlements = data.entitlements || []; }
    catch { /* ignore */ }
    renderOrders();
  }
  function renderOrders() {
    const list = $('#ordersList'); if (!list) return;
    list.replaceChildren();
    if (!state.me) { list.append(el('p', 'small muted', 'Log in to see your orders and active access.')); return; }
    const ents = state.entitlements || [];
    if (ents.length) {
      const banner = el('div', 'access-banner');
      banner.textContent = '✅ Active access: ' + ents.map((e) => e.plan.replace(/_/g, ' ') + (e.guild_id ? ' (server ' + e.guild_id + ')' : ' (account)') + (e.expires_at ? ' · until ' + new Date(e.expires_at).toLocaleDateString() : ' · lifetime')).join(' • ');
      list.append(banner);
    }
    if (!state.orders.length) { list.append(el('p', 'small muted', 'No orders yet. Choose a plan above to get started.')); return; }
    state.orders.forEach((o) => {
      const row = el('div', 'order-row');
      const left = el('div');
      const b = el('b', null, o.plan_name + ' · ₹' + o.amount_inr); left.append(b);
      const sub = el('div', 'small muted', 'Order ' + o.id + ' · ' + new Date(o.created_at).toLocaleString() + (o.utr ? ' · UTR ' + o.utr : '')); left.append(sub);
      const chip = el('span', 'chip ' + o.status, o.status === 'awaiting_verification' ? 'Awaiting review' : o.status);
      row.append(left, chip);
      if (['pending', 'awaiting_verification'].includes(o.status)) {
        const btn = el('button', 'btn btn-ghost btn-sm', o.status === 'pending' ? 'Resume payment' : 'View status'); btn.type = 'button';
        btn.addEventListener('click', () => { state.order = Object.assign({}, o); if (state.plan == null || state.plan.id !== o.plan) state.plan = ((state.config && state.config.plans) || []).find((p) => p.id === o.plan) || state.plan; const wrap = $('#checkout'); wrap.hidden = false; $('#checkoutLogin').hidden = true; $('#checkoutBody').hidden = false; $('#checkoutTitle').textContent = o.plan_name + ' — ₹' + o.amount_inr; $('#checkoutSubtitle').textContent = 'Order ' + o.id; $('#stepGuild').hidden = true; $('#verifyModeNote').textContent = state.config.auto_verification ? 'Automatic verification is enabled. You can also submit the UTR for manual review.' : 'Your UTR is reviewed by the owner; access is granted on approval.'; renderOrder(); if (o.status !== 'verified') startPolling(); wrap.scrollIntoView({ behavior: 'smooth', block: 'center' }); });
        row.append(btn);
      }
      list.append(row);
    });
  }

  function wire() {
    const openUpi = $('#openUpiApp'); if (openUpi) openUpi.addEventListener('click', (ev) => { if (openUpi.getAttribute('aria-disabled') === 'true') { ev.preventDefault(); toast('UPI link is not available yet.'); } });
    const close = $('#checkoutClose'); if (close) close.addEventListener('click', () => { $('#checkout').hidden = true; state.plan = null; state.order = null; stopPolling(); renderPlans(); });
    const copy = $('#copyUpi'); if (copy) copy.addEventListener('click', async () => {
      const text = $('#upiIdText').textContent || ''; if (!text || text === '—') return;
      let ok = false;
      try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); ok = true; } } catch { ok = false; }
      if (!ok) {
        try {
          const range = document.createRange(); range.selectNodeContents($('#upiIdText'));
          const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
          ok = document.execCommand && document.execCommand('copy');
          sel.removeAllRanges();
        } catch { ok = false; }
      }
      if (ok) { copy.textContent = 'Copied ✓'; setTimeout(() => { copy.textContent = 'Copy'; }, 1600); }
      else toast('Copy failed — select the UPI ID manually.');
    });
    const submit = $('#submitUtr'); if (submit) submit.addEventListener('click', submitUtr);
    const sel = $('#checkoutGuild'); if (sel) sel.addEventListener('change', () => { if (state.order && state.order.status === 'pending') void createOrder(); });
    window.addEventListener('pagehide', stopPolling);
  }
  wire();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', load); else load();
})();

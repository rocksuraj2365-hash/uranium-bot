/* Uranium Premium checkout: real orders, UPI QR, Razorpay checkout, UTR submission and live status. */
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const state = {
    config: null, me: null, guilds: [], orders: [], entitlements: [],
    plan: null, order: null, poll: null, pollBusy: false, pollErrors: 0,
    submitting: false, orderSeq: 0, configError: '', ordersLoaded: false, rzLoading: null,
  };
  const STATUS_TEXT = {
    pending: 'Waiting for payment…',
    awaiting_verification: 'UTR submitted — verification in progress',
    verified: 'Payment verified — access granted',
    rejected: 'Payment could not be verified',
    expired: 'Order expired',
  };
  const STATUS_LABEL = {
    pending: 'Pending', awaiting_verification: 'Awaiting review', verified: 'Verified', rejected: 'Rejected', expired: 'Expired',
  };

  function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  async function api(url, opts) {
    const r = await fetch(url, Object.assign({ credentials: 'same-origin', cache: 'no-store' }, opts || {}));
    const data = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(data.error || ('Request failed (' + r.status + ')')); e.status = r.status; throw e; }
    return data;
  }

  function toast(msg, kind) {
    let box = $('#premiumToasts');
    if (!box) { box = el('div', 'premium-toasts'); box.id = 'premiumToasts'; box.setAttribute('aria-live', 'polite'); document.body.append(box); }
    const item = el('div', 'premium-toast' + (kind ? ' ' + kind : ''), msg);
    box.append(item);
    while (box.children.length > 3) box.firstElementChild.remove();
    setTimeout(() => { item.classList.add('out'); setTimeout(() => item.remove(), 260); }, 3600);
  }

  function planById(id) { return ((state.config && state.config.plans) || []).find((p) => p.id === id) || null; }
  function setPlanParam(planId) {
    try {
      const url = new URL(location.href);
      if (planId) url.searchParams.set('plan', planId); else url.searchParams.delete('plan');
      history.replaceState(null, '', url.pathname + (url.search || '') + url.hash);
    } catch { /* history not critical */ }
  }
  function verifyNote() {
    const c = state.config || {};
    if (c.auto_verification) return 'Automatic verification is active: verified payments unlock access instantly. You can also submit the reference as a fallback.';
    return 'Automatic gateway verification is not configured yet, so your UTR / payment reference is reviewed and access is granted on approval.';
  }


  async function loadConfig() {
    for (let attempt = 0; attempt < 3; attempt++) {
      try { return await api('/api/payment/config'); }
      catch (e) {
        if (attempt < 2) await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
        else { state.configError = e.message || 'Could not load payment configuration.'; return null; }
      }
    }
    return null;
  }

  async function load() {
    state.configError = '';
    state.config = await loadConfig();
    if (!state.config) { state.config = { upi: {}, plans: [], gateway_enabled: false, razorpay_enabled: false, auto_verification: false }; state.configError = 'Could not load payment configuration.'; }
    renderBanner(); renderPlans();
    try { const session = await api('/api/session'); state.me = session.user || null; }
    catch { state.me = null; }
    if (state.me) {
      try { const g = await api('/api/guilds'); state.guilds = Array.isArray(g) ? g : []; }
      catch { state.guilds = []; toast('Could not load your servers. Please refresh.', 'error'); }
    }
    updateNav();
    if (state.me) await refreshOrders();
    else { state.ordersLoaded = true; renderOrders(); }
    const wanted = new URLSearchParams(location.search).get('plan');
    const plan = wanted ? planById(wanted) : null;
    if (plan) { state.plan = plan; openCheckout(plan.id); }
  }

  function syncLoginHref() {
    if (state.me) return;
    const next = '/premium' + (state.plan ? '?plan=' + state.plan.id : '');
    const href = '/login?next=' + encodeURIComponent(next);
    const nav = $('.nav-login'); if (nav) nav.setAttribute('href', href);
    const checkout = $('#checkoutLoginLink'); if (checkout) checkout.setAttribute('href', href);
  }

  function updateNav() {
    const login = $('.nav-login');
    if (!login) return;
    if (state.me) {
      login.textContent = 'Logout';
      login.setAttribute('href', '/logout');
      login.title = 'Signed in as ' + (state.me.username || 'Discord user') + ' — click to log out';
    } else {
      login.textContent = 'Login';
      login.removeAttribute('title');
      syncLoginHref();
    }
  }

  function renderBanner() {
    const box = $('#payModeBanner'); if (!box) return;
    const c = state.config || {}; const upiOk = !!(c.upi && c.upi.configured); const rz = !!c.razorpay_enabled;
    box.replaceChildren();
    const span = el('span');
    if (state.configError) { span.innerHTML = '<strong>Payment settings could not be loaded.</strong> Please refresh the page in a moment.'; box.className = 'premium-status'; }
    else if (!upiOk && !rz) { span.innerHTML = '<strong>Payments are temporarily unavailable.</strong> The payment UPI ID has not been configured on the server yet.'; box.className = 'premium-status'; }
    else if (c.auto_verification) {
      span.innerHTML = '<strong>Automatic verification is active.</strong> Pay via ' + (upiOk && rz ? 'UPI or Razorpay' : (upiOk ? 'UPI' : 'Razorpay')) + '; verified payments unlock access instantly. Manual reference review stays available as a fallback.';
      box.className = 'premium-status ok';
    }
    else if (rz && !upiOk) { span.innerHTML = '<strong>Razorpay checkout is open.</strong> After payment, access is granted once the payment is verified.'; box.className = 'premium-status'; }
    else { span.innerHTML = '<strong>UPI checkout is open.</strong> Pay via UPI, then submit your UTR / payment reference. The owner reviews it and access is granted instantly on approval — automatic gateway verification activates once webhook keys are configured.'; box.className = 'premium-status'; }
    box.append(span);
  }

  function renderPlans() {
    const grid = $('#planGrid'); if (!grid) return;
    const plans = (state.config && state.config.plans) || [];
    if (!state.config) { grid.replaceChildren(); grid.append(el('p', 'small muted', 'Loading plans…')); return; }
    if (state.configError || !plans.length) {
      // Keep the static fallback plan cards visible if the API is briefly unavailable.
      if (state.configError && !plans.length && grid.querySelector('.plan-card')) return;
      grid.replaceChildren();
      const box = el('div', 'included-card');
      box.append(el('b', null, 'Plans could not be loaded'));
      box.append(el('p', null, state.configError || 'No plans are available right now.'));
      const retry = el('button', 'btn btn-ghost btn-sm', 'Retry'); retry.type = 'button';
      retry.style.marginTop = '10px'; retry.addEventListener('click', () => { state.config = null; renderPlans(); void load(); });
      box.append(retry); grid.append(box); return;
    }
    grid.replaceChildren();
    const payReady = !!((state.config.upi && state.config.upi.configured) || state.config.razorpay_enabled);
    plans.forEach((p, i) => {
      const card = el('article', 'plan-card anim' + (i === 1 ? ' featured' : '') + (state.plan && state.plan.id === p.id ? ' selected' : ''));
      card.style.setProperty('--d', (i * 70) + 'ms');
      card.append(el('span', 'plan-tag', p.tag));
      card.append(el('h2', null, p.name));
      card.append(el('p', 'desc', p.description));
      const price = el('div', 'price'); price.append(document.createTextNode('₹' + p.price + ' '));
      price.append(el('small', null, p.period === 'once' ? '/ once' : '/ ' + p.period)); card.append(price);
      const foot = el('div', 'plan-foot'); const btn = el('button', 'choose-plan', 'Pay ₹' + p.price); btn.type = 'button';
      btn.disabled = !payReady;
      btn.setAttribute('aria-label', 'Choose ' + p.name + ' plan for ₹' + p.price);
      btn.addEventListener('click', () => openCheckout(p.id));
      foot.append(btn); card.append(foot); grid.append(card);
    });
  }

  function openCheckout(planId, opts) {
    const keepOrder = !!(opts && opts.keepOrder);
    const plan = planById(planId); if (!plan) { toast('That plan is no longer available.', 'error'); return; }
    state.plan = plan;
    setPlanParam(plan.id);
    const wrap = $('#checkout'); wrap.hidden = false;
    $('#checkoutTitle').textContent = plan.name + ' — ₹' + plan.price;
    $('#checkoutSubtitle').textContent = plan.days ? ('Billed for ' + plan.period + ' (' + plan.days + ' days)') : 'One-time payment — lifetime access';
    renderPlans();
    syncLoginHref();
    const login = $('#checkoutLogin'), body = $('#checkoutBody');
    if (!state.me) { login.hidden = false; body.hidden = true; wrap.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    login.hidden = true; body.hidden = false;
    const sel = $('#checkoutGuild'); const needGuild = plan.grants.includes('premium');
    sel.disabled = false;
    sel.replaceChildren();
    if (!needGuild) sel.append(new Option('No server — applies to my account', ''));
    const manageable = (state.guilds || []).filter((g) => g.manageable);
    manageable.forEach((g) => sel.append(new Option(g.name, g.id)));
    if (!manageable.length && needGuild) sel.append(new Option('No manageable servers found', ''));
    $('#stepGuild').hidden = !needGuild;
    const hint = $('#guildHint');
    if (needGuild && !manageable.length) {
      hint.textContent = 'You need Manage Server permission on a Discord server to buy Premium. Join or create a server where you have that permission, then log in again.';
      hint.classList.add('warn-text');
    } else {
      hint.textContent = needGuild ? 'Premium is granted to the server you select. You need Manage Server permission there.' : 'Standalone No Prefix applies to your Discord account (all servers).';
      hint.classList.remove('warn-text');
    }
    $('#verifyModeNote').textContent = verifyNote();
    if (!keepOrder || !state.order || state.order.plan !== plan.id) { state.order = null; state.orderSeq += 1; resetPayPane(); }
    wrap.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (state.order) { renderOrder(); return; }
    if (needGuild && !manageable.length) { setStatus('rejected', 'Select a server you manage for Premium.'); return; }
    void createOrder();
  }

  function resetPayPane() {
    const qr = $('#qrBox');
    if (qr) { qr.replaceChildren(); const loading = el('p', 'small', 'Generating QR…'); loading.style.color = '#333'; loading.style.margin = '0'; loading.style.textAlign = 'center'; qr.append(loading); }
    $('#orderRef').textContent = '—'; $('#payAmount').textContent = '—'; $('#upiIdText').textContent = '—';
    $('#openUpiApp').setAttribute('href', '#'); $('#openUpiApp').setAttribute('aria-disabled', 'true');
    $('#utrInput').value = ''; $('#utrFeedback').textContent = '';
    const gw = $('#gatewayPayRow'); if (gw) gw.hidden = true;
    const upiPane = $('#upiPane'); if (upiPane) upiPane.hidden = !(state.config && state.config.upi && state.config.upi.configured);
    const input = $('#utrInput'), btn = $('#submitUtr');
    if (input) input.disabled = true;
    if (btn) { btn.disabled = true; btn.textContent = 'Preparing order…'; }
    setStatus('pending', 'Creating order…'); stopPolling();
  }
  function setStatus(kind, text) {
    const box = $('#orderStatus'); if (!box) return;
    box.className = 'order-status' + (kind === 'verified' ? ' ok' : kind === 'rejected' || kind === 'expired' ? ' err' : '');
    $('#orderStatusText').textContent = text || STATUS_TEXT[kind] || kind;
  }
  function stopPolling() { if (state.poll) { clearInterval(state.poll); state.poll = null; } }
  function startPolling() { if (state.poll) return; state.poll = setInterval(() => { void pollOrder(); }, 4000); }

  async function createOrder() {
    if (!state.plan) return;
    const guildId = $('#checkoutGuild').value || null;
    if (state.plan.grants.includes('premium') && !guildId) { setStatus('rejected', 'Select a server you manage for Premium.'); toast('Select a server first.', 'error'); return; }
    const seq = ++state.orderSeq;
    try {
      setStatus('pending', 'Creating order…');
      const data = await api('/api/payment/order', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ plan: state.plan.id, guildId }) });
      if (seq !== state.orderSeq) return;
      state.order = Object.assign({}, data.order, {
        _upi_link: data.upi_link, _upi_id: data.upi_id,
        _razorpay_order_id: data.razorpay_order_id || null, _razorpay_key_id: data.razorpay_key_id || null, _razorpay_amount: data.razorpay_amount || null,
      });
      renderOrder(); startPolling();
      void refreshOrders();
    } catch (e) {
      if (seq !== state.orderSeq) return;
      setStatus('rejected', e.message || 'Could not create order.');
      toast(e.message || 'Could not create order.', 'error');
    }
  }

  function renderQr(link) {
    const box = $('#qrBox'); box.replaceChildren();
    if (!link) { box.append(el('p', 'small muted', 'UPI payment link is not available for this order.')); return; }
    try {
      if (typeof window.qrcode !== 'function') throw new Error('qr lib missing');
      const qr = window.qrcode(0, 'M'); qr.addData(link); qr.make();
      box.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 1, scalable: true });
    } catch {
      box.append(el('p', 'small muted', 'QR could not be rendered. Copy the UPI ID or use the Open UPI app button.'));
    }
  }

  function syncUtrControls(o) {
    const st = o ? o.status : 'pending';
    const editable = st === 'pending' || st === 'awaiting_verification';
    const input = $('#utrInput'), btn = $('#submitUtr');
    if (input) input.disabled = !editable;
    if (!btn) return;
    if (state.submitting) { btn.disabled = true; btn.textContent = 'Submitting…'; return; }
    btn.disabled = !editable;
    if (st === 'verified') btn.textContent = 'Payment verified';
    else if (st === 'rejected' || st === 'expired') btn.textContent = 'Order closed';
    else btn.textContent = st === 'awaiting_verification' ? 'Update reference' : 'Submit reference';
  }

  function renderOrder() {
    const o = state.order; if (!o) return;
    const cfg = state.config || {}; const upiCfg = cfg.upi || {};
    const hasUpi = !!upiCfg.configured;
    const upiId = o._upi_id || upiCfg.id || '';
    const link = o._upi_link || (hasUpi ? ('upi://pay?' + new URLSearchParams({ pa: upiId, pn: upiCfg.payee_name || 'Uranium', am: Number(o.amount_inr).toFixed(2), cu: 'INR', tn: 'Uranium ' + o.id }).toString()) : null);
    const upiPane = $('#upiPane'); if (upiPane) upiPane.hidden = !hasUpi;
    $('#orderRef').textContent = o.id; $('#payAmount').textContent = '₹' + o.amount_inr;
    $('#upiIdText').textContent = upiId || 'Not configured';
    renderQr(link);
    const open = $('#openUpiApp');
    if (link && hasUpi) { open.href = link; open.classList.remove('disabled'); open.setAttribute('aria-disabled', 'false'); }
    else { open.href = '#'; open.classList.add('disabled'); open.setAttribute('aria-disabled', 'true'); }

    const rzId = o._razorpay_order_id || o.razorpay_order_id || null;
    const rzKey = o._razorpay_key_id || cfg.razorpay_key_id || null;
    const rzOn = !!(rzId && rzKey && cfg.razorpay_enabled && o.status === 'pending');
    const gwRow = $('#gatewayPayRow'); if (gwRow) gwRow.hidden = !rzOn;
    const rzBtn = $('#payRazorpay');
    if (rzBtn) { rzBtn.disabled = !rzOn; rzBtn.textContent = 'Pay ₹' + o.amount_inr + ' securely with Razorpay'; }

    const fb = $('#utrFeedback');
    if (o.status === 'verified') { fb.textContent = 'Payment verified — access granted.'; fb.style.color = '#c6ff3d'; }
    else if (o.status === 'rejected') { fb.textContent = 'Payment could not be verified. Create a new order or contact support.'; fb.style.color = '#ff8fa3'; }
    else if (o.status === 'expired') { fb.textContent = 'This order expired. Create a new order to continue.'; fb.style.color = '#ff8fa3'; }

    const sel = $('#checkoutGuild'); if (sel) sel.disabled = o.status !== 'pending';
    setStatus(o.status, STATUS_TEXT[o.status]);
    syncUtrControls(o);
    if (o.status === 'verified' || o.status === 'rejected' || o.status === 'expired') stopPolling();
  }

  async function pollOrder() {
    if (!state.order || state.pollBusy) return;
    state.pollBusy = true;
    try {
      const data = await api('/api/payment/orders');
      state.orders = data.orders || []; state.entitlements = data.entitlements || []; state.pollErrors = 0;
      const fresh = state.orders.find((x) => x.id === state.order.id);
      if (fresh) {
        const was = state.order.status; const prev = state.order;
        state.order = Object.assign({}, prev, fresh, {
          _upi_link: prev._upi_link, _upi_id: prev._upi_id,
          _razorpay_order_id: prev._razorpay_order_id || fresh.razorpay_order_id || null,
          _razorpay_key_id: prev._razorpay_key_id || (state.config && state.config.razorpay_key_id) || null,
          _razorpay_amount: prev._razorpay_amount || null,
        });
        renderOrder(); renderOrders();
        if (fresh.status !== was) {
          if (fresh.status === 'verified') toast('Payment verified — access granted');
          else if (fresh.status === 'rejected') toast('Payment could not be verified', 'error');
        }
      } else { renderOrders(); }
    } catch {
      state.pollErrors += 1;
      if (state.pollErrors === 2 && state.order && ['pending', 'awaiting_verification'].includes(state.order.status)) setStatus(state.order.status, 'Connection issue — retrying…');
    } finally { state.pollBusy = false; }
  }

  async function submitUtr() {
    if (!state.order || state.submitting) return;
    if (!['pending', 'awaiting_verification'].includes(state.order.status)) return;
    const utr = ($('#utrInput').value || '').replace(/\s+/g, '').toUpperCase();
    const fb = $('#utrFeedback');
    if (!/^[A-Z0-9]{12,22}$/.test(utr) || !/\d/.test(utr)) { fb.textContent = 'Enter the UTR / transaction reference (12–22 characters, digits or letters) from your payment app.'; fb.style.color = '#ff8fa3'; return; }
    state.submitting = true; syncUtrControls(state.order);
    try {
      const data = await api('/api/payment/utr', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ orderId: state.order.id, utr }) });
      state.order = Object.assign({}, state.order, data.order, { _upi_link: state.order._upi_link, _upi_id: state.order._upi_id, _razorpay_order_id: state.order._razorpay_order_id, _razorpay_key_id: state.order._razorpay_key_id, _razorpay_amount: state.order._razorpay_amount });
      $('#utrInput').value = state.order.utr || utr;
      fb.textContent = 'Reference submitted. Keep this page open — status updates automatically.'; fb.style.color = '#c6ff3d';
      renderOrder(); startPolling(); void refreshOrders();
    } catch (e) {
      fb.textContent = e.message || 'Could not submit the reference.'; fb.style.color = '#ff8fa3';
      if (e.status === 409) void pollOrder();
    } finally { state.submitting = false; syncUtrControls(state.order); }
  }

  function loadRazorpay() {
    if (window.Razorpay) return Promise.resolve(window.Razorpay);
    if (state.rzLoading) return state.rzLoading;
    state.rzLoading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://checkout.razorpay.com/v1/checkout.js';
      s.async = true;
      s.onload = () => window.Razorpay ? resolve(window.Razorpay) : reject(new Error('Razorpay failed to load'));
      s.onerror = () => reject(new Error('Razorpay failed to load'));
      document.head.append(s);
    }).catch((e) => { state.rzLoading = null; throw e; });
    return state.rzLoading;
  }

  async function payWithRazorpay() {
    const o = state.order; if (!o) return;
    const rzId = o._razorpay_order_id || o.razorpay_order_id;
    const rzKey = o._razorpay_key_id || (state.config && state.config.razorpay_key_id);
    if (!rzId || !rzKey) { toast('Razorpay checkout is not ready for this order.', 'error'); return; }
    const btn = $('#payRazorpay'); if (btn) { btn.disabled = true; btn.textContent = 'Opening Razorpay…'; }
    try {
      const RZ = await loadRazorpay();
      const rz = new RZ({
        key: rzKey, amount: o._razorpay_amount || Math.round(Number(o.amount_inr) * 100), currency: 'INR',
        name: 'Uranium', description: o.plan_name || (state.plan && state.plan.name) || 'Uranium Premium',
        order_id: rzId, notes: { order_id: o.id },
        theme: { color: '#8b5cf6' },
        handler: () => {
          toast('Payment received — confirming access…');
          setStatus('pending', 'Payment received — confirming access…');
          startPolling(); void pollOrder();
        },
        modal: { ondismiss: () => { if (btn) { btn.disabled = false; btn.textContent = 'Pay ₹' + o.amount_inr + ' securely with Razorpay'; } } },
      });
      if (rz && typeof rz.on === 'function') rz.on('payment.failed', (resp) => {
        toast('Payment failed: ' + ((resp && resp.error && resp.error.description) || 'please try again.'), 'error');
        if (btn) { btn.disabled = false; btn.textContent = 'Pay ₹' + o.amount_inr + ' securely with Razorpay'; }
      });
      rz.open();
    } catch {
      toast('Could not open Razorpay checkout. Check your connection and try again.', 'error');
      if (btn) { btn.disabled = false; btn.textContent = 'Pay ₹' + o.amount_inr + ' securely with Razorpay'; }
    }
  }

  async function refreshOrders() {
    if (!state.me) { state.ordersLoaded = true; renderOrders(); return; }
    try { const data = await api('/api/payment/orders'); state.orders = data.orders || []; state.entitlements = data.entitlements || []; }
    catch (e) { if (!state.ordersLoaded) toast('Could not load your orders. Please refresh.', 'error'); }
    state.ordersLoaded = true; renderOrders();
  }

  function renderOrders() {
    const list = $('#ordersList'); if (!list) return;
    list.replaceChildren();
    if (!state.me) {
      list.append(el('p', 'small muted', 'Log in to see your orders and active access.'));
      const a = el('a', 'btn btn-ghost btn-sm', 'Login with Discord'); a.href = '/login?next=%2Fpremium'; a.style.marginTop = '10px';
      list.append(a); return;
    }
    if (!state.ordersLoaded) { list.append(el('p', 'small muted', 'Loading your orders…')); return; }
    const ents = state.entitlements || [];
    if (ents.length) {
      const banner = el('div', 'access-banner');
      banner.textContent = '✅ Active access: ' + ents.map((e) => String(e.plan || '').replace(/_/g, ' ') + (e.guild_id ? ' (server ' + e.guild_id + ')' : ' (account)') + (e.expires_at ? ' · until ' + new Date(e.expires_at).toLocaleDateString() : ' · lifetime')).join(' • ');
      list.append(banner);
    }
    if (!state.orders.length) { list.append(el('p', 'small muted', 'No orders yet. Choose a plan above to get started.')); return; }
    state.orders.forEach((o) => {
      const row = el('div', 'order-row');
      const left = el('div');
      left.append(el('b', null, (o.plan_name || o.plan) + ' · ₹' + o.amount_inr));
      left.append(el('div', 'small muted order-meta', 'Order ' + o.id + ' · ' + new Date(o.created_at).toLocaleString() + (o.utr ? ' · Ref ' + o.utr : '')));
      const chip = el('span', 'chip ' + o.status, STATUS_LABEL[o.status] || o.status);
      row.append(left, chip);
      if (['pending', 'awaiting_verification'].includes(o.status)) {
        const btn = el('button', 'btn btn-ghost btn-sm', o.status === 'pending' ? 'Resume payment' : 'View status'); btn.type = 'button';
        btn.addEventListener('click', () => {
          const plan = planById(o.plan); if (plan) state.plan = plan;
          state.order = Object.assign({}, o, {
            _razorpay_order_id: o.razorpay_order_id || null,
            _razorpay_key_id: (state.config && state.config.razorpay_key_id) || null,
          });
          const wrap = $('#checkout'); wrap.hidden = false;
          $('#checkoutLogin').hidden = true; $('#checkoutBody').hidden = false;
          $('#checkoutTitle').textContent = (o.plan_name || o.plan) + ' — ₹' + o.amount_inr;
          $('#checkoutSubtitle').textContent = 'Order ' + o.id;
          $('#stepGuild').hidden = true; $('#checkoutGuild').disabled = true;
          $('#verifyModeNote').textContent = verifyNote();
          $('#utrFeedback').textContent = '';
          $('#utrInput').value = o.utr || '';
          renderOrder(); startPolling(); wrap.scrollIntoView({ behavior: 'smooth', block: 'center' });
        });
        row.append(btn);
      }
      list.append(row);
    });
  }

  function wire() {
    const openUpi = $('#openUpiApp'); if (openUpi) openUpi.addEventListener('click', (ev) => { if (openUpi.getAttribute('aria-disabled') === 'true') { ev.preventDefault(); toast('UPI link is not available yet.', 'error'); } });
    const close = $('#checkoutClose'); if (close) close.addEventListener('click', () => {
      $('#checkout').hidden = true; state.plan = null; state.order = null; state.orderSeq += 1; stopPolling();
      setPlanParam(null); syncLoginHref(); renderPlans();
    });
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
      if (ok) { copy.textContent = 'Copied ✓'; setTimeout(() => { copy.textContent = 'Copy'; }, 1600); toast('UPI ID copied'); }
      else toast('Copy failed — select the UPI ID manually.', 'error');
    });
    const submit = $('#submitUtr'); if (submit) submit.addEventListener('click', submitUtr);
    const utr = $('#utrInput'); if (utr) utr.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); void submitUtr(); } });
    const sel = $('#checkoutGuild'); if (sel) sel.addEventListener('change', () => { if (state.order && state.order.status === 'pending') void createOrder(); });
    const rz = $('#payRazorpay'); if (rz) rz.addEventListener('click', payWithRazorpay);
    window.addEventListener('pagehide', stopPolling);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && state.order && ['pending', 'awaiting_verification'].includes(state.order.status)) void pollOrder(); });
  }
  wire();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', load); else load();
})();

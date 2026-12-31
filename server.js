const express = require('express');
const session = require('express-session');
const crypto = require('crypto');
const path = require('path');
const PostgresSessionStore = require('./lib/postgres-session-store');
const SqliteSessionStore = require('./lib/sqlite-session-store');
const { loadSessionSecret } = require('./lib/session-secret');

const { DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, SESSION_SECRET, PUBLIC_BASE_URL } = process.env;
const BASE = (PUBLIC_BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const REDIRECT_URI = BASE + '/auth/callback';
const DISCORD_API = 'https://discord.com/api/v10';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (req.secure || req.get('x-forwarded-proto') === 'https') res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
});
// Payment webhooks need the exact raw bytes for signature verification.
app.use('/api/payment/webhook', express.raw({ type: '*/*', limit: '64kb' }));
app.use(express.json({ limit: '24kb', strict: true }));

function rateLimit({ windowMs = 60000, max = 60 } = {}) {
  const buckets = new Map();
  const cleanup = setInterval(() => { const now = Date.now(); for (const [key, value] of buckets) if (value.resetAt <= now) buckets.delete(key); }, Math.min(windowMs, 60000));
  cleanup.unref?.();
  return (req, res, next) => {
    const key = String(req.ip || req.socket.remoteAddress || 'unknown');
    const now = Date.now();
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) { bucket = { count: 0, resetAt: now + windowMs }; buckets.set(key, bucket); }
    bucket.count += 1;
    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(Math.max(0, max - bucket.count)));
    if (bucket.count > max) { res.setHeader('Retry-After', String(Math.ceil((bucket.resetAt - now) / 1000))); return res.status(429).json({ error: 'Too many requests. Please wait and retry.' }); }
    next();
  };
}
app.use('/api', rateLimit({ windowMs: 60000, max: 300 }));
app.use(['/login', '/auth/callback'], rateLimit({ windowMs: 15 * 60 * 1000, max: 12 }));

const sessionDatabaseUrl = process.env.SESSION_DATABASE_URL || process.env.DATABASE_URL;
const sessionSql = sessionDatabaseUrl
  ? require('postgres')(sessionDatabaseUrl, { max: 2, idle_timeout: 20, connect_timeout: 12, prepare: false, ssl: 'require', connection: { application_name: 'uranium-dashboard-sessions' } })
  : null;
let sessionStore = null;
let sessionStoreError = '';
if (sessionSql) sessionStore = new PostgresSessionStore(sessionSql);
else {
  try {
    const sqliteStore = new SqliteSessionStore();
    sqliteStore.init();
    sessionStore = sqliteStore;
  } catch (error) {
    sessionStoreError = error.message;
  }
}
const sessionSecret = loadSessionSecret();

app.use(
  session({
    secret: sessionSecret.secret,
    ...(sessionStore ? { store: sessionStore } : {}),
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: 'auto',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    },
  })
);

// Only these files are public (server.js, bot.js etc. stay private)
const pages = {
  '/': 'index.html',
  '/premium': 'premium.html',
  '/commands': 'commands.html',
  '/docs': 'docs.html',
  '/getting-started': 'getting-started.html',
  '/permissions-guide': 'permissions-guide.html',
  '/moderation-guide': 'moderation-guide.html',
  '/automod-guide': 'automod-guide.html',
  '/dashboard-guide': 'dashboard-guide.html',
  '/faq': 'faq.html',
  '/changelog': 'changelog.html',
  '/support': 'support.html',
  '/commands.js': 'commands.js',
  '/commands.json': 'commands.json',
  '/dashboard': 'dashboard.html',
  '/admin': 'admin.html',
  '/admin.js': 'admin.js',
  '/style.css': 'style.css',
  '/site.css': 'site.css',
  '/site.js': 'site.js',
  '/dashboard.js': 'dashboard.js',
  '/dash.css': 'dash.css',
  '/dash.js': 'dash.js',
  '/dash-particles.js': 'dash-particles.js',
  '/terms-of-service': 'terms-of-service.html',
  '/privacy-policy': 'privacy-policy.html',
  '/verify-user': 'verify-user.html',
  '/interactions': 'interactions.html',
  '/simulator': 'simulator.html',
  '/simulator.js': 'simulator.js',
  '/premium.js': 'premium.js',
  '/qrcode.js': 'qrcode.js',
};
for (const [route, file] of Object.entries(pages)) {
  app.get(route, (req, res) => {
    if (route === '/admin') {
      if (!req.session.user) return res.redirect('/login');
      const admins = new Set((process.env.ADMIN_DISCORD_IDS || process.env.OWNER_IDS || '').split(/[\s,]+/).filter(Boolean));
      if (!admins.has(String(req.session.user.id))) return res.status(403).send('Owner access only.');
    }
    // Pages and assets must revalidate so a deploy is picked up immediately;
    // Cloudflare/browser caches previously kept stale premium JS/CSS for a day.
    if (/\.(?:html|js|css)$/i.test(file)) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
    res.sendFile(path.join(__dirname, file));
  });
}

app.get('/health', (req, res) => res.json({ status: 'ok' }));

let simulatorModule = null;
function getSimulator() {
  if (!simulatorModule) simulatorModule = require('./lib/simulator');
  return simulatorModule;
}

app.get('/api/simulator/meta', rateLimit({ windowMs: 60000, max: 60 }), (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(getSimulator().meta());
});

app.post('/api/simulator/run', rateLimit({ windowMs: 60000, max: 40 }), async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return res.status(400).json({ error: 'Request body must be a JSON object.' });
  if (typeof body.input !== 'string' || !body.input.trim()) return res.status(400).json({ error: 'Provide a command in the input field.' });
  if (body.input.length > 400) return res.status(400).json({ error: 'Command input is too long (max 400 characters).' });
  if (body.answer !== undefined && (typeof body.answer !== 'string' || body.answer.length > 300)) return res.status(400).json({ error: 'The answer must be a short text value.' });
  try {
    const sim = getSimulator();
    const result = await sim.runSimulator(body.input, { answer: body.answer, timeoutMs: 9000 });
    return res.json(result);
  } catch (error) {
    console.error('[simulator] run failed:', error?.message || 'Unknown error');
    const card = getSimulator().errorCard('Simulator error', 'The simulator could not run that command right now.', 'Try again with a shorter command such as `!ping`.');
    return res.json({ ok: false, input: body.input.slice(0, 400), frames: [{ kind: 'create', at: 0, payload: card }], final: card, awaitingPrompt: false, promptInput: null, error: 'simulator_error', durationMs: 0 });
  }
});

app.get('/invite', (req, res) => {
  if (!DISCORD_CLIENT_ID) return res.status(500).send('DISCORD_CLIENT_ID not set');
  const p = new URLSearchParams({
    client_id: DISCORD_CLIENT_ID,
    scope: 'bot applications.commands',
    permissions: '0',
  });
  res.redirect('https://discord.com/oauth2/authorize?' + p);
});

function safeNext(value) {
  const v = String(value || '');
  return /^\/(?!\/)[A-Za-z0-9_\-./?=&%]*$/.test(v) && v.length <= 120 ? v : '';
}
app.get('/login', (req, res) => {
  if (!DISCORD_CLIENT_ID) return res.status(500).send('DISCORD_CLIENT_ID not set');
  const state = crypto.randomBytes(16).toString('hex');
  req.session.oauthState = state;
  req.session.returnTo = safeNext(req.query.next);
  const p = new URLSearchParams({
    client_id: DISCORD_CLIENT_ID,
    response_type: 'code',
    redirect_uri: REDIRECT_URI,
    scope: 'identify guilds',
    state,
  });
  res.redirect('https://discord.com/oauth2/authorize?' + p);
});

app.get('/auth/callback', async (req, res) => {
  const { code, state } = req.query;
  if (!code || !state || state !== req.session.oauthState) {
    return res.status(400).send('Invalid login state. Please try again.');
  }
  delete req.session.oauthState;
  try {
    const tokenRes = await fetch(DISCORD_API + '/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: DISCORD_CLIENT_ID,
        client_secret: DISCORD_CLIENT_SECRET,
        grant_type: 'authorization_code',
        code: String(code),
        redirect_uri: REDIRECT_URI,
      }),
    });
    if (!tokenRes.ok) throw new Error('Token exchange failed: ' + tokenRes.status);
    const token = await tokenRes.json();
    const headers = { Authorization: `Bearer ${token.access_token}` };
    const [userRes, guildRes] = await Promise.all([
      fetch(DISCORD_API + '/users/@me', { headers }),
      fetch(DISCORD_API + '/users/@me/guilds', { headers }),
    ]);
    if (!userRes.ok || !guildRes.ok) throw new Error('Profile fetch failed');
    const user = await userRes.json();
    const guilds = await guildRes.json();
    const safeUser = { id: user.id, username: user.global_name || user.username, avatar: user.avatar };
    const safeGuilds = guilds.map((g) => ({
      id: g.id, name: g.name, icon: g.icon,
      manageable: !!g.owner || (BigInt(g.permissions) & 0x28n) !== 0n,
    }));
    // Capture the safe return path before regenerating the session: regenerate()
    // replaces the session object, so anything read afterwards would be lost.
    const returnTo = safeNext(req.session.returnTo);
    await new Promise((resolve, reject) => req.session.regenerate(error => error ? reject(error) : resolve()));
    req.session.user = safeUser;
    req.session.guilds = safeGuilds;
    if (returnTo) req.session.returnTo = returnTo;
    else delete req.session.returnTo;
    await new Promise((resolve, reject) => req.session.save(error => error ? reject(error) : resolve()));
    res.redirect(returnTo || '/dashboard');
  } catch (err) {
    console.error(err);
    res.status(500).send('Login failed. Please try again.');
  }
});

function requireAuth(req, res, next) {
  if (!req.session.user) return res.status(401).json({ error: 'Not logged in' });
  next();
}

app.get('/api/me', requireAuth, (req, res) => { res.setHeader('Cache-Control', 'no-store'); res.json(req.session.user); });
app.get('/api/session', (req, res) => { res.setHeader('Cache-Control', 'no-store'); res.json({ user: req.session.user || null }); });
function requireAdmin(req, res, next) {
  if (!req.session.user) return res.status(401).json({ error: 'Not logged in' });
  const admins = new Set((process.env.ADMIN_DISCORD_IDS || process.env.OWNER_IDS || '').split(/[\s,]+/).filter(Boolean));
  if (!admins.has(String(req.session.user.id))) return res.status(403).json({ error: 'Owner access only.' });
  next();
}
app.get('/api/admin/stats', requireAdmin, async (req, res) => {
  const base = String(process.env.BOT_CONTROL_URL || '').replace(/\/$/, '');
  const secret = process.env.DASHBOARD_API_SECRET;
  if (!base || !secret) return res.status(503).json({ error: 'Bot connection is not configured.' });
  try {
    const response = await fetch(base + '/owner/stats', { headers: { 'x-dashboard-secret': secret, 'x-owner-user-id': req.session.user.id }, signal: AbortSignal.timeout(15000) });
    const data = await response.json().catch(() => ({}));
    return res.status(response.status).json(data);
  } catch { return res.status(502).json({ error: 'Could not reach the bot service. It may be starting or sleeping.' }); }
});

/* ================= Payments & entitlements ================= */
const payments = require('./lib/payments');
const paymentStore = require('./lib/payment-store');
void paymentStore.init().catch((e) => console.error('[payments] store init failed:', e.message));
const paymentLimit = rateLimit({ windowMs: 60000, max: 25 });
const paymentStrictLimit = rateLimit({ windowMs: 60000, max: 10 });

function originOk(req) {
  const hosts = new Set();
  if (req.get('host')) hosts.add(req.get('host'));
  try { if (PUBLIC_BASE_URL) hosts.add(new URL(PUBLIC_BASE_URL).host); } catch { /* ignore */ }
  const sameHost = (value) => { try { return hosts.has(new URL(value).host); } catch { return false; } };
  const origin = req.get('origin');
  if (origin) return sameHost(origin);
  // Some browsers/extensions omit Origin on same-origin POSTs; accept explicit
  // same-origin fetch metadata or a same-host Referer instead of rejecting them.
  if (String(req.get('sec-fetch-site') || '').toLowerCase() === 'same-origin') return true;
  const referer = req.get('referer');
  if (referer) return sameHost(referer);
  return false;
}
function publicOrder(o) {
  const plan = payments.getPlan(o.plan);
  return {
    id: o.id, user_id: o.userId, plan: o.plan, plan_name: plan?.name || o.plan, amount_inr: o.amountInr, status: o.status, utr: o.utr,
    provider: o.provider, created_at: o.createdAt, verified_at: o.verifiedAt, granted: o.granted,
    guild_id: o.guildId, expires_at: (o.verifiedAt && plan && plan.days) ? o.verifiedAt + plan.days * 86400000 : null, note: o.note || null,
    razorpay_order_id: o.provider === 'razorpay' ? (o.providerOrderId || null) : null,
  };
}
function safeEqualStr(a, b) {
  const x = Buffer.from(String(a || '')); const y = Buffer.from(String(b || ''));
  return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y);
}
function hmacHex(secret, raw) {
  return crypto.createHmac('sha256', secret).update(raw).digest('hex');
}
function hmacValid(secret, raw, signature) {
  if (!secret || !signature) return false;
  const expected = Buffer.from(hmacHex(secret, raw), 'utf8');
  const given = Buffer.from(String(signature).trim().toLowerCase(), 'utf8');
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}
function secretHeaderOk(req) {
  const secret = process.env.DASHBOARD_API_SECRET;
  return !!secret && safeEqualStr(req.headers['x-dashboard-secret'], secret);
}

async function pushEntitlementToBot(ent, action = 'grant', attempt = 0) {
  const base = String(process.env.BOT_CONTROL_URL || '').replace(/\/$/, '');
  const secret = process.env.DASHBOARD_API_SECRET;
  if (!base || !secret) return false;
  try {
    const r = await fetch(base + '/control/entitlement', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-dashboard-secret': secret },
      body: JSON.stringify({ userId: ent.userId, guildId: ent.guildId || null, plan: ent.plan, grants: ent.grants, action }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw new Error('bot responded ' + r.status);
    return true;
  } catch (error) {
    if (attempt < 4) { setTimeout(() => { void pushEntitlementToBot(ent, action, attempt + 1); }, 5000 * (attempt + 1)).unref?.(); }
    console.warn('[payments] Bot entitlement push queued for retry:', error.message);
    return false;
  }
}

// Single granting path used by webhook auto-verification and manual approval.
// Serialized per order so duplicate webhooks/clicks cannot create two entitlements.
const grantLocks = new Map();
async function grantOrder(order, { via = 'webhook', providerPaymentId = null, note = null } = {}) {
  const key = String(order.id || '');
  if (!key) throw new Error('Order not found');
  if (grantLocks.has(key)) return grantLocks.get(key);
  const task = (async () => {
    const fresh = await paymentStore.getOrder(key);
    if (!fresh) throw new Error('Order not found');
    if (fresh.status === 'rejected') throw new Error('Order was rejected and cannot be granted');
    if (fresh.granted && fresh.status === 'verified') return fresh;
    const plan = payments.getPlan(fresh.plan);
    if (!plan) throw new Error('Unknown plan on order');
    const existing = await paymentStore.entitlementsForUser(fresh.userId);
    const already = existing.find((e) => e.paymentId === fresh.id && e.active);
    if (already) {
      return paymentStore.updateOrder(fresh.id, { status: 'verified', verified_at: fresh.verifiedAt || Date.now(), granted: 1, provider_payment_id: providerPaymentId || fresh.providerPaymentId || null, verified_by: via, note: note ?? fresh.note });
    }
    const expiresAt = plan.days ? Date.now() + plan.days * 86400000 : null;
    const ent = await paymentStore.addEntitlement({ userId: fresh.userId, guildId: fresh.guildId, plan: fresh.plan, grants: plan.grants, paymentId: fresh.id, source: via, expiresAt });
    const updated = await paymentStore.updateOrder(fresh.id, { status: 'verified', verified_at: Date.now(), granted: 1, provider_payment_id: providerPaymentId || fresh.providerPaymentId || null, verified_by: via, note });
    void pushEntitlementToBot(ent, 'grant');
    console.log('[payments] Order ' + fresh.id + ' verified via ' + via + '; entitlement granted to ' + fresh.userId + (fresh.guildId ? ' for guild ' + fresh.guildId : ' (global)'));
    return updated;
  })().finally(() => { grantLocks.delete(key); });
  grantLocks.set(key, task);
  return task;
}

app.get('/api/payment/config', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const upi = payments.upiConfig(); const gw = payments.gatewayConfig();
  const autoVerification = payments.autoVerificationEnabled();
  const razorpayCheckout = payments.razorpayCheckoutEnabled();
  res.json({
    upi: { id: upi.upi_id, configured: upi.configured, payee_name: upi.payee_name },
    plans: payments.PLAN_LIST.map((p) => ({ id: p.id, name: p.name, price: p.price, period: p.period, days: p.days, tag: p.tag, description: p.description, grants: p.grants })),
    gateway_enabled: payments.gatewayEnabled(),
    auto_verification: autoVerification,
    webhook_configured: autoVerification,
    razorpay_enabled: razorpayCheckout,
    razorpay_key_id: razorpayCheckout ? gw.razorpay_key_id : null,
  });
});

async function createRazorpayOrder(order, keyId, keySecret) {
  try {
    const r = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Basic ' + Buffer.from(keyId + ':' + keySecret).toString('base64') },
      body: JSON.stringify({ amount: order.amountInr * 100, currency: 'INR', receipt: order.id, notes: { order_id: order.id, user_id: order.userId, plan: order.plan } }),
      signal: AbortSignal.timeout(9000),
    });
    if (!r.ok) throw new Error('Razorpay order failed: HTTP ' + r.status);
    const data = await r.json();
    return data?.id ? data : null;
  } catch (error) { console.warn('[payments] Razorpay order creation skipped:', error.message); return null; }
}

app.post('/api/payment/order', paymentLimit, requireAuth, async (req, res) => {
  if (!originOk(req)) return res.status(403).json({ error: 'Request origin check failed.' });
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const plan = payments.getPlan(body.plan);
  if (!plan) return res.status(400).json({ error: 'Choose a valid plan.' });
  const upi = payments.upiConfig(); const gw = payments.gatewayConfig();
  const razorpayReady = payments.razorpayCheckoutEnabled();
  if (!upi.configured && !razorpayReady) return res.status(503).json({ error: 'Payments are not configured yet. Please try again later.' });
  let guildId = null;
  if (body.guildId) {
    guildId = String(body.guildId);
    const g = (req.session.guilds || []).find((x) => x.id === guildId && x.manageable);
    if (!g) return res.status(403).json({ error: 'You can only buy Premium for a server you manage.' });
  } else if (plan.grants.includes('premium')) {
    return res.status(400).json({ error: 'Choose a server for this plan.' });
  }
  try {
    let order = await paymentStore.createOrder({ userId: req.session.user.id, guildId, plan: plan.id, amountInr: plan.price, provider: 'upi' });
    let gatewayOrderId = null;
    if (razorpayReady) {
      const rz = await createRazorpayOrder(order, gw.razorpay_key_id, gw.razorpay_key_secret);
      if (rz) { gatewayOrderId = rz.id; order = await paymentStore.updateOrder(order.id, { provider: 'razorpay', provider_order_id: rz.id }); }
      else if (!upi.configured) {
        await paymentStore.updateOrder(order.id, { status: 'rejected', note: 'Razorpay order creation failed' }).catch(() => {});
        return res.status(502).json({ error: 'Razorpay checkout is unavailable right now. Please try again later.' });
      }
    }
    const link = upi.configured ? payments.upiLink({ upiId: upi.upi_id, payeeName: upi.payee_name, amount: plan.price, orderId: order.id }) : null;
    res.status(201).json({
      order: publicOrder(order), upi_link: link, upi_id: upi.upi_id, payee_name: upi.payee_name,
      razorpay_order_id: gatewayOrderId, razorpay_key_id: gatewayOrderId ? gw.razorpay_key_id : null,
      razorpay_amount: gatewayOrderId ? plan.price * 100 : null,
      auto_verification: payments.autoVerificationEnabled(),
    });
  } catch (error) { console.error('[payments] order failed:', error.message); res.status(500).json({ error: 'Could not create the order. Please retry.' }); }
});

app.post('/api/payment/utr', paymentStrictLimit, requireAuth, async (req, res) => {
  if (!originOk(req)) return res.status(403).json({ error: 'Request origin check failed.' });
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const utr = payments.cleanUtr(body.utr);
  if (!payments.validUtr(utr)) return res.status(400).json({ error: 'Enter the UTR / transaction reference (12–22 characters, digits or letters) from your payment app.' });
  try {
    const order = await paymentStore.getOrder(String(body.orderId || ''));
    if (!order || order.userId !== req.session.user.id) return res.status(404).json({ error: 'Order not found.' });
    if (!['pending', 'awaiting_verification'].includes(order.status)) return res.status(409).json({ error: 'This order can no longer accept a UTR (status: ' + order.status + ').' });
    const dup = await paymentStore.findOrderByUtr(utr);
    if (dup && dup.id !== order.id) return res.status(409).json({ error: 'That UTR has already been submitted for another order.' });
    let updated;
    try { updated = await paymentStore.updateOrder(order.id, { utr, status: 'awaiting_verification' }); }
    catch (error) {
      if (/unique|constraint/i.test(String(error && error.message))) return res.status(409).json({ error: 'That UTR has already been submitted for another order.' });
      throw error;
    }
    res.json({ ok: true, order: publicOrder(updated), message: 'UTR submitted. Your payment is queued for verification.' });
  } catch (error) { console.error('[payments] utr failed:', error.message); res.status(500).json({ error: 'Could not submit the UTR. Please retry.' }); }
});

app.get('/api/payment/orders', requireAuth, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const orders = await paymentStore.ordersByUser(req.session.user.id, 30);
    const entitlements = await paymentStore.entitlementsForUser(req.session.user.id);
    const now = Date.now();
    res.json({
      orders: orders.map(publicOrder),
      entitlements: entitlements.filter((e) => e.active && (e.expiresAt == null || e.expiresAt > now)).map((e) => ({ id: e.id, plan: e.plan, guild_id: e.guildId, grants: e.grants, expires_at: e.expiresAt, active: e.active })),
      auto_verification: payments.autoVerificationEnabled(),
    });
  } catch (error) { console.error('[payments] orders failed:', error.message); res.status(500).json({ error: 'Could not load orders.' }); }
});

// Gateway webhook: generic HMAC (x-payment-signature) or Razorpay (x-razorpay-signature).
app.post('/api/payment/webhook', async (req, res) => {
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {}));
  const gw = payments.gatewayConfig();
  const genericSig = req.headers['x-payment-signature'] || req.headers['x-webhook-signature'];
  const razorSig = req.headers['x-razorpay-signature'];
  const genericOk = !!genericSig && hmacValid(gw.webhook_secret, raw, genericSig);
  const razorOk = !!razorSig && hmacValid(gw.razorpay_webhook_secret, raw, razorSig);
  if (!genericOk && !razorOk) return res.status(401).json({ error: 'Invalid webhook signature.' });
  let payload; try { payload = JSON.parse(raw.toString('utf8')); } catch { return res.status(400).json({ error: 'Invalid JSON body.' }); }
  try {
    let orderId = null, paymentId = null, paid = false, amount = null;
    if (razorOk) {
      const ev = String(payload.event || '');
      const entity = payload.payload?.payment?.entity || {};
      orderId = entity.notes?.order_id || null;
      paymentId = entity.id || null;
      amount = Number(entity.amount);
      paid = ['payment.captured', 'payment.authorized', 'order.paid'].includes(ev) && ['captured', 'authorized'].includes(String(entity.status || 'captured'));
    } else {
      orderId = payload.order_id || payload.orderId || null;
      paymentId = payload.payment_id || payload.paymentId || null;
      amount = payload.amount == null ? null : Number(payload.amount);
      paid = ['paid', 'captured', 'success', 'verified'].includes(String(payload.status || '').toLowerCase());
    }
    if (!orderId) return res.status(400).json({ error: 'Webhook is missing the order reference.' });
    let order = await paymentStore.getOrder(String(orderId));
    if (!order && razorOk) {
      const all = await paymentStore.allOrders(500);
      order = all.find((o) => o.providerOrderId && o.providerOrderId === String(payload.payload?.payment?.entity?.order_id || '')) || null;
    }
    if (!order) return res.status(404).json({ error: 'Order not found.' });
    if (order.status === 'rejected') return res.status(409).json({ error: 'Order was rejected and cannot be verified by webhook.' });
    if (!paid) return res.json({ ok: true, ignored: true, status: order.status });
    if (amount != null) {
      const expected = razorOk ? order.amountInr * 100 : order.amountInr;
      if (!Number.isFinite(amount) || amount < expected) return res.status(400).json({ error: 'Paid amount is less than the order amount.' });
    }
    const updated = await grantOrder(order, { via: razorOk ? 'razorpay-webhook' : 'webhook', providerPaymentId: paymentId });
    return res.json({ ok: true, order_id: updated.id, status: updated.status, granted: updated.granted });
  } catch (error) { console.error('[payments] webhook failed:', error.message); return res.status(500).json({ error: 'Webhook processing failed.' }); }
});

function requireAdminOrSecret(req, res, next) {
  if (secretHeaderOk(req)) return next();
  return requireAdmin(req, res, next);
}
app.get('/api/admin/payments', requireAdminOrSecret, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const orders = await paymentStore.allOrders(300);
    const adminGw = payments.gatewayConfig();
    res.json({ orders: orders.map(publicOrder), auto_verification: payments.autoVerificationEnabled(), gateway: { razorpay: payments.razorpayCheckoutEnabled(), webhook_secret: Boolean(adminGw.webhook_secret || adminGw.razorpay_webhook_secret) } });
  } catch (error) { res.status(500).json({ error: 'Could not load payments.' }); }
});
app.post('/api/admin/payments/:id/:action', requireAdminOrSecret, async (req, res) => {
  if (!secretHeaderOk(req) && !originOk(req)) return res.status(403).json({ error: 'Request origin check failed.' });
  const action = req.params.action;
  if (!['verify', 'reject'].includes(action)) return res.status(404).json({ error: 'Unknown action.' });
  try {
    const order = await paymentStore.getOrder(String(req.params.id));
    if (!order) return res.status(404).json({ error: 'Order not found.' });
    const by = secretHeaderOk(req) ? 'admin-api' : String(req.session.user?.id || 'admin');
    if (action === 'verify') {
      if (order.status === 'rejected') return res.status(409).json({ error: 'Rejected orders cannot be verified. Ask the user to create a new order.' });
      const updated = await grantOrder(order, { via: 'manual:' + by, note: req.body?.note ? String(req.body.note).slice(0, 200) : null });
      return res.json({ ok: true, order: publicOrder(updated) });
    }
    if (order.status === 'verified') return res.status(409).json({ error: 'Verified orders cannot be rejected.' });
    await paymentStore.revokeForPayment(order.id);
    const updated = await paymentStore.updateOrder(order.id, { status: 'rejected', granted: 0, verified_by: 'manual:' + by, note: req.body?.note ? String(req.body.note).slice(0, 200) : 'Rejected' });
    return res.json({ ok: true, order: publicOrder(updated) });
  } catch (error) { console.error('[payments] admin action failed:', error.message); res.status(500).json({ error: 'Action failed.' }); }
});
/* ================= Owner admin console (flags, broadcast, activity) ================= */
async function forwardOwner(req, res, pathSuffix, method = 'GET', body = null) {
  const base = String(process.env.BOT_CONTROL_URL || '').replace(/\/$/, '');
  const secret = process.env.DASHBOARD_API_SECRET;
  if (!base || !secret) return res.status(503).json({ error: 'Bot connection is not configured.' });
  try {
    const r = await fetch(base + pathSuffix, {
      method, headers: { 'x-dashboard-secret': secret, 'x-owner-user-id': req.session.user.id, ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(method === 'POST' && pathSuffix === '/owner/broadcast' ? 120000 : 20000),
    });
    const data = await r.json().catch(() => ({ error: 'The bot returned an unreadable response.' }));
    return res.status(r.status).json(data);
  } catch (error) {
    return res.status(502).json({ error: error.name === 'TimeoutError' || error.name === 'AbortError' ? 'The bot took too long to respond.' : 'Could not connect to the bot service.' });
  }
}
app.get('/api/admin/flags', requireAdmin, (req, res) => forwardOwner(req, res, '/owner/flags', 'GET'));
app.put('/api/admin/flags', requireAdmin, (req, res) => {
  if (!originOk(req)) return res.status(403).json({ error: 'Request origin check failed.' });
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const body = {};
  for (const k of ['maintenance', 'musicEnabled']) if (b[k] !== undefined) body[k] = b[k];
  if (b.maintenanceMessage !== undefined) body.maintenanceMessage = String(b.maintenanceMessage).slice(0, 300);
  return forwardOwner(req, res, '/owner/flags', 'POST', body);
});
app.post('/api/admin/broadcast', requireAdmin, (req, res) => {
  if (!originOk(req)) return res.status(403).json({ error: 'Request origin check failed.' });
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const message = String(b.message || '').trim();
  if (!message || message.length > 1500) return res.status(400).json({ error: 'Message must be 1 to 1500 characters.' });
  if (b.guildId && !/^\d{17,20}$/.test(String(b.guildId))) return res.status(400).json({ error: 'Invalid server ID.' });
  return forwardOwner(req, res, '/owner/broadcast', 'POST', { message, guildId: b.guildId ? String(b.guildId) : null });
});
app.post('/api/admin/guilds/:guildId/leave', requireAdmin, (req, res) => {
  if (!originOk(req)) return res.status(403).json({ error: 'Request origin check failed.' });
  if (!/^\d{17,20}$/.test(req.params.guildId)) return res.status(400).json({ error: 'Invalid server ID.' });
  return forwardOwner(req, res, '/owner/guild/' + req.params.guildId + '/leave', 'POST', {});
});
app.get('/api/admin/activity', requireAdmin, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  let activity = [];
  try {
    const base = String(process.env.BOT_CONTROL_URL || '').replace(/\/$/, '');
    const secret = process.env.DASHBOARD_API_SECRET;
    if (base && secret) {
      const r = await fetch(base + '/owner/activity', { headers: { 'x-dashboard-secret': secret, 'x-owner-user-id': req.session.user.id }, signal: AbortSignal.timeout(12000) });
      if (r.ok) { const d = await r.json(); if (Array.isArray(d.activity)) activity = d.activity; }
    }
  } catch { /* bot offline: fall back to payment activity */ }
  try {
    const orders = await paymentStore.allOrders(30);
    for (const o of orders) {
      if (o.status === 'pending') continue;
      activity.push({ at: o.verifiedAt || o.createdAt, type: 'payment', text: 'Order ' + o.id + ' · ' + o.plan + ' · ₹' + o.amountInr + ' · ' + o.status + (o.utr ? ' · UTR ' + o.utr : ''), by: o.verifiedBy || o.userId });
    }
  } catch { /* ignore */ }
  activity.sort((a, b) => (b.at || 0) - (a.at || 0));
  res.json({ activity: activity.slice(0, 80), flags: await (async () => { try { const base = String(process.env.BOT_CONTROL_URL || '').replace(/\/$/, ''); const secret = process.env.DASHBOARD_API_SECRET; const r = await fetch(base + '/owner/flags', { headers: { 'x-dashboard-secret': secret, 'x-owner-user-id': req.session.user.id }, signal: AbortSignal.timeout(8000) }); if (r.ok) return (await r.json()).flags; } catch { /* ignore */ } return null; })() });
});

app.get('/api/internal/entitlements', (req, res) => {
  if (!secretHeaderOk(req)) return res.status(401).json({ error: 'Unauthorized' });
  paymentStore.allActiveEntitlements().then((list) => res.json({ entitlements: list.map((e) => ({ userId: e.userId, guildId: e.guildId, plan: e.plan, grants: e.grants, expiresAt: e.expiresAt })) })).catch(() => res.status(500).json({ error: 'Could not load entitlements.' }));
});

/* ================= Real-time guild settings ================= */
const guildEvents = new Map(); // guildId -> Set(res)
function broadcastGuild(guildId, payload) {
  const set = guildEvents.get(String(guildId)); if (!set) return;
  const line = 'event: settings\ndata: ' + JSON.stringify(payload) + '\n\n';
  for (const r of set) { try { r.write(line); } catch { set.delete(r); } }
}
async function forwardSettings(req, res, method) {
  const base = String(process.env.BOT_CONTROL_URL || '').replace(/\/$/, '');
  const secret = process.env.DASHBOARD_API_SECRET;
  if (!base || !secret) return res.status(503).json({ error: 'Dashboard-to-bot connection is not configured yet.' });
  const body = method === 'PUT' ? { settings: (req.body && typeof req.body === 'object' && req.body.settings) || req.body || {} } : null;
  try {
    const response = await fetch(base + '/control/guild/' + encodeURIComponent(req.params.guildId), {
      method: method === 'PUT' ? 'POST' : 'GET',
      headers: { 'x-dashboard-secret': secret, 'x-discord-user-id': req.session.user.id, ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(20000),
    });
    const data = await response.json().catch(() => ({ error: 'The bot returned an unreadable response.' }));
    if (method === 'PUT' && response.ok) {
      res.setHeader('Cache-Control', 'no-store');
      broadcastGuild(req.params.guildId, { at: Date.now(), by: req.session.user.id, settings: data.settings, changed: data.changed || [] });
    }
    return res.status(response.status).json(data);
  } catch (error) {
    return res.status(502).json({ error: error.name === 'TimeoutError' || error.name === 'AbortError' ? 'The bot took too long to respond. Please retry.' : 'Could not connect to the bot service.' });
  }
}
app.get('/api/guilds/:guildId/settings', requireAuth, manageableGuild, (req, res) => forwardSettings(req, res, 'GET'));
app.put('/api/guilds/:guildId/settings', requireAuth, manageableGuild, (req, res) => {
  if (!originOk(req)) return res.status(403).json({ error: 'Request origin check failed.' });
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) return res.status(400).json({ error: 'Request body must be a JSON object.' });
  return forwardSettings(req, res, 'PUT');
});
app.get('/api/guilds/:guildId/events', requireAuth, manageableGuild, (req, res) => {
  const guildId = String(req.params.guildId);
  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
  res.write('retry: 5000\n\n');
  if (!guildEvents.has(guildId)) guildEvents.set(guildId, new Set());
  guildEvents.get(guildId).add(res);
  const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch { /* closed */ } }, 25000);
  req.on('close', () => { clearInterval(ping); const set = guildEvents.get(guildId); if (set) { set.delete(res); if (!set.size) guildEvents.delete(guildId); } });
});

app.get('/api/guilds', requireAuth, (req, res) => { res.setHeader('Cache-Control', 'no-store'); res.json(req.session.guilds || []); });

function manageableGuild(req, res, next) {
  const guild = (req.session.guilds || []).find(g => g.id === String(req.params.guildId) && g.manageable);
  if (!guild) return res.status(403).json({ error: 'You do not have Manage Server access to this guild.' });
  next();
}
async function forwardBotControl(req, res) {
  const base = String(process.env.BOT_CONTROL_URL || '').replace(/\/$/, '');
  const secret = process.env.DASHBOARD_API_SECRET;
  if (!base || !secret) return res.status(503).json({ error: 'Dashboard-to-bot connection is not configured yet.' });
  const controller = new AbortController(); const timeout = setTimeout(() => controller.abort(), 90000);
  try {
    const response = await fetch(base + '/control/guild/' + encodeURIComponent(req.params.guildId), {
      method: req.method, headers: { 'x-dashboard-secret': secret, 'x-discord-user-id': req.session.user.id, ...(req.method === 'POST' ? { 'content-type': 'application/json' } : {}) },
      ...(req.method === 'POST' ? { body: JSON.stringify(req.body || {}) } : {}), signal: controller.signal
    });
    const data = await response.json().catch(() => ({ error: 'The bot returned an unreadable response.' }));
    return res.status(response.status).json(data);
  } catch (error) {
    return res.status(502).json({ error: error.name === 'AbortError' ? 'The bot took too long to wake up. Please retry.' : 'Could not connect to the bot service.' });
  } finally { clearTimeout(timeout); }
}
app.get('/api/guilds/:guildId/control', requireAuth, manageableGuild, forwardBotControl);
app.post('/api/guilds/:guildId/control', requireAuth, manageableGuild, (req, res, next) => {
  const expectedOrigin = `${req.protocol}://${req.get('host')}`;
  if (req.get('origin') !== expectedOrigin) return res.status(403).json({ error: 'Request origin check failed.' });
  next();
}, forwardBotControl);

app.get('/logout', (req, res) => req.session.destroy(() => res.redirect('/')));

// Keep internal stack traces and provider details out of public responses.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const malformedJson = err instanceof SyntaxError && err.status === 400 && 'body' in err;
  if (malformedJson) return res.status(400).json({ error: 'Invalid JSON request body.' });
  console.error('[web error]', req.method, req.path, err?.message || 'Unknown error');
  return res.status(500).json({ error: 'An internal server error occurred. Please retry.' });
});

const port = process.env.PORT || 3000;
async function start() {
  if (sessionSql) {
    await sessionStore.init();
    console.log('[web] Persistent PostgreSQL session store enabled.');
  } else if (sessionStore) {
    console.log('[web] Persistent SQLite session store enabled: ' + sessionStore.file);
  } else {
    console.log('[web] Local SQLite session store unavailable' + (sessionStoreError ? ' (' + sessionStoreError + ')' : '') + '; using in-memory sessions.');
  }
  if (sessionSecret.source === 'file') console.log('[web] Persistent local session signing key enabled.');
  else if (sessionSecret.source === 'ephemeral') console.log('[web] Ephemeral session signing key in use for this process.');
  app.listen(port, () => console.log('Uranium web running on port ' + port));
}
start().catch(error => { console.error('[web] Startup failed:', error.message); process.exit(1); });

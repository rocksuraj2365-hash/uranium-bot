// Boots the real Express server on a temp DATA_DIR and verifies payment webhook
// verification, admin endpoints, internal entitlement sync and public pages.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const assert = require('assert');
const { spawn } = require('child_process');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'uranium-srv-'));
const port = 39000 + Math.floor(Math.random() * 500);
const SECRET = 'smoke-webhook-secret';
process.env.DATA_DIR = tmp;

const store = require('../lib/payment-store');

(async () => {
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, DATA_DIR: tmp, PORT: String(port), UPI_ID: 'smoke@upi', PAYMENT_WEBHOOK_SECRET: SECRET, DASHBOARD_API_SECRET: 'dash-secret', SESSION_SECRET: 'x'.repeat(40), PUBLIC_BASE_URL: 'http://127.0.0.1:' + port },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = ''; child.stdout.on('data', (d) => { logs += d; }); child.stderr.on('data', (d) => { logs += d; });
  const base = 'http://127.0.0.1:' + port;
  const wait = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { try { const r = await fn(); if (r) return r; } catch { /* retry */ } await new Promise((r) => setTimeout(r, 200)); } throw new Error('Server did not start: ' + logs.slice(-500)); };
  try {
    await wait(async () => (await fetch(base + '/health')).ok);

    // Public pages and config
    for (const p of ['/', '/premium', '/premium.js', '/qrcode.js', '/dashboard', '/health', '/admin.js']) {
      const r = await fetch(base + p); assert.strictEqual(r.status, 200, p + ' must be 200');
    }
    const adminPage = await fetch(base + '/admin', { redirect: 'manual' });
    assert.ok([301, 302, 303, 307, 403].includes(adminPage.status), '/admin must require login (got ' + adminPage.status + ')');
    const sess = await (await fetch(base + '/api/session')).json();
    assert.strictEqual(sess.user, null, 'logged-out session must return user:null without 401');
    const cfg = await (await fetch(base + '/api/payment/config')).json();
    assert.strictEqual(cfg.upi.id, 'smoke@upi'); assert.strictEqual(cfg.upi.configured, true);
    assert.strictEqual(cfg.gateway_enabled, true); assert.strictEqual(cfg.plans.length, 4);
    assert.ok(!JSON.stringify(cfg).includes(SECRET));

    // Auth requirements
    assert.strictEqual((await fetch(base + '/api/payment/orders')).status, 401);
    assert.strictEqual((await fetch(base + '/api/payment/order', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"plan":"noprefix"}' })).status, 401);
    assert.strictEqual((await fetch(base + '/api/guilds/123456789012345678/settings')).status, 401);
    assert.strictEqual((await fetch(base + '/api/admin/payments')).status, 401);
    assert.strictEqual((await fetch(base + '/api/internal/entitlements')).status, 401);
    assert.strictEqual((await fetch(base + '/api/admin/flags')).status, 401);
    assert.strictEqual((await fetch(base + '/api/admin/activity')).status, 401);
    assert.strictEqual((await fetch(base + '/api/admin/broadcast', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"message":"hi"}' })).status, 401);
    assert.strictEqual((await fetch(base + '/api/admin/guilds/123456789012345678/leave', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401);

    // Admin list with dashboard secret
    const admin = await fetch(base + '/api/admin/payments', { headers: { 'x-dashboard-secret': 'dash-secret' } });
    assert.strictEqual(admin.status, 200);

    // Create an order directly in the shared store, then verify it through the signed webhook.
    const order = await store.createOrder({ userId: '111111111111111111', guildId: '222222222222222222', plan: 'premium_monthly', amountInr: 39 });
    const body = JSON.stringify({ order_id: order.id, payment_id: 'pay_test_1', status: 'paid', amount: 39 });
    const bad = await fetch(base + '/api/payment/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'x-payment-signature': 'deadbeef' }, body });
    assert.strictEqual(bad.status, 401);
    const sig = crypto.createHmac('sha256', SECRET).update(body).digest('hex');
    const okRes = await fetch(base + '/api/payment/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'x-payment-signature': sig }, body });
    assert.strictEqual(okRes.status, 200, await okRes.clone().text());
    const okJson = await okRes.json();
    assert.strictEqual(okJson.status, 'verified'); assert.strictEqual(okJson.granted, true);
    const verified = await store.getOrder(order.id);
    assert.strictEqual(verified.status, 'verified'); assert.strictEqual(verified.granted, true);
    const ents = await store.allActiveEntitlements();
    assert.strictEqual(ents.length, 1); assert.deepStrictEqual(ents[0].grants, ['premium', 'noprefix']);
    assert.strictEqual(ents[0].expiresAt > Date.now() + 29 * 86400000, true);

    // Underpaid webhook is refused and does not grant
    const order2 = await store.createOrder({ userId: '111111111111111113', guildId: null, plan: 'noprefix', amountInr: 20 });
    const body2 = JSON.stringify({ order_id: order2.id, payment_id: 'pay_test_2', status: 'paid', amount: 5 });
    const sig2 = crypto.createHmac('sha256', SECRET).update(body2).digest('hex');
    const under = await fetch(base + '/api/payment/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'x-payment-signature': sig2 }, body: body2 });
    assert.strictEqual(under.status, 400);
    assert.strictEqual((await store.getOrder(order2.id)).status, 'pending');

    // Internal entitlement sync endpoint returns the granted entitlement
    const internal = await (await fetch(base + '/api/internal/entitlements', { headers: { 'x-dashboard-secret': 'dash-secret' } })).json();
    assert.strictEqual(internal.entitlements.length, 1);
    assert.strictEqual(internal.entitlements[0].userId, '111111111111111111');

    // Manual admin verify grants a pending order
    const order3 = await store.createOrder({ userId: '111111111111111114', guildId: '222222222222222222', plan: 'noprefix', amountInr: 20 });
    const mv = await fetch(base + '/api/admin/payments/' + order3.id + '/verify', { method: 'POST', headers: { 'x-dashboard-secret': 'dash-secret', 'content-type': 'application/json' }, body: '{}' });
    assert.strictEqual(mv.status, 200, await mv.clone().text());
    assert.strictEqual((await store.getOrder(order3.id)).status, 'verified');
    const rej = await fetch(base + '/api/admin/payments/' + order3.id + '/reject', { method: 'POST', headers: { 'x-dashboard-secret': 'dash-secret', 'content-type': 'application/json' }, body: '{}' });
    assert.strictEqual(rej.status, 409, 'verified orders cannot be rejected');

    await store.close();
    console.log('Server API smoke tests passed (pages, config, webhook signature + instant grant, underpay refusal, admin verify, internal sync).');
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 400));
    try { child.kill('SIGKILL'); } catch { /* ignore */ }
  }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

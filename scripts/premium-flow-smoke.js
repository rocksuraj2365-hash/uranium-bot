// End-to-end premium checkout smoke test: OAuth returnTo, logged-in order,
// UTR submission, duplicate protection, concurrent admin verify idempotency.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const assert = require('assert');
const { spawn } = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'uranium-premium-'));
const port = 40000 + Math.floor(Math.random() * 2000);
const base = 'http://127.0.0.1:' + port;
const SECRET = 'x'.repeat(40);
const mockPath = path.join(tmp, 'mock-discord.cjs');
fs.writeFileSync(mockPath, `
const realFetch = global.fetch;
global.fetch = async (url, opts) => {
  const u = String(url);
  const json = (obj) => new Response(JSON.stringify(obj), { status: 200, headers: { 'content-type': 'application/json' } });
  if (u === 'https://discord.com/api/v10/oauth2/token') return json({ access_token: 'mock-token', token_type: 'Bearer' });
  if (u === 'https://discord.com/api/v10/users/@me') return json({ id: '111111111111111111', username: 'tester', global_name: 'Tester', avatar: null });
  if (u === 'https://discord.com/api/v10/users/@me/guilds') return json([{ id: '222222222222222222', name: 'Test Server', icon: null, owner: true, permissions: '0' }]);
  return realFetch(url, opts);
};
`);
const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
  env: {
    ...process.env, DATA_DIR: tmp, PORT: String(port), UPI_ID: '9547524280@fam',
    DISCORD_CLIENT_ID: '123456789012345678', DISCORD_CLIENT_SECRET: 'mock-secret',
    SESSION_SECRET: SECRET, PUBLIC_BASE_URL: base, DASHBOARD_API_SECRET: 'dash-secret',
    PAYMENT_WEBHOOK_SECRET: 'premium-smoke-webhook', BOT_CONTROL_URL: '', NODE_OPTIONS: '--require ' + mockPath,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let logs = ''; child.stdout.on('data', (d) => { logs += d; }); child.stderr.on('data', (d) => { logs += d; });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  try {
    let up = false;
    for (let i = 0; i < 80; i++) { try { if ((await fetch(base + '/health')).ok) { up = true; break; } } catch { /* retry */ } await wait(150); }
    assert.ok(up, 'server did not start: ' + logs.slice(-400));

    const cfg = await (await fetch(base + '/api/payment/config')).json();
    assert.deepStrictEqual(cfg.plans.map((p) => p.days), [30, 30, 365, null], 'plans must expose days');
    assert.strictEqual(cfg.auto_verification, true, 'webhook secret enables automatic verification');
    assert.strictEqual(cfg.gateway_enabled, true);

    // OAuth login keeps the safe return path across session regeneration.
    const login = await fetch(base + '/login?next=' + encodeURIComponent('/premium?plan=premium_monthly'), { redirect: 'manual' });
    assert.strictEqual(login.status, 302);
    const authorize = new URL(login.headers.get('location'));
    assert.strictEqual(authorize.hostname, 'discord.com');
    const state = authorize.searchParams.get('state');
    assert.ok(state);
    const cookie1 = (login.headers.get('set-cookie') || '').split(';')[0];
    assert.ok(cookie1.startsWith('connect.sid='));
    const callback = await fetch(base + '/auth/callback?code=mock&state=' + encodeURIComponent(state), { headers: { cookie: cookie1 }, redirect: 'manual' });
    assert.strictEqual(callback.status, 302);
    assert.strictEqual(callback.headers.get('location'), '/premium?plan=premium_monthly', 'login must return to premium checkout');
    const cookie2 = (callback.headers.get('set-cookie') || '').split(';')[0];
    assert.ok(cookie2.startsWith('connect.sid='));
    const session = await (await fetch(base + '/api/session', { headers: { cookie: cookie2 } })).json();
    assert.strictEqual(session.user.username, 'Tester');
    const guilds = await (await fetch(base + '/api/guilds', { headers: { cookie: cookie2 } })).json();
    assert.strictEqual(guilds[0].manageable, true);

    const orderReq = (body, headers) => fetch(base + '/api/payment/order', {
      method: 'POST', headers: { cookie: cookie2, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
    });
    const o1 = await orderReq({ plan: 'premium_monthly', guildId: '222222222222222222' }, { origin: base });
    assert.strictEqual(o1.status, 201, await o1.clone().text());
    const order1 = (await o1.json()).order;
    assert.strictEqual(order1.status, 'pending'); assert.strictEqual(order1.amount_inr, 39);
    assert.strictEqual((await orderReq({ plan: 'premium_monthly', guildId: '999999999999999999' }, { origin: base })).status, 403);
    assert.strictEqual((await orderReq({ plan: 'noprefix' }, { origin: 'https://evil.example' })).status, 403);
    const o2 = await orderReq({ plan: 'noprefix' }, { 'sec-fetch-site': 'same-origin' });
    assert.strictEqual(o2.status, 201, 'same-origin fetch metadata fallback must work');
    const order2 = (await o2.json()).order;
    const o3 = await orderReq({ plan: 'noprefix' }, { referer: base + '/premium' });
    assert.strictEqual(o3.status, 201, 'same-host Referer fallback must work');

    const utrReq = (body) => fetch(base + '/api/payment/utr', { method: 'POST', headers: { cookie: cookie2, 'content-type': 'application/json', origin: base }, body: JSON.stringify(body) });
    assert.strictEqual((await utrReq({ orderId: order1.id, utr: 'abc' })).status, 400);
    const u1 = await utrReq({ orderId: order1.id, utr: '4023 1234 5678' });
    assert.strictEqual(u1.status, 200, await u1.clone().text());
    assert.strictEqual((await u1.json()).order.status, 'awaiting_verification');
    assert.strictEqual((await utrReq({ orderId: order2.id, utr: '402312345678' })).status, 409, 'duplicate UTR must be rejected');

    // Concurrent approvals must grant exactly one entitlement.
    const verify = () => fetch(base + '/api/admin/payments/' + order1.id + '/verify', { method: 'POST', headers: { 'x-dashboard-secret': 'dash-secret', 'content-type': 'application/json' }, body: '{}' });
    const [v1, v2] = await Promise.all([verify(), verify()]);
    assert.strictEqual(v1.status, 200); assert.strictEqual(v2.status, 200);
    const internal = await (await fetch(base + '/api/internal/entitlements', { headers: { 'x-dashboard-secret': 'dash-secret' } })).json();
    assert.strictEqual(internal.entitlements.length, 1, 'concurrent verify must not duplicate entitlements');
    const mine = await (await fetch(base + '/api/payment/orders', { headers: { cookie: cookie2 } })).json();
    assert.strictEqual(mine.entitlements.length, 1);
    assert.ok(mine.entitlements[0].expires_at > Date.now() + 29 * 86400000);
    assert.strictEqual(mine.orders.find((o) => o.id === order1.id).status, 'verified');
    assert.strictEqual(mine.orders.find((o) => o.id === order2.id).status, 'pending');
    assert.strictEqual((await fetch(base + '/api/admin/payments/' + order1.id + '/reject', { method: 'POST', headers: { 'x-dashboard-secret': 'dash-secret', 'content-type': 'application/json' }, body: '{}' })).status, 409);
    assert.strictEqual((await utrReq({ orderId: order1.id, utr: '402312345679' })).status, 409, 'verified orders must not accept another UTR');

    console.log('Premium flow smoke tests passed (OAuth returnTo, logged-in order, UTR validation, duplicate protection, concurrent verify idempotency).');
  } finally {
    child.kill('SIGTERM'); await wait(350); try { child.kill('SIGKILL'); } catch { /* ignore */ }
  }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

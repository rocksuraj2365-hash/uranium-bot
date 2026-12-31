// Static regression checks for the mobile simulator layout and premium checkout fixes.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const sim = read('simulator.html'); const simJs = read('simulator.js');
const prem = read('premium.html'); const premJs = read('premium.js'); const css = read('site.css');

// Simulator mobile drawer + responsive layout
for (const token of ['id="openDrawer"', 'id="closeDrawer"', 'id="drawerOverlay"', 'aria-controls="simSidebar"', 'height: 100dvh', 'env(safe-area-inset-bottom)', '.sim-shell.drawer-open .sidebar', '.sim-shell.drawer-open .drawer-overlay', '@media (max-width: 640px)', '.rail { display: none; }', '.chat { grid-column: 1;']) {
  assert.ok(sim.includes(token), 'simulator.html missing: ' + token);
}
assert.ok(/@media \(max-width: 1024px\)[\s\S]*?position: fixed;[\s\S]*?translateX\(-105%\)/.test(sim), 'tablet sidebar must be an off-canvas drawer');
assert.ok(sim.includes('.cv2-row .cv2-btn { flex: 1 1 auto;'), 'mobile CV2 buttons must wrap/fill');
assert.ok(sim.includes('.cv2-select { flex: 1 1 100%;'), 'mobile select must fit');
assert.ok(simJs.includes('drawer-open') && simJs.includes("event.key === 'Escape'"), 'drawer JS toggle missing');
assert.ok(!/\.sim-shell \{ grid-template-columns: 0 minmax\(0, 1fr\);/.test(sim), 'old zero-width mobile grid bug must stay removed');

// Premium: dynamically rendered cards/banner must not use scroll-reveal (opacity 0 trap)
assert.ok(!premJs.includes("'plan-card reveal"), 'plan cards must not use .reveal');
assert.ok(!premJs.includes("premium-status reveal"), 'banner must not use .reveal');
assert.ok(!prem.includes('class="premium-status reveal"'), 'static banner must not use .reveal');
assert.ok(premJs.includes("'plan-card anim'"), 'plan cards need their own animation class');
assert.ok(css.includes('.plan-card.anim') && css.includes('@keyframes planIn'), 'plan animation CSS missing');
assert.ok(css.includes('.premium-status.ok'), 'premium status ok style missing');
assert.ok(css.includes('.checkout-grid { grid-template-columns: minmax(0, 1fr); gap: 12px; }'), 'mobile checkout must be single column');
assert.ok(prem.includes('/login?next=%2Fpremium'), 'login link must return to premium');
assert.ok(premJs.includes("api('/api/session')"), 'premium must use public session endpoint (no 401 noise)');
assert.ok(premJs.includes('state.orderSeq') && premJs.includes('seq !== state.orderSeq'), 'stale order response guard missing');
assert.ok(premJs.includes('aria-disabled') && premJs.includes('document.execCommand'), 'UPI link/copy fallbacks missing');
assert.ok(prem.includes('/qrcode.js') && prem.includes('/premium.js'), 'premium scripts missing');
const serverJs = read('server.js');
assert.ok(serverJs.includes("app.get('/api/session'"), 'server /api/session missing');
assert.ok(serverJs.includes('safeNext'), 'safe login returnTo missing');
// OAuth returnTo must be captured before regenerate() replaces the session.
assert.ok(serverJs.includes('const returnTo = safeNext(req.session.returnTo);') && serverJs.includes('req.session.returnTo = returnTo'), 'returnTo persistence missing');
assert.ok(serverJs.indexOf('const returnTo = safeNext') < serverJs.indexOf('req.session.regenerate'), 'returnTo must be read before session regenerate');
assert.ok(serverJs.includes('days: p.days'), 'payment config must expose plan days');
assert.ok(serverJs.includes('autoVerificationEnabled'), 'webhook auto-verification must be distinct from Razorpay checkout');
assert.ok(premJs.includes('plan.days') && !premJs.includes('(undefined days)'), 'plan billing subtitle must use days');
assert.ok(!premJs.includes('api.qrserver.com'), 'premium QR must not depend on external image API');
assert.ok(premJs.includes('function toast') && css.includes('.premium-toast'), 'premium toast UI missing');
assert.ok(premJs.includes('syncUtrControls') && premJs.includes('btn.disabled = !editable'), 'UTR controls must lock after verification/rejection');
assert.ok(premJs.includes('payWithRazorpay') && prem.includes('id="payRazorpay"') && prem.includes('id="gatewayPayRow"'), 'Razorpay checkout row missing');
assert.ok(premJs.includes('setPlanParam') && premJs.includes('/login?next='), 'plan deep-link/login return flow missing');
assert.ok(premJs.includes('nav-login') && premJs.includes("'Logout'"), 'logged-in nav state missing');
// Cache-busting + static fallback so stale caches or API hiccups never hide plan cards.
assert.ok(prem.includes('/premium.js?v=') && prem.includes('/site.css?v='), 'premium assets need cache-busting versions');
assert.ok((prem.match(/class="plan-card/g) || []).length >= 4, 'static fallback plan cards missing');
assert.ok(serverJs.includes('no-cache, no-store, must-revalidate'), 'asset revalidation headers missing');
assert.ok(premJs.includes('loadConfig') && premJs.includes('attempt < 2'), 'config retry missing');
console.log('Frontend static smoke checks passed (simulator mobile drawer/layout, premium visibility, checkout flow guards).');

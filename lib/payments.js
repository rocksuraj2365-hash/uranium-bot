// Shared payment plan catalogue and UPI helpers. No secrets live here:
// the UPI ID and gateway keys are read from the environment at runtime only.
const PLANS = {
  noprefix: {
    id: 'noprefix', name: 'No Prefix', price: 20, period: 'month', days: 30,
    grants: ['noprefix'], tag: 'STANDALONE ADD-ON',
    description: 'Use supported Uranium commands without typing a prefix.',
  },
  premium_monthly: {
    id: 'premium_monthly', name: 'Premium Monthly', price: 39, period: 'month', days: 30,
    grants: ['premium', 'noprefix'], tag: 'NO PREFIX INCLUDED',
    description: 'All Premium server features plus No Prefix for 30 days.',
  },
  premium_yearly: {
    id: 'premium_yearly', name: 'Premium Yearly', price: 249, period: 'year', days: 365,
    grants: ['premium', 'noprefix'], tag: 'SAVE WITH YEARLY',
    description: 'All Premium server features plus No Prefix for 365 days.',
  },
  premium_lifetime: {
    id: 'premium_lifetime', name: 'Premium Lifetime', price: 799, period: 'once', days: null,
    grants: ['premium', 'noprefix'], tag: 'ONE-TIME PLAN',
    description: 'Lifetime Premium and No Prefix access, no renewal needed.',
  },
};
const PLAN_LIST = Object.values(PLANS);
const getPlan = (id) => PLANS[String(id || '')] || null;

function upiConfig() {
  const upiId = String(process.env.UPI_ID || '').trim();
  const valid = /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z]{2,32}$/.test(upiId);
  return {
    upi_id: valid ? upiId : '',
    configured: valid,
    payee_name: String(process.env.UPI_PAYEE_NAME || 'Uranium').slice(0, 60),
  };
}

function upiLink({ upiId, payeeName, amount, orderId }) {
  const p = new URLSearchParams({
    pa: upiId, pn: payeeName || 'Uranium', am: String(Number(amount).toFixed(2)), cu: 'INR', tn: 'Uranium ' + orderId,
  });
  return 'upi://pay?' + p.toString();
}

function cleanUtr(value) {
  return String(value || '').replace(/\s+/g, '').toUpperCase();
}
function validUtr(value) {
  return /^[A-Z0-9]{12,22}$/.test(cleanUtr(value)) && /\d/.test(cleanUtr(value));
}

function gatewayConfig() {
  return {
    webhook_secret: String(process.env.PAYMENT_WEBHOOK_SECRET || ''),
    razorpay_webhook_secret: String(process.env.RAZORPAY_WEBHOOK_SECRET || ''),
    razorpay_key_id: String(process.env.RAZORPAY_KEY_ID || ''),
    razorpay_key_secret: String(process.env.RAZORPAY_KEY_SECRET || ''),
  };
}
// Automatic verification only works when a signed webhook secret is configured.
// Razorpay API keys alone enable checkout, not instant webhook confirmation.
function autoVerificationEnabled() {
  const g = gatewayConfig();
  return Boolean(g.webhook_secret || g.razorpay_webhook_secret);
}
function razorpayCheckoutEnabled() {
  const g = gatewayConfig();
  return Boolean(g.razorpay_key_id && g.razorpay_key_secret);
}
function gatewayEnabled() {
  return autoVerificationEnabled() || razorpayCheckoutEnabled();
}

module.exports = { PLANS, PLAN_LIST, getPlan, upiConfig, upiLink, cleanUtr, validUtr, gatewayConfig, autoVerificationEnabled, razorpayCheckoutEnabled, gatewayEnabled };

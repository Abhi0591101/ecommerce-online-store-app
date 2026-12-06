/**
 * Resolve platform delivery rule for a customer location, then fall back to store fees.
 * Priority: PIN match → city match → blank global rule → store baseDeliveryFee / freeDeliveryAbove
 */

function normalizePin(pin) {
  return String(pin || '').trim();
}

function normalizeCity(city) {
  return String(city || '').trim().toLowerCase();
}

function pickDeliveryRule(rules = [], { pincode, city } = {}) {
  const active = (rules || []).filter((r) => r && r.isActive !== false);
  if (!active.length) return null;

  const pin = normalizePin(pincode);
  const cityKey = normalizeCity(city);

  const byPin = pin
    ? active.find((r) => r.pincode && normalizePin(r.pincode) === pin)
    : null;
  if (byPin) return byPin;

  const byCity = cityKey
    ? active.find((r) => r.city && normalizeCity(r.city) === cityKey)
    : null;
  if (byCity) return byCity;

  // Explicit global rule (no city/PIN), else first active rule
  return active.find((r) => !normalizePin(r.pincode) && !normalizeCity(r.city)) || active[0] || null;
}

/**
 * Resolve charge + free threshold from Admin delivery rules, else store values.
 */
function resolveDeliveryPolicy(store = {}, opts = {}) {
  const rule = pickDeliveryRule(opts.rules, {
    pincode: opts.pincode,
    city: opts.city
  });

  if (rule) {
    return {
      charge: Number(rule.charge) || 0,
      freeDeliveryAbove: Number(rule.freeDeliveryAbove) || 0,
      minOrderValue: Number(rule.minOrderValue) || 0,
      fromRule: true
    };
  }

  return {
    charge: Number(store?.baseDeliveryFee ?? store?.deliveryFee) || 0,
    freeDeliveryAbove: Number(store?.freeDeliveryAbove) || 0,
    minOrderValue: 0,
    fromRule: false
  };
}

/**
 * @param {number} amount - item or cart total used for free-delivery threshold
 * @param {object} store - store with baseDeliveryFee / freeDeliveryAbove
 * @param {object} opts
 * @param {array} opts.rules - platform deliveryCharges
 * @param {string} opts.pincode - customer delivery PIN
 * @param {string} opts.city - customer delivery city
 */
function computeDeliveryFee(amount, store = {}, opts = {}) {
  const price = Number(amount) || 0;
  const policy = resolveDeliveryPolicy(store, opts);
  if (policy.freeDeliveryAbove > 0 && price >= policy.freeDeliveryAbove) return 0;
  return policy.charge;
}

module.exports = {
  pickDeliveryRule,
  resolveDeliveryPolicy,
  computeDeliveryFee
};

/**
 * Secure reservation ownership — never authorize by unverified phone alone.
 * Authenticated customers: customerId bound + always a checkoutToken for the browser session.
 * Guests: server-generated checkoutToken only.
 * Verify with JWT customer match OR matching checkoutToken (payment routes may be public).
 */
const crypto = require('crypto');

function hashCheckoutToken(token) {
  return crypto.createHash('sha256').update(String(token || ''), 'utf8').digest('hex');
}

function generateCheckoutToken() {
  return crypto.randomBytes(32).toString('hex');
}

/**
 * Bind ownership fields for a new hold.
 * Always mint checkoutToken so create-payment works without requiring protect middleware.
 */
function resolveOwnership({ customerId = null, checkoutToken = null } = {}) {
  const cid = customerId || null;
  let token = checkoutToken ? String(checkoutToken) : '';
  if (!token || token.length < 32) {
    token = generateCheckoutToken();
  }
  return {
    customerId: cid || null,
    checkoutToken: token,
    checkoutTokenHash: hashCheckoutToken(token),
    mode: cid ? 'authenticated' : 'guest'
  };
}

/**
 * Verify caller owns the hold. Phone is never sufficient.
 */
function verifyHoldOwnership(hold, opts = {}) {
  if (!hold) return { ok: false, reason: 'not_found' };

  const reqToken = opts.checkoutToken ? String(opts.checkoutToken) : '';
  const authUserId = opts.authUserId || null;
  const reqCustomerId = opts.customerId || null;

  // Session token proof (works for guest and logged-in checkout browser)
  if (hold.checkoutTokenHash) {
    if (reqToken && hashCheckoutToken(reqToken) === hold.checkoutTokenHash) {
      // If hold is customer-bound and JWT is present, JWT must match
      if (hold.customerId && authUserId && String(authUserId) !== String(hold.customerId)) {
        return { ok: false, reason: 'customer_mismatch' };
      }
      return { ok: true, mode: hold.customerId ? 'authenticated' : 'guest' };
    }
  }

  // JWT customer proof
  if (hold.customerId) {
    const expected = String(hold.customerId);
    if (authUserId && String(authUserId) === expected) {
      return { ok: true, mode: 'authenticated' };
    }
    if (reqCustomerId && String(reqCustomerId) === expected && authUserId) {
      if (String(authUserId) !== expected) {
        return { ok: false, reason: 'customer_mismatch' };
      }
      return { ok: true, mode: 'authenticated' };
    }
    if (!hold.checkoutTokenHash) {
      return { ok: false, reason: authUserId ? 'customer_mismatch' : 'auth_required' };
    }
    return {
      ok: false,
      reason: reqToken ? 'checkout_token_mismatch' : 'checkout_token_required'
    };
  }

  // Guest hold without usable token
  if (!hold.checkoutTokenHash) {
    return { ok: false, reason: 'ownership_unbound' };
  }
  if (!reqToken) {
    return { ok: false, reason: 'checkout_token_required' };
  }
  return { ok: false, reason: 'checkout_token_mismatch' };
}

/** Stable payload fingerprint for COD idempotency reuse detection. */
function orderPayloadFingerprint(body = {}) {
  const items = (Array.isArray(body.items) ? body.items : [])
    .map((i) => ({
      productId: String(i.productId || ''),
      quantity: Number(i.quantity) || 0
    }))
    .sort((a, b) => a.productId.localeCompare(b.productId));
  const raw = JSON.stringify({
    storeId: String(body.storeId || ''),
    paymentMode: String(body.paymentMode || 'COD').toUpperCase(),
    customerPhone: String(body.customerPhone || '').replace(/\D/g, '').slice(-10),
    customerId: String(body.customerId || ''),
    items,
    orderType: String(body.orderType || 'delivery'),
    pincode: String(body.pincode || ''),
    reservationId: String(body.reservationId || '')
  });
  return crypto.createHash('sha256').update(raw).digest('hex');
}

module.exports = {
  hashCheckoutToken,
  generateCheckoutToken,
  resolveOwnership,
  verifyHoldOwnership,
  orderPayloadFingerprint
};

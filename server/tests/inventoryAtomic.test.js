const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

describe('manual stock validation rules', () => {
  function validateStockInput(v, field = 'stockQuantity') {
    if (v === null || v === undefined || v === '') {
      return { ok: false, message: `${field} is required` };
    }
    const n = Number(v);
    if (!Number.isFinite(n) || Number.isNaN(n)) {
      return { ok: false, message: `${field} must be a finite number` };
    }
    if (!Number.isInteger(n)) {
      return { ok: false, message: `${field} must be an integer` };
    }
    if (n < 0) {
      return { ok: false, message: `${field} cannot be negative` };
    }
    return { ok: true, value: n };
  }

  it('rejects negative, NaN, Infinity, null, fraction', () => {
    assert.equal(validateStockInput(-1).ok, false);
    assert.equal(validateStockInput(NaN).ok, false);
    assert.equal(validateStockInput(Infinity).ok, false);
    assert.equal(validateStockInput(null).ok, false);
    assert.equal(validateStockInput(1.5).ok, false);
    assert.equal(validateStockInput('abc').ok, false);
  });

  it('accepts zero and positive integers', () => {
    assert.equal(validateStockInput(0).ok, true);
    assert.equal(validateStockInput(10).ok, true);
    assert.equal(validateStockInput('7').ok, true);
  });
});

describe('reservation release state machine', () => {
  it('only held without orderId is releasable', () => {
    const canRelease = (h) => h.status === 'held' && !h.orderId;
    assert.equal(canRelease({ status: 'held', orderId: null }), true);
    assert.equal(canRelease({ status: 'confirmed', orderId: 'x' }), false);
    assert.equal(canRelease({ status: 'held', orderId: 'x' }), false);
    assert.equal(canRelease({ status: 'releasing', orderId: null }), false);
  });
});

describe('checkout ownership + CAS rules', () => {
  const ownership = require('../utils/checkoutOwnership');

  it('never authorizes guest hold by phone alone', () => {
    const token = ownership.generateCheckoutToken();
    const hold = {
      customerId: null,
      checkoutTokenHash: ownership.hashCheckoutToken(token)
    };
    assert.equal(ownership.verifyHoldOwnership(hold, { customerPhone: '9999999999' }).ok, false);
    assert.equal(ownership.verifyHoldOwnership(hold, { checkoutToken: token }).ok, true);
  });

  it('authenticated hold accepts JWT match or checkoutToken', () => {
    const id = '507f1f77bcf86cd799439011';
    const token = ownership.generateCheckoutToken();
    const hold = {
      customerId: id,
      checkoutTokenHash: ownership.hashCheckoutToken(token)
    };
    assert.equal(ownership.verifyHoldOwnership(hold, { authUserId: id }).ok, true);
    assert.equal(ownership.verifyHoldOwnership(hold, { checkoutToken: token }).ok, true);
    assert.equal(
      ownership.verifyHoldOwnership(hold, { authUserId: '507f1f77bcf86cd799439099' }).ok,
      false
    );
    assert.equal(
      ownership.verifyHoldOwnership(hold, {
        customerId: id
        // no JWT, no token → must fail (auth_required / token required)
      }).ok,
      false
    );
  });

  it('resolveOwnership always returns a checkoutToken', () => {
    const guest = ownership.resolveOwnership({});
    assert.ok(guest.checkoutToken.length >= 32);
    const auth = ownership.resolveOwnership({
      customerId: '507f1f77bcf86cd799439011'
    });
    assert.ok(auth.checkoutToken.length >= 32);
    assert.equal(String(auth.customerId), '507f1f77bcf86cd799439011');
  });

  it('COD payload fingerprint changes with qty', () => {
    const a = ownership.orderPayloadFingerprint({
      storeId: 's1',
      items: [{ productId: 'p1', quantity: 1 }],
      paymentMode: 'COD',
      customerPhone: '9999999999'
    });
    const b = ownership.orderPayloadFingerprint({
      storeId: 's1',
      items: [{ productId: 'p1', quantity: 2 }],
      paymentMode: 'COD',
      customerPhone: '9999999999'
    });
    assert.notEqual(a, b);
  });
});

describe('order transition table', () => {
  const { canTransition, ALLOWED_TRANSITIONS } = require('../utils/orderCancelService');
  it('blocks completed → cancelled and allows packing → cancelled', () => {
    assert.equal(canTransition('completed', 'cancelled'), false);
    assert.equal(canTransition('packing', 'cancelled'), true);
    assert.equal(canTransition('out_for_delivery', 'completed'), true);
    assert.ok(ALLOWED_TRANSITIONS.placed.has('cancelled'));
  });
});

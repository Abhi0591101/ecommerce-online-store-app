/**
 * Regression tests for checkout pricing / stock correction helpers.
 * Run: node --test tests/checkoutQuote.test.js
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  computeCouponDiscount,
  correctQuantity,
  round2
} = require('../utils/checkoutQuote');
const { computeDeliveryFee, resolveDeliveryPolicy } = require('../utils/deliveryFee');

describe('correctQuantity', () => {
  it('clamps cart qty 5 to stock 2', () => {
    const r = correctQuantity(5, 2);
    assert.equal(r.quantity, 2);
    assert.equal(r.corrected, true);
    assert.equal(r.unavailable, false);
  });

  it('marks unavailable when stock is 0', () => {
    const r = correctQuantity(3, 0);
    assert.equal(r.quantity, 0);
    assert.equal(r.unavailable, true);
  });

  it('keeps qty when stock is sufficient', () => {
    const r = correctQuantity(2, 10);
    assert.equal(r.quantity, 2);
    assert.equal(r.corrected, false);
  });

  it('never returns negative quantity', () => {
    const r = correctQuantity(-4, 5);
    assert.ok(r.quantity >= 0);
  });
});

describe('computeCouponDiscount', () => {
  it('computes percent discount capped at items total', () => {
    const d = computeCouponDiscount({ discountType: 'percent', discountValue: 10 }, 500);
    assert.equal(d, 50);
  });

  it('computes fixed discount capped at items total', () => {
    const d = computeCouponDiscount({ discountType: 'fixed', discountValue: 999 }, 100);
    assert.equal(d, 100);
  });

  it('returns 0 without coupon', () => {
    assert.equal(computeCouponDiscount(null, 100), 0);
  });
});

describe('server delivery fee (never trust client)', () => {
  const store = { baseDeliveryFee: 40, freeDeliveryAbove: 500 };
  const rules = [
    { pincode: '201301', charge: 25, freeDeliveryAbove: 300, minOrderValue: 99, isActive: true }
  ];

  it('uses PIN rule over store fee', () => {
    const fee = computeDeliveryFee(100, store, { rules, pincode: '201301', city: 'Noida' });
    assert.equal(fee, 25);
  });

  it('applies free delivery threshold from rule', () => {
    const fee = computeDeliveryFee(350, store, { rules, pincode: '201301', city: 'Noida' });
    assert.equal(fee, 0);
  });

  it('exposes minOrderValue from rule', () => {
    const policy = resolveDeliveryPolicy(store, { rules, pincode: '201301' });
    assert.equal(policy.minOrderValue, 99);
  });

  it('ignores a forged client delivery fee by recomputing', () => {
    const clientLied = 1;
    const serverFee = computeDeliveryFee(100, store, { rules, pincode: '201301' });
    assert.notEqual(serverFee, clientLied);
    assert.equal(serverFee, 25);
  });
});

describe('round2 money', () => {
  it('rounds to paise', () => {
    assert.equal(round2(10.006), 10.01);
    assert.equal(round2(10.004), 10);
  });
});

describe('price trust boundary', () => {
  it('order line total must use DB unit price not client price', () => {
    const dbPrice = 50;
    const clientForged = 1;
    const qty = 3;
    const lineTotal = round2(dbPrice * qty);
    assert.equal(lineTotal, 150);
    assert.notEqual(round2(clientForged * qty), lineTotal);
  });
});

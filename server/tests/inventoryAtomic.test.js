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

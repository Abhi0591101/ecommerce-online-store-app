/**
 * Read-only delivery diagnostic. No database writes.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { buildDeliveryDiagnostic } = require('../utils/deliveryDiagnostic');

const store = { _id: 's1', ownerId: 'owner' };
const driver = { _id: 'd1', role: 'driver' };

function order(extra) {
  return {
    _id: 'o1',
    orderNumber: 'ORD-1',
    status: 'ready_for_pickup',
    orderType: 'delivery',
    deliveryMethod: 'japto',
    fulfillmentSelected: true,
    fulfillmentLock: 'japto',
    storeId: 's1',
    ...extra
  };
}

function report(extra) {
  return buildDeliveryDiagnostic({
    orders: [order(extra.order)],
    deliveries: extra.deliveries || [],
    users: extra.users === undefined ? [driver] : extra.users,
    stores: extra.stores === undefined ? [store] : extra.stores,
    financialPostings: extra.financialPostings || []
  });
}

describe('delivery diagnostic', () => {
  it('flags active rider assignments on pickup, seller-own, cancelled, and completed orders', () => {
    const pickup = report({
      order: { orderType: 'pickup', fulfillmentLock: 'pickup', deliveryMethod: 'unselected' },
      deliveries: [{ _id: 'dv1', orderId: 'o1', status: 'offered' }]
    });
    const own = report({
      order: { deliveryMethod: 'seller_own', fulfillmentLock: 'seller_own' },
      deliveries: [{ _id: 'dv1', orderId: 'o1', status: 'accepted', driverId: 'd1' }]
    });
    const cancelled = report({
      order: { status: 'cancelled' },
      deliveries: [{ _id: 'dv1', orderId: 'o1', status: 'reached_pickup', driverId: 'd1' }]
    });
    const completedOpen = report({
      order: { status: 'completed' },
      deliveries: [{ _id: 'dv1', orderId: 'o1', status: 'on_the_way', driverId: 'd1' }]
    });
    const completedDone = report({
      order: { status: 'completed' },
      deliveries: [{ _id: 'dv1', orderId: 'o1', status: 'delivered', driverId: 'd1' }]
    });
    for (const result of [pickup, own, cancelled, completedOpen]) {
      assert.equal(result.writes, false);
      assert.equal(result.findings.some((row) => row.code === 'conflicting_active_assignment'), true);
      assert.equal(result.repairPlan.every((step) => step.applied === false), true);
    }
    assert.equal(completedDone.findings.some((row) => row.code === 'conflicting_active_assignment'), false);
  });

  it('flags orphan deliveries, invalid owners, duplicate postings, and legacy japto', () => {
    const result = buildDeliveryDiagnostic({
      orders: [
        order({}),
        order({
          _id: 'o2',
          orderNumber: 'ORD-2',
          deliveryMethod: 'japto',
          fulfillmentSelected: false,
          fulfillmentLock: 'none'
        })
      ],
      deliveries: [
        { _id: 'missing', orderId: 'gone', status: 'offered' },
        { _id: 'bad-status', orderId: 'o1', status: 'teleported' },
        { _id: 'no-driver', orderId: 'o1', status: 'accepted' },
        { _id: 'stranger', orderId: 'o1', status: 'picked_up', driverId: 'customer' }
      ],
      users: [driver, { _id: 'customer', role: 'customer' }],
      stores: [store],
      financialPostings: [
        { _id: 'p1', idempotencyKey: 'seller-settlement:o1', kind: 'seller_settlement', orderId: 'o1' },
        { _id: 'p2', idempotencyKey: 'seller-settlement:o1', kind: 'seller_settlement', orderId: 'o1' }
      ]
    });
    const codes = result.findings.map((row) => row.code);
    assert.ok(codes.includes('orphan_delivery'));
    assert.ok(codes.includes('invalid_delivery_status'));
    assert.ok(codes.includes('invalid_assignment_owner'));
    assert.ok(codes.includes('duplicate_financial_posting'));
    assert.ok(codes.includes('legacy_default_japto'));
    assert.equal(result.findings.filter((row) => row.code === 'legacy_default_japto').length, 1);
    assert.equal(result.repairPlan.every((step) => step.applied === false), true);
    assert.match(result.repairPlan.find((step) => step.finding === 'duplicate_financial_posting').proposed, /Do not delete/);
  });

  it('does not treat an explicit Japto order as a legacy default', () => {
    const result = report({ deliveries: [{ _id: 'dv1', orderId: 'o1', status: 'offered' }] });
    assert.equal(result.findings.some((row) => row.code === 'legacy_default_japto'), false);
    assert.equal(result.findings.some((row) => row.code === 'conflicting_active_assignment'), false);
  });

  it('the diagnostic script has no write operations', () => {
    const source = fs.readFileSync(path.join(__dirname, '../scripts/diagnoseDelivery.js'), 'utf8');
    assert.equal(/\.(updateOne|updateMany|deleteOne|deleteMany|findOneAndUpdate|save|remove)\(/.test(source), false);
    assert.equal(/reconcileDeliveryConsistency|enqueueRefund|cancelWithFulfillment/.test(source), false);
    assert.match(source, /read-only/);
  });
});

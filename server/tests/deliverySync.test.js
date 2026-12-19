const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  orderRoom,
  storeRoom,
  roomsForOrder,
  isStaleSync,
  canJoinStore,
  canJoinRiders,
  canJoinAdmins,
  canJoinOrder
} = require('../utils/deliverySync');

describe('delivery sync policy', () => {
  it('uses one order room id and includes store, customer, and admin', () => {
    const order = {
      _id: 'o1',
      storeId: 's1',
      customerId: 'c1',
      orderNumber: 'ORD-1'
    };
    assert.equal(orderRoom('o1'), 'order_o1');
    assert.equal(storeRoom('s1'), 'store_s1');
    assert.deepEqual(roomsForOrder(order), ['order_o1', 'store_s1', 'user_c1', 'admins']);
    assert.deepEqual(roomsForOrder(order, { driverId: 'd1' }), [
      'order_o1',
      'store_s1',
      'user_c1',
      'user_d1',
      'admins'
    ]);
    assert.equal(roomsForOrder(order).includes('order_ORD-1'), false);
  });

  it('drops stale epochs and older assignment versions', () => {
    assert.equal(isStaleSync({ fulfillmentEpoch: 3 }, { fulfillmentEpoch: 2 }), true);
    assert.equal(isStaleSync({ fulfillmentEpoch: 3 }, { fulfillmentEpoch: 3 }), false);
    assert.equal(
      isStaleSync({ assignmentVersion: 4, fulfillmentEpoch: 1 }, { assignmentVersion: 2, fulfillmentEpoch: 1 }),
      true
    );
    assert.equal(
      isStaleSync({ assignmentVersion: 4, fulfillmentEpoch: 1 }, { assignmentVersion: 2, fulfillmentEpoch: 2 }),
      false
    );
  });

  it('authorizes store, rider, admin, and order subscriptions', () => {
    const seller = { _id: 'u1', role: 'store_owner' };
    const other = { _id: 'u2', role: 'store_owner' };
    const driver = { _id: 'd1', role: 'driver', status: 'approved' };
    const pending = { _id: 'd2', role: 'driver', status: 'pending' };
    const admin = { _id: 'a1', role: 'superadmin' };
    const customer = { _id: 'c1', role: 'customer' };
    const store = { _id: 's1', ownerId: 'u1' };
    const order = { _id: 'o1', customerId: 'c1', storeOwnerId: 'u1' };

    assert.equal(canJoinStore(seller, store), true);
    assert.equal(canJoinStore(other, store), false);
    assert.equal(canJoinStore(null, store), false);
    assert.equal(canJoinRiders(driver), true);
    assert.equal(canJoinRiders(pending), false);
    assert.equal(canJoinRiders(customer), false);
    assert.equal(canJoinAdmins(admin), true);
    assert.equal(canJoinAdmins(seller), false);
    assert.equal(canJoinOrder({ user: customer, order }), true);
    assert.equal(canJoinOrder({ user: seller, order }), true);
    assert.equal(canJoinOrder({ user: other, order }), false);
    assert.equal(canJoinOrder({ user: driver, order, delivery: { driverId: 'd1' } }), true);
    assert.equal(canJoinOrder({ user: null, order, viewTokenOk: true }), true);
    assert.equal(canJoinOrder({ user: null, order, viewTokenOk: false }), false);
    assert.equal(canJoinOrder({ user: admin, order }), true);
  });
});

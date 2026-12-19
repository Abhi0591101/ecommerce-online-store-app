import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFulfillmentConfirm,
  confirmAction,
  createFulfillmentGate,
  fulfillmentIntent,
  isCashCollectionOrder,
  isStaleConfirm,
  snapshotOrder
} from './sellerFulfillmentConfirm.js';

const placed = {
  _id: 'o1',
  orderNumber: 'ORD-1',
  status: 'placed',
  deliveryMethod: 'unselected',
  fulfillmentSelected: false,
  fulfillmentLock: 'none'
};

describe('seller fulfillment confirmation', () => {
  it('builds Yes/No copy and warns when leaving Japto', () => {
    assert.match(buildFulfillmentConfirm(placed, 'japto').message, /Japto Delivery Rider/);
    assert.match(buildFulfillmentConfirm(placed, 'manual').message, /deliver this order yourself/);
    assert.match(buildFulfillmentConfirm(placed, 'picked_up').message, /picked up by the customer/);
    const leaving = buildFulfillmentConfirm(
      { ...placed, deliveryMethod: 'japto', fulfillmentSelected: true, fulfillmentLock: 'japto' },
      'change'
    );
    assert.match(leaving.message, /pending Japto rider offer will be cancelled/);
    assert.equal(fulfillmentIntent({ ...placed, fulfillmentSelected: true, deliveryMethod: 'japto' }, 'japto'), null);
    assert.equal(
      fulfillmentIntent(
        { ...placed, fulfillmentSelected: true, deliveryMethod: 'japto', fulfillmentLock: 'japto' },
        'seller_own'
      ),
      'change'
    );
  });

  it('shows the server total for cash and does not collect on dismissal or a failed request', async () => {
    const cod = {
      ...placed,
      status: 'out_for_delivery',
      deliveryMethod: 'seller_own',
      fulfillmentLock: 'seller_own',
      fulfillmentSelected: true,
      paymentMode: 'COD',
      paymentStatus: 'pending',
      grandTotal: 95
    };
    assert.equal(isCashCollectionOrder(cod), true);
    assert.equal(isCashCollectionOrder({ ...cod, paymentMode: 'UPI', paymentStatus: 'paid' }), false);
    const copy = buildFulfillmentConfirm(cod, 'cash');
    assert.equal(copy.title, 'Cash received?');
    assert.match(copy.message, /₹95/);
    let calls = 0;
    const gate = createFulfillmentGate({
      mutate: async () => {
        calls += 1;
        throw new Error('Network Error');
      }
    });
    gate.open(cod, 'cash', 'completed', { collectCash: true, amount: 95 });
    assert.equal(gate.dismiss(), true);
    assert.equal(calls, 0);
    gate.open(cod, 'cash', 'completed', { collectCash: true, amount: 95 });
    const failed = await gate.yes();
    assert.equal(failed.error, 'Network Error');
    assert.ok(gate.pending);
    assert.equal(calls, 1);
    const completedUnpaid = { ...cod, status: 'completed' };
    const retry = createFulfillmentGate({
      mutate: async () => {
        calls += 1;
      },
      findLive: () => completedUnpaid
    });
    retry.open(cod, 'cash', 'completed', { collectCash: true, amount: 95 });
    const ran = await retry.yes();
    assert.equal(ran.ran, true);
    assert.equal(calls, 2);
  });

  it('does nothing on No, Escape, or backdrop dismissal', async () => {
    for (const source of ['no', 'escape', 'backdrop']) {
      assert.equal(confirmAction(source, false), 'dismiss');
      assert.equal(confirmAction(source, true), 'ignore');
    }
    assert.equal(confirmAction('yes', false), 'mutate');
    assert.equal(confirmAction('yes', true), 'ignore');
    let calls = 0;
    const gate = createFulfillmentGate({
      mutate: async () => {
        calls += 1;
      }
    });
    gate.open(placed, 'japto', 'accepted', { deliveryMethod: 'japto' });
    assert.equal(gate.dismiss(), true);
    assert.equal(gate.pending, null);
    assert.equal(await gate.yes().then((r) => r.ran), false);
    assert.equal(calls, 0);
  });

  it('close dismisses the dialog and does not run the action', async () => {
    assert.equal(confirmAction('close', false), 'dismiss');
    assert.equal(confirmAction('close', true), 'ignore');
    let calls = 0;
    const gate = createFulfillmentGate({
      mutate: async () => {
        calls += 1;
      }
    });
    gate.open(placed, 'japto', 'accepted', { deliveryMethod: 'japto' });
    assert.equal(confirmAction('close', gate.busy), 'dismiss');
    assert.equal(gate.dismiss(), true);
    assert.equal(gate.pending, null);
    assert.equal(await gate.yes().then((r) => r.ran), false);
    assert.equal(calls, 0);
  });

  it('keeps only the first method when conflicting buttons are clicked together', async () => {
    const calls = [];
    let release;
    const gate = createFulfillmentGate({
      mutate: (pending) => {
        calls.push(pending.extra.deliveryMethod);
        return new Promise((resolve) => {
          release = resolve;
        });
      },
      refresh: async () => {}
    });
    gate.open(placed, 'japto', 'accepted', { deliveryMethod: 'japto' });
    const first = gate.yes();
    assert.equal(gate.open(placed, 'manual', 'accepted', { deliveryMethod: 'seller_own' }), null);
    const second = await gate.yes();
    assert.equal(second.ran, false);
    release();
    const done = await first;
    assert.equal(done.ran, true);
    assert.deepEqual(calls, ['japto']);
  });

  it('runs one mutation for duplicate Yes clicks', async () => {
    let calls = 0;
    let release;
    const gate = createFulfillmentGate({
      mutate: () => {
        calls += 1;
        return new Promise((resolve) => {
          release = resolve;
        });
      },
      refresh: async () => {}
    });
    gate.open(placed, 'manual', 'accepted', { deliveryMethod: 'seller_own' });
    const first = gate.yes();
    const second = await gate.yes();
    assert.equal(second.ran, false);
    assert.equal(gate.dismiss(), false);
    release();
    const done = await first;
    assert.equal(done.ran, true);
    assert.equal(calls, 1);
  });

  it('does not mutate a stale confirmation and refreshes', async () => {
    let calls = 0;
    let refreshed = 0;
    const gate = createFulfillmentGate({
      mutate: async () => {
        calls += 1;
      },
      refresh: async () => {
        refreshed += 1;
      },
      findLive: () => ({ ...placed, status: 'accepted' })
    });
    gate.open(placed, 'japto', 'accepted', { deliveryMethod: 'japto' });
    const result = await gate.yes();
    assert.equal(result.stale, true);
    assert.equal(calls, 0);
    assert.equal(refreshed, 1);
    assert.equal(isStaleConfirm(snapshotOrder(placed), { ...placed, status: 'accepted' }), true);
  });

  it('keeps the method unchanged when the API fails and ignores a second click', async () => {
    let method = 'unselected';
    let calls = 0;
    let refreshed = 0;
    let release;
    const gate = createFulfillmentGate({
      mutate: () => {
        calls += 1;
        return new Promise((_, reject) => {
          release = () => reject(new Error('network down'));
        });
      },
      refresh: async () => {
        refreshed += 1;
      }
    });
    gate.open(placed, 'picked_up', 'completed', {});
    const first = gate.yes();
    const second = await gate.yes();
    assert.equal(second.ran, false);
    assert.equal(gate.dismiss(), false);
    release();
    const failed = await first;
    assert.equal(failed.error, 'network down');
    assert.equal(method, 'unselected');
    assert.equal(calls, 1);
    assert.equal(refreshed, 1);
    assert.equal(gate.busy, false);
  });
});

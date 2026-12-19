import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isStaleSync, methodControls } from './deliveryMethodUi.js';

describe('seller method controls', () => {
  it('highlights the active method, disables the other, and shows Change only while a switch is allowed', () => {
    const open = methodControls(
      {
        orderType: 'delivery',
        deliveryMethod: 'unselected',
        fulfillmentSelected: false,
        status: 'accepted'
      },
      null
    );
    assert.equal(open.disableMethods, false);
    assert.equal(open.showChange, false);

    const japto = methodControls(
      {
        orderType: 'delivery',
        deliveryMethod: 'japto',
        fulfillmentSelected: true,
        fulfillmentLock: 'japto',
        status: 'ready_for_pickup'
      },
      { status: 'offered' }
    );
    assert.equal(japto.highlightJapto, true);
    assert.equal(japto.disableMethods, true);
    assert.equal(japto.showChange, true);
    assert.equal(japto.changeTo, 'seller_own');
    assert.match(japto.assignmentLabel, /Pending rider offer/);

    const locked = methodControls(
      {
        orderType: 'delivery',
        deliveryMethod: 'japto',
        fulfillmentSelected: true,
        status: 'ready_for_pickup'
      },
      { status: 'accepted', driverName: 'Ravi' }
    );
    assert.equal(locked.showChange, false);
    assert.match(locked.lockReason, /rider has accepted/);
    assert.match(locked.assignmentLabel, /Ravi/);

    const manual = methodControls(
      {
        orderType: 'delivery',
        deliveryMethod: 'seller_own',
        fulfillmentSelected: true,
        status: 'out_for_delivery'
      },
      null
    );
    assert.equal(manual.showChange, false);
    assert.match(manual.lockReason, /Manual delivery has already started/);

    const own = methodControls(
      {
        orderType: 'delivery',
        deliveryMethod: 'seller_own',
        fulfillmentSelected: true,
        status: 'ready_for_pickup'
      },
      null
    );
    assert.equal(own.highlightOwn, true);
    assert.equal(own.showChange, true);
    assert.equal(own.changeTo, 'japto');
  });

  it('ignores an older dashboard event', () => {
    assert.equal(isStaleSync({ fulfillmentEpoch: 4 }, { fulfillmentEpoch: 1 }), true);
    assert.equal(isStaleSync({ fulfillmentEpoch: 1 }, { fulfillmentEpoch: 2 }), false);
  });
});

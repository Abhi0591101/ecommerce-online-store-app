const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { lookupPinRecord } = require('../utils/pinFromGps');

describe('local pincode lookup', () => {
  it('reads 110092 and 243006 from the local India Post data', () => {
    const delhi = lookupPinRecord('110092');
    assert.equal(delhi.pincode, '110092');
    assert.equal(delhi.state, 'DELHI');
    assert.ok(delhi.area);

    const bareilly = lookupPinRecord('243006');
    assert.equal(bareilly.pincode, '243006');
    assert.ok(bareilly.area);
    assert.ok(bareilly.state);

    assert.equal(lookupPinRecord('000000'), null);
    assert.equal(lookupPinRecord('abc'), null);
  });
});

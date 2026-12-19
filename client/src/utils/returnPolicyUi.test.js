import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { returnPolicyText, returnSettingsPayload } from './returnPolicyUi.js';

describe('return policy display', () => {
  it('does not treat a missing policy as eligible', () => {
    assert.equal(returnPolicyText({}), 'Return policy not set');
    assert.equal(returnPolicyText({ returnPolicySet: false }), 'Return policy not set');
  });

  it('describes the saved window and blocks perishable returns', () => {
    assert.equal(
      returnPolicyText({ perishable: false, returnEligible: true, returnWindow: '24h' }),
      'Returnable within 24 hours of confirmed delivery.'
    );
    assert.match(returnPolicyText({ perishable: true, returnEligible: false }), /Perishable/);
    assert.equal(
      returnPolicyText({ perishable: false, returnEligible: false }),
      'Not returnable.'
    );
  });

  it('requires an explicit window and does not add an admin lock for a seller', () => {
    const missing = returnSettingsPayload({ perishable: '', returnEligible: '', returnWindow: '' });
    assert.equal(missing.ok, false);
    const perishable = returnSettingsPayload({
      perishable: 'yes',
      returnEligible: 'yes',
      returnWindow: '7d'
    });
    assert.equal(perishable.ok, true);
    assert.equal(perishable.payload.returnEligible, false);
    assert.equal(perishable.payload.returnWindow, '');
    assert.equal(perishable.payload.returnPolicyLocked, undefined);
    const windowed = returnSettingsPayload(
      { perishable: 'no', returnEligible: 'yes', returnWindow: '2d', returnPolicyLocked: true },
      { includeLock: true }
    );
    assert.equal(windowed.payload.returnWindow, '2d');
    assert.equal(windowed.payload.returnPolicyLocked, true);
  });
});

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeProfileChanges,
  normalizeContactChanges,
  normalizeBankChanges,
  mergeDecisionChanges
} = require('../controllers/supportController');

describe('seller support change fields', () => {
  it('requires store name and owner name for a profile change', () => {
    assert.equal(normalizeProfileChanges({ name: 'A', ownerName: 'Owner' }).error, 'Store name is required');
    const ok = normalizeProfileChanges({ name: 'Ajay store', ownerName: 'Ajay' });
    assert.equal(ok.changes.name, 'Ajay store');
    assert.equal(ok.changes.ownerName, 'Ajay');
  });

  it('requires a valid mobile and keeps a valid email for contact', () => {
    assert.ok(normalizeContactChanges({ phone: '12345' }).error);
    const ok = normalizeContactChanges({ phone: '+91 9876543210', email: 'Seller@Shop.com' });
    assert.equal(ok.changes.phone, '9876543210');
    assert.equal(ok.changes.email, 'seller@shop.com');
    const noEmail = normalizeContactChanges({ phone: '9876543210', email: '  ' });
    assert.equal(noEmail.changes.email, undefined);
  });

  it('requires account, IFSC and proof together for bank details', () => {
    assert.ok(normalizeBankChanges({ bankAccount: '123', ifsc: 'SBIN0001234' }).error);
    assert.ok(
      normalizeBankChanges({
        bankAccount: '123456789',
        ifsc: 'BAD',
        bankProofUrl: '/uploads/proof.jpg'
      }).error
    );
    const ok = normalizeBankChanges({
      bankAccount: '123456789012',
      ifsc: 'sbin0001234',
      bankProofUrl: '/uploads/proof.jpg'
    });
    assert.equal(ok.changes.bankAccount, '123456789012');
    assert.equal(ok.changes.ifsc, 'SBIN0001234');
    assert.equal(ok.changes.bankProofUrl, '/uploads/proof.jpg');
  });

  it('keeps the uploaded proof when admin edits only the account number', () => {
    const merged = mergeDecisionChanges(
      'bank',
      { bankAccount: '123456789012', ifsc: 'SBIN0001234', bankProofUrl: '/uploads/old.jpg' },
      { bankAccount: '987654321098' }
    );
    assert.equal(merged.changes.bankAccount, '987654321098');
    assert.equal(merged.changes.bankProofUrl, '/uploads/old.jpg');
  });
});

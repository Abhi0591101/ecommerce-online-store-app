import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { externalUrl } from './externalUrl.js';

describe('external banner links', () => {
  it('opens a typed website as its own https address', () => {
    assert.equal(externalUrl('www.google.com'), 'https://www.google.com');
    assert.equal(externalUrl('google.com/search'), 'https://google.com/search');
  });

  it('keeps a full address and an internal path', () => {
    assert.equal(externalUrl('https://japto.in/offer'), 'https://japto.in/offer');
    assert.equal(externalUrl('/seller'), '/seller');
    assert.equal(externalUrl('  '), '');
  });
});

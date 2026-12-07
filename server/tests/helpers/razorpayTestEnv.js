/**
 * Isolated Razorpay Test Mode bootstrap.
 * - Never connects tests to production URI as primary DB.
 * - Refuses rzp_live_* credentials.
 */
require('dotenv').config();
const crypto = require('crypto');
const mongoose = require('mongoose');

const TEST_URI =
  process.env.MONGODB_URI_TEST || 'mongodb://127.0.0.1:27017/japto_inventory_test';

function assertTestKeyId(keyId) {
  const id = String(keyId || '').trim();
  if (!id) throw new Error('Razorpay Key Id missing');
  if (id.startsWith('rzp_live_')) {
    const err = new Error('REFUSED: live Razorpay credentials are not allowed in tests');
    err.code = 'LIVE_KEYS_REFUSED';
    throw err;
  }
  if (!id.startsWith('rzp_test_')) {
    const err = new Error(`Razorpay Key Id must be rzp_test_* (got prefix ${id.slice(0, 8)})`);
    err.code = 'NOT_TEST_KEYS';
    throw err;
  }
  return id;
}

async function readKeysFromUri(uri) {
  const conn = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: 4000 }).asPromise();
  try {
    const s = await conn.db.collection('sitesettings').findOne({ key: 'default' });
    return {
      keyId: String(s?.razorpayKeyId || '').trim(),
      keySecret: String(s?.razorpayKeySecret || '').trim(),
      webhookSecret: String(s?.razorpayWebhookSecret || '').trim()
    };
  } finally {
    await conn.close();
  }
}

/**
 * Resolve Test Mode keys without printing secrets.
 * Priority: env → optional copy from local SiteSettings if already rzp_test_.
 */
async function resolveTestModeKeys() {
  let keyId = String(process.env.RAZORPAY_KEY_ID || '').trim();
  let keySecret = String(process.env.RAZORPAY_KEY_SECRET || '').trim();
  let webhookSecret = String(process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();

  if (!keyId || !keySecret) {
    const sourceUri = process.env.MONGODB_URI;
    if (!sourceUri) {
      return { ok: false, reason: 'RAZORPAY_KEY_ID/SECRET unset and no MONGODB_URI to copy test keys' };
    }
    // Safety: do not copy from URIs that look like production Atlas without explicit allow
    if (/mongodb\.net/i.test(sourceUri) && process.env.ALLOW_COPY_RAZORPAY_TEST_KEYS !== '1') {
      return {
        ok: false,
        reason:
          'Refusing to copy Razorpay keys from Atlas URI without ALLOW_COPY_RAZORPAY_TEST_KEYS=1'
      };
    }
    const copied = await readKeysFromUri(sourceUri);
    keyId = copied.keyId;
    keySecret = copied.keySecret;
    if (!webhookSecret) webhookSecret = copied.webhookSecret;
  }

  try {
    assertTestKeyId(keyId);
  } catch (err) {
    return { ok: false, reason: err.message };
  }
  if (!keySecret) return { ok: false, reason: 'Razorpay Key Secret missing' };

  if (!webhookSecret) {
    webhookSecret = `test_whsec_${crypto.randomBytes(16).toString('hex')}`;
  }

  return { ok: true, keyId, keySecret, webhookSecret };
}

async function seedTestSiteSettings(keys) {
  const SiteSettings = require('../../models/SiteSettings');
  await SiteSettings.findOneAndUpdate(
    { key: 'default' },
    {
      $set: {
        razorpayKeyId: keys.keyId,
        razorpayKeySecret: keys.keySecret,
        razorpayWebhookSecret: keys.webhookSecret,
        razorpayCompanyName: 'Japto.in Test'
      }
    },
    { upsert: true, new: true }
  );
  const { invalidateRazorpayCache } = require('../../utils/razorpayClient');
  invalidateRazorpayCache();
  // Isolated IT: opt into env keys so another DB's SiteSettings cannot shadow
  process.env.RAZORPAY_PREFER_ENV = '1';
  process.env.RAZORPAY_KEY_ID = keys.keyId;
  process.env.RAZORPAY_KEY_SECRET = keys.keySecret;
  process.env.RAZORPAY_WEBHOOK_SECRET = keys.webhookSecret;
}

function signWebhookBody(rawBody, webhookSecret) {
  return crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
}

function signPayment(orderId, paymentId, keySecret) {
  return crypto
    .createHmac('sha256', keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
}

module.exports = {
  TEST_URI,
  assertTestKeyId,
  resolveTestModeKeys,
  seedTestSiteSettings,
  signWebhookBody,
  signPayment
};

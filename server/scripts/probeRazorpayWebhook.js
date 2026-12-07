/**
 * Local probe: signed webhook against running API (no secrets printed).
 * Uses SiteSettings webhook secret from MONGODB_URI (local only).
 */
require('dotenv').config();
const crypto = require('crypto');
const http = require('http');
const mongoose = require('mongoose');

const uri = process.env.MONGODB_URI || '';
if (/mongodb\.net/i.test(uri)) {
  console.error('Refusing Atlas URI');
  process.exit(1);
}

(async () => {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  const s = await mongoose.connection.db.collection('sitesettings').findOne({ key: 'default' });
  const secret = String(s?.razorpayWebhookSecret || '').trim();
  await mongoose.disconnect();
  if (!secret) {
    console.log('result FAIL reason=no_webhook_secret');
    process.exit(2);
  }

  const payload = {
    event: 'payment.failed',
    payload: {
      payment: {
        entity: {
          id: `pay_probe_${Date.now()}`,
          amount: 10000,
          currency: 'INR',
          status: 'failed',
          order_id: `order_probe_${Date.now()}`,
          method: 'upi'
        }
      }
    }
  };
  const raw = Buffer.from(JSON.stringify(payload));
  const signature = crypto.createHmac('sha256', secret).update(raw).digest('hex');

  const run = (sig) =>
    new Promise((resolve) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: 5000,
          path: '/api/payments/razorpay/webhook',
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': raw.length,
            ...(sig ? { 'x-razorpay-signature': sig } : {})
          }
        },
        (res) => {
          let b = '';
          res.on('data', (d) => (b += d));
          res.on('end', () => resolve({ status: res.statusCode, body: b.slice(0, 200) }));
        }
      );
      req.on('error', (e) => resolve({ status: 0, body: e.message }));
      req.write(raw);
      req.end();
    });

  const bad = await run('deadbeef');
  const good = await run(signature);
  const missing = await run('');
  console.log('unsigned_or_empty', missing.status);
  console.log('bad_signature', bad.status);
  console.log('good_signature', good.status, good.body.includes('success') ? 'ok' : good.body);
})().catch((e) => {
  console.error('fatal', e.message);
  process.exit(1);
});

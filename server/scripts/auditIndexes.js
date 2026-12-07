/**
 * Safe index / duplicate audit — read-only. Does NOT drop indexes or delete financial rows.
 *
 * Usage: node scripts/auditIndexes.js
 * Optional: MONGODB_URI=... (defaults to process.env / .env)
 */
require('dotenv').config();
const mongoose = require('mongoose');

const URI = process.env.MONGODB_URI || process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/japto';

async function main() {
  await mongoose.connect(URI, { serverSelectionTimeoutMS: 8000 });
  const db = mongoose.connection.db;
  const report = {
    uriHost: URI.replace(/\/\/.*@/, '//***@').slice(0, 80),
    collections: {},
    blockers: [],
    migrationPlan: []
  };

  async function inspect(collName, checks) {
    const coll = db.collection(collName);
    const indexes = await coll.indexes();
    const entry = { indexes: indexes.map((i) => ({ name: i.name, key: i.key, unique: !!i.unique, partial: i.partialFilterExpression || null })), checks: {} };
    for (const c of checks) {
      entry.checks[c.name] = await c.run(coll);
    }
    report.collections[collName] = entry;
  }

  await inspect('orders', [
    {
      name: 'duplicateRazorpayPaymentIds',
      run: async (coll) => {
        const rows = await coll
          .aggregate([
            { $match: { razorpayPaymentId: { $type: 'string', $gt: '' } } },
            { $group: { _id: '$razorpayPaymentId', n: { $sum: 1 }, ids: { $push: '$_id' } } },
            { $match: { n: { $gt: 1 } } },
            { $limit: 50 }
          ])
          .toArray();
        if (rows.length) {
          report.blockers.push({
            type: 'duplicate_razorpayPaymentId',
            count: rows.length,
            note: 'Do not create unique index until duplicates are manually resolved'
          });
        }
        return { duplicateGroups: rows.length, samples: rows.slice(0, 5) };
      }
    },
    {
      name: 'nullEmptyMissingPaymentIds',
      run: async (coll) => {
        const missing = await coll.countDocuments({
          $or: [
            { razorpayPaymentId: { $exists: false } },
            { razorpayPaymentId: null },
            { razorpayPaymentId: '' }
          ]
        });
        return { missingOrEmpty: missing };
      }
    },
    {
      name: 'duplicateCodIdempotencyKeys',
      run: async (coll) => {
        const rows = await coll
          .aggregate([
            { $match: { idempotencyKey: { $type: 'string', $gt: '' } } },
            { $group: { _id: '$idempotencyKey', n: { $sum: 1 } } },
            { $match: { n: { $gt: 1 } } },
            { $limit: 20 }
          ])
          .toArray();
        if (rows.length) {
          report.blockers.push({ type: 'duplicate_idempotencyKey', count: rows.length });
        }
        return { duplicateGroups: rows.length };
      }
    }
  ]);

  await inspect('inventoryledgers', [
    {
      name: 'duplicateLedgerKeys',
      run: async (coll) => {
        const rows = await coll
          .aggregate([
            { $match: { idempotencyKey: { $type: 'string', $gt: '' } } },
            { $group: { _id: '$idempotencyKey', n: { $sum: 1 } } },
            { $match: { n: { $gt: 1 } } },
            { $limit: 20 }
          ])
          .toArray();
        if (rows.length) {
          report.blockers.push({ type: 'duplicate_ledger_idempotencyKey', count: rows.length });
        }
        return { duplicateGroups: rows.length };
      }
    },
    {
      name: 'pendingLedgers',
      run: async (coll) => {
        const n = await coll.countDocuments({ status: 'pending' });
        return { pending: n };
      }
    }
  ]);

  await inspect('refundjobs', [
    {
      name: 'duplicateRefundKeys',
      run: async (coll) => {
        const rows = await coll
          .aggregate([
            { $match: { idempotencyKey: { $type: 'string', $gt: '' } } },
            { $group: { _id: '$idempotencyKey', n: { $sum: 1 } } },
            { $match: { n: { $gt: 1 } } }
          ])
          .toArray();
        return { duplicateGroups: rows.length };
      }
    }
  ]);

  report.migrationPlan = [
    '1. Run this audit against the target DB (staging first).',
    '2. If duplicate razorpayPaymentId / idempotencyKey groups exist: export samples, resolve manually — NEVER auto-delete financial rows.',
    '3. Ensure partial unique indexes exist (empty strings excluded) for orders.razorpayPaymentId, orders.idempotencyKey, inventoryledgers.idempotencyKey, refundjobs.idempotencyKey.',
    '4. Create missing unique indexes with { background: true } / createIndexes during a maintenance window — only after duplicates = 0.',
    '5. Do not drop existing indexes without approval.',
    '6. After deploy, re-run audit and confirm unique flags present.'
  ];

  console.log(JSON.stringify(report, null, 2));
  await mongoose.disconnect();
  process.exit(report.blockers.length ? 2 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

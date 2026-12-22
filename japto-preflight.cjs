// Japto main 1be542e. Run from the deployed server directory. No app startup.
const specs = [
  {"collection":"categories","key":{"slug":1},"unique":true},
  {"collection":"codapionenquiries","key":{"enquiryId":1},"unique":true},
  {"collection":"codcashholds","key":{"collectorId":1},"unique":true},
  {"collection":"coddeposits","key":{"idempotencyKey":1},"unique":true},
  {"collection":"coupons","key":{"code":1},"unique":true},
  {"collection":"deliveries","key":{"orderId":1},"unique":true},
  {"collection":"earningpayouts","key":{"idempotencyKey":1},"unique":true},
  {"collection":"earningpayouts","key":{"paymentReference":1},"unique":true,"partialFilterExpression":{"paymentReference":{"$type":"string","$gt":""}}},
  {"collection":"earningpayoutholds","key":{"postingId":1},"unique":true},
  {"collection":"emailsettings","key":{"key":1},"unique":true},
  {"collection":"financialpostings","key":{"idempotencyKey":1},"unique":true},
  {"collection":"franchises","key":{"applicationId":1},"unique":true,"sparse":true},
  {"collection":"inventoryledgers","key":{"idempotencyKey":1},"unique":true,"partialFilterExpression":{"idempotencyKey":{"$type":"string","$gt":""}}},
  {"collection":"orders","key":{"orderNumber":1},"unique":true},
  {"collection":"orders","key":{"razorpayPaymentId":1},"unique":true,"partialFilterExpression":{"razorpayPaymentId":{"$type":"string","$gt":""}}},
  {"collection":"orders","key":{"idempotencyKey":1},"unique":true,"partialFilterExpression":{"idempotencyKey":{"$type":"string","$gt":""}}},
  {"collection":"platformconfigs","key":{"key":1},"unique":true},
  {"collection":"refundjobs","key":{"idempotencyKey":1},"unique":true},
  {"collection":"returnevidences","key":{"url":1},"unique":true},
  {"collection":"returnlineholds","key":{"key":1},"unique":true},
  {"collection":"returnlogistics","key":{"returnRequestId":1},"unique":true},
  {"collection":"returnrequests","key":{"returnNumber":1},"unique":true},
  {"collection":"returnrequests","key":{"idempotencyKey":1},"unique":true},
  {"collection":"ridernotifications","key":{"meta.dedupeKey":1},"unique":true,"sparse":true},
  {"collection":"sitesettings","key":{"key":1},"unique":true},
  {"collection":"storeproductpricings","key":{"storeId":1,"productId":1},"unique":true},
  {"collection":"users","key":{"email":1},"sparse":true},
  {"collection":"users","key":{"referralCode":1}},
  {"collection":"users","key":{"role":1,"status":1}},
  {"collection":"users","key":{"phone":1,"role":1},"unique":true},
  {"collection":"users","key":{"email":1,"role":1},"unique":true,"partialFilterExpression":{"email":{"$type":"string"}}},
  {"collection":"verifiedpayments","key":{"paymentId":1},"unique":true},
  {"collection":"verifiedpayments","key":{"createdAt":1},"expireAfterSeconds":2592000},
  {"collection":"wishlists","key":{"userId":1,"productId":1},"unique":true}
];

const { createRequire } = require('node:module');
const { resolve } = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const local = createRequire(resolve('package.json'));
const sameKey = (a, b) => isDeepStrictEqual(Object.entries(a.key), Object.entries(b.key));
function matches(a, b) {
  return sameKey(a, b) && !!a.unique === !!b.unique && !!a.sparse === !!b.sparse &&
    a.expireAfterSeconds === b.expireAfterSeconds && !a.collation && !a.hidden &&
    isDeepStrictEqual(a.partialFilterExpression, b.partialFilterExpression);
}

// Scalar keys only. Refuse to certify arrays or incomplete scans.
async function duplicates(coll, spec) {
  const fields = Object.keys(spec.key);
  const filter = spec.partialFilterExpression ||
    (spec.sparse ? { [fields[0]]: { $exists: true } } : {});
  const group = fields.map(f => ({ $ifNull: ['$' + f, null] }));
  const [result] = await coll.aggregate([
    { $match: filter },
    { $group: { _id: group, count: { $sum: 1 },
      array: { $max: { $or: fields.map(f => ({ $isArray: '$' + f })) } } } },
    { $match: { $or: [{ count: { $gt: 1 } }, { array: true }] } },
    { $count: 'groups' }
  ], { allowDiskUse: false, maxTimeMS: 15000 }).toArray();
  return result?.groups || 0;
}

async function audit(db) {
  const report = { checkedUnique: 0, issues: [], ratingsAtRisk: {} };
  const hello = await db.command({ hello: 1 });
  report.topology = hello.setName ? 'replica set' : hello.msg === 'isdbgrid' ? 'mongos' : 'standalone';
  const names = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map(c => c.name));
  if (!names.has('users') || !names.has('orders')) throw Error('Wrong or incomplete target');
  for (const name of new Set(specs.map(s => s.collection))) {
    const planned = specs.filter(s => s.collection === name);
    if (!names.has(name)) {
      report.issues.push({ collection: name, review: 'collection absent' });
      continue;
    }
    const coll = db.collection(name);
    const indexes = await coll.indexes();
    if (name === 'users') {
      for (const idx of indexes) {
        if (idx.name !== '_id_' && !planned.some(s => matches(idx, s))) {
          report.issues.push({ collection: name, key: idx.key, review: 'startup may drop index' });
        }
      }
    }
    for (const spec of planned) {
      if (indexes.some(i => matches(i, spec))) {
        if (spec.unique) report.checkedUnique++;
        continue;
      }
      const issue = { collection: name, key: spec.key,
        review: indexes.some(i => sameKey(i, spec)) ? 'different options' : 'missing index' };
      if (spec.unique) {
        try { issue.duplicateOrArrayGroups = await duplicates(coll, spec); }
        catch { issue.duplicateOrArrayGroups = 'UNKNOWN'; }
      }
      if (spec.expireAfterSeconds) issue.review = 'Review 30-day TTL before startup';
      report.issues.push(issue);
    }
  }
  for (const [name, field] of [['stores', 'reviewsCount'], ['services', 'reviews']]) {
    if (names.has(name)) report.ratingsAtRisk[name] = await db.collection(name).countDocuments(
      { $or: [{ rating: { $gt: 0 } }, { [field]: { $gt: 0 } }] }, { maxTimeMS: 15000 });
  }
  return report;
}

async function main() {
  const { MongoClient } = local('mongoose').mongo;
  const expected = process.argv[2];
  const uri = process.env.MONGODB_URI || local('dotenv').parse(require('node:fs').readFileSync('.env')).MONGODB_URI;
  if (!uri || !expected) throw Error('Explicit target required');
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000, maxPoolSize: 1 });
  try {
    const db = client.db();
    if (db.databaseName !== expected) throw Error('Target mismatch');
    await client.connect();
    const report = await audit(db);
    console.log(JSON.stringify(report, null, 2));
    if (report.issues.length || Object.values(report.ratingsAtRisk).some(Boolean)) process.exitCode = 2;
  } finally {
    await client.close();
  }
}

if (require.main === module) main().catch(() => {
  console.error('INCOMPLETE: check server directory, MONGODB_URI, expected DB name, permissions and connectivity. Do not restart.');
  process.exitCode = 1;
});
module.exports = { audit, matches, specs };

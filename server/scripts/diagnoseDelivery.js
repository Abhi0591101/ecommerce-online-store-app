/**
 * Read-only delivery consistency diagnostic.
 *
 * Usage: node scripts/diagnoseDelivery.js
 * Optional: MONGODB_URI=... (defaults to process.env / .env, then local japto)
 *
 * Prints findings and a dry-run repair plan.
 * Does not update, delete, cancel, refund, or create records.
 */
require('dotenv').config();
const mongoose = require('mongoose');

mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);

const URI = process.env.MONGODB_URI || process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/japto';

async function main() {
  await mongoose.connect(URI, {
    serverSelectionTimeoutMS: 8000,
    autoIndex: false,
    autoCreate: false
  });
  const { loadDeliveryDiagnostic } = require('../utils/deliveryDiagnostic');
  const report = await loadDeliveryDiagnostic();
  const output = {
    mode: 'read-only',
    writes: false,
    uriHost: URI.replace(/\/\/.*@/, '//***@').slice(0, 80),
    ...report
  };
  console.log(JSON.stringify(output, null, 2));
  await mongoose.disconnect();
  process.exit(report.findingCount ? 2 : 0);
}

main().catch(async (err) => {
  console.error(err);
  try {
    await mongoose.disconnect();
  } catch {
    /* already closed */
  }
  process.exit(1);
});

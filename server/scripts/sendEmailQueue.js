/**
 * Process queued emails using Admin Panel Email settings (DB),
 * falling back to server/.env SMTP_* if DB empty.
 *
 *   npm run emails:send
 *   npm run emails:send --prefix server
 */
require('dotenv').config();
const mongoose = require('mongoose');
const connectDB = require('../config/db');
const { sendQueuedEmails } = require('../utils/sendQueuedEmails');

const run = async () => {
  await connectDB();
  const result = await sendQueuedEmails({ limit: 50 });
  if (result.skippedReason) {
    console.error(result.skippedReason);
    process.exit(1);
  }
  console.log(
    `Processed ${result.processed}: sent=${result.sent} failed=${result.failed}`
  );
  if (result.errors?.length) {
    console.log(result.errors);
  }
  await mongoose.connection.close();
  process.exit(result.failed ? 1 : 0);
};

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

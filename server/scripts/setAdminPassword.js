/**
 * Set / reset superadmin password.
 *   node scripts/setAdminPassword.js 9810632996
 *   node scripts/setAdminPassword.js 9810632996 9999900000
 */
require('dotenv').config();
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const connectDB = require('../config/db');
const User = require('../models/User');

const run = async () => {
  const newPassword = String(process.argv[2] || '').trim();
  const phone = String(process.argv[3] || '9999900000').trim();
  if (!newPassword || newPassword.length < 6) {
    console.error('Usage: node scripts/setAdminPassword.js <password> [phone]');
    process.exit(1);
  }
  await connectDB();
  let admin = await User.findOne({ phone, role: 'superadmin' });
  if (!admin) {
    admin = await User.findOne({ role: 'superadmin' }).sort({ createdAt: 1 });
  }
  if (!admin) {
    const hash = await bcrypt.hash(newPassword, 10);
    admin = await User.create({
      name: 'Platform Super Admin',
      phone: phone || '9999900000',
      email: 'admin@japto.in',
      password: hash,
      role: 'superadmin',
      status: 'approved'
    });
    console.log(`Created superadmin phone=${admin.phone}`);
  } else {
    admin.password = await bcrypt.hash(newPassword, 10);
    await admin.save();
    console.log(`Updated superadmin password phone=${admin.phone}`);
  }
  await mongoose.connection.close();
  process.exit(0);
};

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

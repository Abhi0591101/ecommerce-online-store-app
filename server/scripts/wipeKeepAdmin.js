/**
 * Wipe all business data; keep only superadmin user(s).
 *   npm run wipe:keep-admin --prefix server
 *   node scripts/wipeKeepAdmin.js
 */
require('dotenv').config();
const mongoose = require('mongoose');
const connectDB = require('../config/db');

const MODELS = [
  'Delivery',
  'Order',
  'StoreProductPricing',
  'Product',
  'ProductReview',
  'Store',
  'Category',
  'Service',
  'ServiceArea',
  'FranchiseNotification',
  'Franchise',
  'SellerNotification',
  'CustomerNotification',
  'AdminNotification',
  'AdminAlert',
  'RiderNotification',
  'RiderRequest',
  'Wishlist',
  'WalletLedger',
  'Complaint',
  'SupportRequest',
  'Banner',
  'Coupon',
  'EmailQueue',
  'PlatformConfig',
  'SiteSettings',
  'EmailSettings'
];

const run = async () => {
  await connectDB();

  const User = require('../models/User');
  const admins = await User.find({ role: 'superadmin' }).select('_id name phone email');
  console.log(`Keeping ${admins.length} superadmin(s):`);
  admins.forEach((a) => console.log(`  - ${a.name} | ${a.phone} | ${a.email || '-'}`));

  for (const name of MODELS) {
    try {
      const Model = require(`../models/${name}`);
      const res = await Model.deleteMany({});
      console.log(`Cleared ${name}: ${res.deletedCount}`);
    } catch (e) {
      console.warn(`Skip ${name}: ${e.message}`);
    }
  }

  const userRes = await User.deleteMany({ role: { $ne: 'superadmin' } });
  console.log(`Cleared non-admin users: ${userRes.deletedCount}`);

  const left = await User.countDocuments({ role: 'superadmin' });
  if (left === 0) {
    const bcrypt = require('bcryptjs');
    const passwordHash = await bcrypt.hash('Admin@123', 10);
    await User.create({
      name: 'Platform Super Admin',
      phone: '9999900000',
      email: 'admin@japto.in',
      password: passwordHash,
      role: 'superadmin',
      status: 'approved'
    });
    console.log('No admin found — created default superadmin phone 9999900000');
  }

  console.log('\n✅ Wipe done. Only admin user(s) remain.');
  await mongoose.connection.close();
  process.exit(0);
};

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

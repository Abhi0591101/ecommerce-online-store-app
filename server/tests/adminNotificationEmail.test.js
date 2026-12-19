/**
 * Admin notification email recipients and queue rows.
 * Isolated DB: japto_inventory_test. Deletes only rows this file creates.
 * Does not call SMTP.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const User = require('../models/User');
const Store = require('../models/Store');
const EmailQueue = require('../models/EmailQueue');
const {
  buildAdminNotificationMail,
  collectAudienceEmails,
  queueAudienceEmails
} = require('../utils/adminNotificationEmail');

const URI = process.env.MONGODB_URI_TEST || 'mongodb://127.0.0.1:27017/japto_inventory_test';
const stamp = Date.now().toString().slice(-8);
const sellerEmail = `notice.seller.${stamp}@example.com`;
const pendingEmail = `notice.pending.${stamp}@example.com`;

describe('admin notification email', () => {
  const created = { users: [], stores: [], queue: [] };

  before(async () => {
    await mongoose.connect(URI);
  });

  after(async () => {
    await EmailQueue.deleteMany({ template: 'admin_notification', subject: 'Store hours' });
    if (created.queue.length) await EmailQueue.deleteMany({ _id: { $in: created.queue } });
    if (created.stores.length) await Store.deleteMany({ _id: { $in: created.stores } });
    if (created.users.length) await User.deleteMany({ _id: { $in: created.users } });
    await mongoose.disconnect();
  });

  it('escapes the title and message in the email body', () => {
    const mail = buildAdminNotificationMail('Sale <today>', 'Use code A&B\nThanks');
    assert.equal(mail.subject, 'Sale <today>');
    assert.match(mail.html, /Sale &lt;today&gt;/);
    assert.match(mail.html, /Use code A&amp;B<br\/>Thanks/);
    assert.equal(mail.html.includes('<today>'), false);
  });

  it('ignores attachment paths outside the notifications folder', () => {
    const { normalizeNoticeAttachments } = require('../utils/adminNotificationEmail');
    assert.deepEqual(normalizeNoticeAttachments([{ url: '/api/media/banners/x.pdf', name: 'x.pdf' }]), []);
    assert.deepEqual(normalizeNoticeAttachments([{ url: '/api/media/notifications/../secret.pdf', name: 'x.pdf' }]), []);
  });

  it('queues email only for approved sellers who have an address', async () => {
    const seller = await User.create({
      name: 'Notice Seller',
      phone: `71${stamp}`,
      email: sellerEmail,
      role: 'store_owner'
    });
    const pending = await User.create({
      name: 'Pending Seller',
      phone: `72${stamp}`,
      email: pendingEmail,
      role: 'store_owner'
    });
    created.users.push(seller._id, pending._id);

    const store = await Store.create({
      name: 'Notice Store',
      ownerId: seller._id,
      phone: seller.phone,
      photoUrl: 'https://example.com/s.jpg',
      address: 'Test lane',
      pincode: '201301',
      status: 'approved',
      location: { type: 'Point', coordinates: [77.39, 28.53] }
    });
    const pendingStore = await Store.create({
      name: 'Pending Store',
      ownerId: pending._id,
      phone: pending.phone,
      photoUrl: 'https://example.com/p.jpg',
      address: 'Pending lane',
      pincode: '201301',
      status: 'pending',
      location: { type: 'Point', coordinates: [77.4, 28.54] }
    });
    created.stores.push(store._id, pendingStore._id);

    const emails = await collectAudienceEmails('sellers');
    assert.equal(emails.includes(sellerEmail), true);
    assert.equal(emails.includes(pendingEmail), false);

    const queued = await queueAudienceEmails({
      audience: 'sellers',
      title: 'Store hours',
      body: 'Please update tonight'
    });
    assert.ok(queued.queued >= 1);
    const rows = await EmailQueue.find({
      to: sellerEmail,
      template: 'admin_notification',
      subject: 'Store hours'
    });
    created.queue.push(...rows.map((r) => r._id));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, 'queued');
    const pendingRows = await EmailQueue.countDocuments({ to: pendingEmail, template: 'admin_notification' });
    assert.equal(pendingRows, 0);
  });
});

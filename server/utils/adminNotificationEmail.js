const User = require('../models/User');
const Store = require('../models/Store');
const Franchise = require('../models/Franchise');
const { queueEmail } = require('./emailQueue');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const escapeHtml = (value) =>
  String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const normalizeEmail = (value) => {
  const email = String(value || '')
    .trim()
    .toLowerCase();
  return EMAIL_RE.test(email) ? email : '';
};

const addEmail = (set, value) => {
  const email = normalizeEmail(value);
  if (email) set.add(email);
};

const collectAudienceEmails = async (audience = 'all') => {
  const emails = new Set();

  if (audience === 'sellers' || audience === 'all') {
    const stores = await Store.find({ status: 'approved' }).select('ownerId').lean();
    const ownerIds = stores.map((s) => s.ownerId).filter(Boolean);
    if (ownerIds.length) {
      const owners = await User.find({ _id: { $in: ownerIds } }).select('email').lean();
      owners.forEach((u) => addEmail(emails, u.email));
    }
  }

  if (audience === 'customers' || audience === 'all') {
    const customers = await User.find({ role: 'customer' }).select('email').lean();
    customers.forEach((u) => addEmail(emails, u.email));
  }

  if (audience === 'delivery' || audience === 'all') {
    const drivers = await User.find({ role: 'driver' }).select('email').lean();
    drivers.forEach((u) => addEmail(emails, u.email));
  }

  if (audience === 'franchise' || audience === 'all') {
    const franchises = await Franchise.find({ status: 'approved' }).select('email').lean();
    franchises.forEach((f) => addEmail(emails, f.email));
    const franchiseUsers = await User.find({ role: 'franchise' }).select('email').lean();
    franchiseUsers.forEach((u) => addEmail(emails, u.email));
  }

  return [...emails];
};

const buildAdminNotificationMail = (title, body) => {
  const safeTitle = escapeHtml(title);
  const safeBody = escapeHtml(body).replace(/\n/g, '<br/>');
  return {
    subject: String(title || '').trim(),
    text: String(body || ''),
    html: `<!DOCTYPE html>
<html><body style="margin:0;background:#f1f5f9;font-family:Segoe UI,Roboto,Arial,sans-serif;color:#0f172a;">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px;"><tr><td align="center">
  <table width="560" style="max-width:560px;background:#fff;border-radius:16px;border:1px solid #e2e8f0;overflow:hidden;">
    <tr><td style="background:#1e3a8a;padding:22px 28px;">
      <p style="margin:0;color:#c7d2fe;font-size:12px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;">Japto.in</p>
      <h1 style="margin:8px 0 0;color:#fff;font-size:20px;">${safeTitle}</h1>
    </td></tr>
    <tr><td style="padding:24px 28px;">
      <p style="margin:0;font-size:14px;line-height:1.7;color:#334155;">${safeBody}</p>
    </td></tr>
  </table>
  </td></tr></table>
</body></html>`
  };
};

const queueAudienceEmails = async ({ audience, title, body }) => {
  const recipients = await collectAudienceEmails(audience);
  const mail = buildAdminNotificationMail(title, body);
  let queued = 0;
  for (const to of recipients) {
    await queueEmail({
      to,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
      template: 'admin_notification',
      meta: { audience }
    });
    queued += 1;
  }
  return { queued, recipients: recipients.length };
};

module.exports = {
  escapeHtml,
  normalizeEmail,
  collectAudienceEmails,
  buildAdminNotificationMail,
  queueAudienceEmails
};

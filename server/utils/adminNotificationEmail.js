const fs = require('fs');
const path = require('path');
const User = require('../models/User');
const Store = require('../models/Store');
const Franchise = require('../models/Franchise');
const { queueEmail } = require('./emailQueue');
const { toAbsoluteUploadUrl, toLocalUploadPath } = require('./uploadsPath');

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

const normalizeNoticeAttachments = (list) => {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list.slice(0, 5)) {
    const url = String(item?.url || '').trim().split('?')[0];
    if (!url.startsWith('/api/media/notifications/') || url.includes('..')) continue;
    const localPath = toLocalUploadPath(url);
    if (!localPath || !fs.existsSync(localPath)) continue;
    const name = String(item?.name || path.basename(localPath)).replace(/[\\/]/g, '').slice(0, 120) || path.basename(localPath);
    out.push({
      url,
      name,
      mime: String(item?.mime || '').slice(0, 120),
      localPath
    });
  }
  return out;
};

const noticeAttachmentMailParts = (attachments = []) => {
  const files = normalizeNoticeAttachments(attachments);
  const mailAttachments = files.map((file) => ({
    filename: file.name,
    contentType: file.mime || 'application/octet-stream',
    contentBase64: fs.readFileSync(file.localPath).toString('base64'),
    contentDisposition: 'attachment'
  }));
  const links = files
    .map((file) => {
      const href = escapeHtml(toAbsoluteUploadUrl(file.url));
      return `<li style="margin:0 0 6px;"><a href="${href}" target="_blank" rel="noreferrer">${escapeHtml(file.name)}</a></li>`;
    })
    .join('');
  const html = links
    ? `<p style="margin:16px 0 6px;font-size:13px;font-weight:700;color:#0f172a;">Attached files</p><ul style="margin:0;padding-left:18px;">${links}</ul>`
    : '';
  const text = files.map((file) => `${file.name}: ${toAbsoluteUploadUrl(file.url)}`).join('\n');
  return { files, mailAttachments, html, text };
};

const buildAdminNotificationMail = (title, body, attachments = []) => {
  const safeTitle = escapeHtml(title);
  const safeBody = escapeHtml(body).replace(/\n/g, '<br/>');
  const files = noticeAttachmentMailParts(attachments);
  return {
    subject: String(title || '').trim(),
    text: [String(body || ''), files.text].filter(Boolean).join('\n\n'),
    attachments: files.mailAttachments,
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
      ${files.html}
    </td></tr>
  </table>
  </td></tr></table>
</body></html>`
  };
};

const queueAudienceEmails = async ({ audience, title, body, attachments = [] }) => {
  const recipients = await collectAudienceEmails(audience);
  const mail = buildAdminNotificationMail(title, body, attachments);
  let queued = 0;
  for (const to of recipients) {
    await queueEmail({
      to,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
      attachments: mail.attachments,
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
  normalizeNoticeAttachments,
  queueAudienceEmails
};

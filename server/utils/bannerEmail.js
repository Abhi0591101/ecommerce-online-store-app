const User = require('../models/User');
const { queueEmail } = require('./emailQueue');
const { escapeHtml, collectAudienceEmails, normalizeEmail } = require('./adminNotificationEmail');
const { toAbsoluteUploadUrl } = require('./uploadsPath');
const { externalUrl, normalizeTextStyle, normalizeBorder, normalizeTextPosition, normalizeImageFit } = require('./externalUrl');

const EMAIL_AUDIENCE = {
  storefront: 'customers',
  customer: 'customers',
  seller: 'sellers',
  delivery: 'delivery',
  franchise: 'franchise',
  all: 'all'
};

const absoluteMediaUrl = (url) => {
  const raw = String(url || '').trim();
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) return raw;
  return toAbsoluteUploadUrl(raw.startsWith('/') ? raw : `/${raw}`);
};

const collectBannerEmails = async (audience) => {
  if (audience === 'admin') {
    const admins = await User.find({ role: 'superadmin' }).select('email').lean();
    return [...new Set(admins.map((u) => normalizeEmail(u.email)).filter(Boolean))];
  }
  return collectAudienceEmails(EMAIL_AUDIENCE[audience] || 'customers');
};

const FONT_STACK = {
  arial: 'Arial, Helvetica, sans-serif',
  georgia: 'Georgia, serif',
  times: '"Times New Roman", Times, serif',
  verdana: 'Verdana, Geneva, sans-serif',
  trebuchet: '"Trebuchet MS", sans-serif',
  courier: '"Courier New", Courier, monospace'
};

const TEXT_ALIGN = {
  'top-left': ['top', 'left'],
  top: ['top', 'center'],
  'top-right': ['top', 'right'],
  left: ['middle', 'left'],
  center: ['middle', 'center'],
  right: ['middle', 'right'],
  'bottom-left': ['bottom', 'left'],
  bottom: ['bottom', 'center'],
  'bottom-right': ['bottom', 'right']
};

const buildBannerMail = (banner = {}) => {
  const title = String(banner.title || banner.text || '').trim();
  const emailSubject = String(banner.emailSubject || '').trim();
  const emailContent = String(banner.emailContent || '').trim();
  const imageUrl = absoluteMediaUrl(banner.imageUrl);
  const linkUrl = externalUrl(banner.linkUrl);
  const style = normalizeTextStyle(banner);
  const border = normalizeBorder(banner);
  const position = normalizeTextPosition(banner.textPosition);
  const fit = normalizeImageFit(banner.imageFit);
  const [valign, align] = TEXT_ALIGN[position] || TEXT_ALIGN.center;
  const height = Number(banner.height) > 0 ? Math.min(800, Math.round(Number(banner.height))) : 280;
  const safeTitle = escapeHtml(title);
  const safeImage = escapeHtml(imageUrl);
  const safeLink = escapeHtml(linkUrl);
  const chipBg = style.textBackgroundOn ? style.textBackground : 'transparent';
  const textChip = title
    ? `<span style="display:inline-block;max-width:85%;padding:8px 12px;border-radius:12px;color:${style.textColor};background:${chipBg};font-size:${style.fontSize}px;font-style:${style.fontStyle};font-family:${FONT_STACK[style.fontFamily] || FONT_STACK.arial};font-weight:${style.fontWeight};line-height:1.25;">${safeTitle}</span>`
    : '';
  const bannerCell = `<td background="${safeImage}" valign="${valign}" align="${align}" height="${height}" style="height:${height}px;background-image:url('${safeImage}');background-repeat:no-repeat;background-position:center;background-size:${fit};padding:16px;">${textChip}</td>`;
  const card = `<table width="560" cellpadding="0" cellspacing="0" style="width:100%;max-width:560px;border-collapse:separate;background:#f1f5f9;border:${border.borderWidth}px solid ${border.borderColor};border-radius:${border.borderRadius}px;overflow:hidden;"><tr>${bannerCell}</tr></table>`;
  const contentBlock = emailContent
    ? `<p style="margin:16px 0 0;max-width:560px;font-size:14px;line-height:1.7;color:#334155;text-align:left;">${escapeHtml(emailContent).replace(/\n/g, '<br/>')}</p>`
    : '';

  return {
    subject: emailSubject || title || 'Japto.in update',
    text: [emailSubject || title, emailContent, linkUrl].filter(Boolean).join('\n\n'),
    html: `<!DOCTYPE html>
<html><body style="margin:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px;"><tr><td align="center">
  ${linkUrl ? `<a href="${safeLink}" style="text-decoration:none;">${card}</a>` : card}
  ${contentBlock}
  </td></tr></table>
</body></html>`
  };
};

const queueBannerEmails = async (banner) => {
  const audience = banner?.audience || '';
  const recipients = await collectBannerEmails(audience);
  const mail = buildBannerMail(banner);
  let queued = 0;
  for (const to of recipients) {
    await queueEmail({
      to,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
      template: 'admin_banner',
      meta: { bannerId: String(banner._id || ''), audience }
    });
    queued += 1;
  }
  return { queued };
};

module.exports = {
  absoluteMediaUrl,
  collectBannerEmails,
  buildBannerMail,
  queueBannerEmails
};

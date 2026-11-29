const fs = require('fs');
const path = require('path');

const LOGO_FILENAME = 'japto-logo.jpg';
/** Use domain-style CID — most mail clients (Gmail/Outlook) resolve this reliably */
const LOGO_CID = 'logo@japto.in';
const LOGO_PATH = path.join(__dirname, '../public', LOGO_FILENAME);

const readLogoBuffer = () => {
  if (!fs.existsSync(LOGO_PATH)) return null;
  return fs.readFileSync(LOGO_PATH);
};

/** Public https URL for logo (when site is live). Recipients cannot load localhost. */
const publicLogoUrl = () => {
  const raw = String(
    process.env.PUBLIC_APP_URL ||
      process.env.APP_URL ||
      process.env.BRAND_LOGO_URL ||
      'https://www.japto.in'
  ).trim();
  if (raw.includes('/japto-logo')) return raw;
  return `${raw.replace(/\/$/, '')}/japto-logo.jpg`;
};

/** Inline CID attachment — required so inbox shows logo without remote fetch. */
const japtoLogoAttachment = () => {
  const content = readLogoBuffer();
  if (!content) return null;
  return {
    filename: LOGO_FILENAME,
    content,
    cid: LOGO_CID,
    contentDisposition: 'inline',
    contentType: 'image/jpeg'
  };
};

/** Square brand logo in email body (CID). Gmail inbox avatar is NOT controlled by this — see BIMI / Google profile photo. */
const japtoLogoProfileHtml = () => `
      <div style="text-align:center;margin:0 0 18px;">
        <img src="cid:${LOGO_CID}" alt="Japto.in" width="120" height="120" style="display:block;margin:0 auto;border-radius:16px;border:1px solid #e2e8f0;width:120px;height:120px;object-fit:contain;background:#fff;" />
      </div>`;

const hasLogoRef = (html) =>
  /cid:logo@japto\.in/i.test(html) || /cid:japto-logo/i.test(html);

/** Normalize old cid + inject profile logo if missing. */
const brandEmailHtml = (html = '') => {
  let out = String(html || '');
  out = out.replace(/cid:japto-logo/gi, `cid:${LOGO_CID}`);
  if (!hasLogoRef(out)) {
    const block = japtoLogoProfileHtml();
    if (/<body[^>]*>/i.test(out)) {
      out = out.replace(/<body([^>]*)>/i, `<body$1>${block}`);
    } else if (/<td[^>]*padding:28px[^>]*>/i.test(out)) {
      out = out.replace(/(<td[^>]*padding:28px[^>]*>)/i, `$1${block}`);
    } else {
      out = block + out;
    }
  }
  return out;
};

/** Merge Japto logo attachment + branded HTML into nodemailer options. */
const withJaptoLogo = (mailOptions = {}) => {
  const att = japtoLogoAttachment();
  const html = brandEmailHtml(mailOptions.html || '');
  const next = { ...mailOptions, html };
  if (!att) return next;
  return {
    ...next,
    attachments: [...(mailOptions.attachments || []), att]
  };
};

module.exports = {
  LOGO_CID,
  LOGO_PATH,
  LOGO_FILENAME,
  publicLogoUrl,
  japtoLogoAttachment,
  japtoLogoProfileHtml,
  brandEmailHtml,
  withJaptoLogo
};

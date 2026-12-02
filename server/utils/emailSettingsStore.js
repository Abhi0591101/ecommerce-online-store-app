const EmailSettings = require('../models/EmailSettings');

const LOGO_BLOCK = `
      <div style="text-align:center;margin:0 0 18px;">
        <img src="cid:logo@japto.in" alt="Japto.in" width="120" height="120" style="display:block;margin:0 auto;border-radius:16px;border:1px solid #e2e8f0;width:120px;height:120px;object-fit:contain;background:#fff;" />
      </div>`;

const PAYMENT_BLOCK = `
      <div style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:12px;padding:14px;margin:18px 0;">
        <p style="margin:0;font-size:12px;color:#047857;font-weight:700;">PAYMENT / REGISTRATION FEE</p>
        <p style="margin:8px 0 0;font-size:13px;color:#065f46;"><strong>Amount:</strong> {{registrationFeeAmount}}</p>
        <p style="margin:6px 0 0;font-size:13px;color:#065f46;"><strong>Payment mode:</strong> {{paymentMode}}</p>
        <p style="margin:10px 0 0;font-size:12px;color:#047857;font-weight:700;">ATTACHMENT (Payment proof)</p>
        <div style="margin:8px 0 0;">{{paymentProofHtml}}</div>
      </div>`;

const ADMIN_PAYMENT_BLOCK = `
      <div style="background:#eef2ff;border:1px solid #c7d2fe;border-radius:12px;padding:14px;margin:18px 0;">
        <p style="margin:0;font-size:12px;color:#3730a3;font-weight:700;">PAYMENT / REGISTRATION FEE</p>
        <p style="margin:8px 0 0;font-size:13px;color:#312e81;"><strong>Amount:</strong> {{registrationFeeAmount}}</p>
        <p style="margin:6px 0 0;font-size:13px;color:#312e81;"><strong>Payment mode:</strong> {{paymentMode}}</p>
        <p style="margin:10px 0 0;font-size:12px;color:#3730a3;font-weight:700;">ATTACHMENT (Payment proof)</p>
        <div style="margin:8px 0 0;">{{paymentProofHtml}}</div>
      </div>`;

const DEFAULT_APPLICANT_HTML = `<!DOCTYPE html>
<html><body style="margin:0;background:#f1f5f9;font-family:Segoe UI,Roboto,Arial,sans-serif;color:#0f172a;">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px;"><tr><td align="center">
  <table width="560" style="max-width:560px;background:#fff;border-radius:16px;border:1px solid #e2e8f0;overflow:hidden;">
    <tr><td style="background:linear-gradient(135deg,#0f766e,#059669);padding:28px;">
      <p style="margin:0;color:#ccfbf1;font-size:12px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;">Japto.in™</p>
      <h1 style="margin:8px 0 0;color:#fff;font-size:22px;">Franchise आवेदन प्राप्त</h1>
    </td></tr>
    <tr><td style="padding:28px;">
      ${LOGO_BLOCK}
      <p style="margin:0 0 12px;font-size:15px;">नमस्ते <strong>{{ownerName}}</strong>,</p>
      <p style="margin:0 0 16px;font-size:14px;line-height:1.7;color:#334155;">आपका Japto.in फ्रेंचाइज़ी आवेदन सफलतापूर्वक प्राप्त हो गया है। Head Office जल्द संपर्क करेगा।</p>
      <div style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:12px;padding:14px;margin-bottom:18px;">
        <p style="margin:0;font-size:12px;color:#047857;font-weight:700;">APPLICATION ID</p>
        <p style="margin:6px 0 0;font-size:20px;font-family:monospace;color:#065f46;font-weight:800;">{{applicationId}}</p>
      </div>
      <p style="margin:0;font-size:13px;color:#475569;"><strong>मोबाइल:</strong> {{phone}}</p>
      <p style="margin:6px 0 0;font-size:13px;color:#475569;"><strong>ईमेल:</strong> {{email}}</p>
      <p style="margin:6px 0 0;font-size:13px;color:#475569;"><strong>शहर / PIN:</strong> {{city}} / {{pincode}}</p>
      <p style="margin:6px 0 0;font-size:13px;color:#475569;"><strong>पता:</strong> {{address}}</p>
      <p style="margin:6px 0 0;font-size:13px;color:#475569;"><strong>Experience:</strong> {{businessExperience}}</p>
      <p style="margin:6px 0 0;font-size:13px;color:#475569;"><strong>Promoters:</strong> {{promoters}}</p>
      <p style="margin:16px 0 0;font-size:12px;color:#64748b;">नोट: फ्रेंचाइज़ी फीस Non-Refundable है। Agreement 5 वर्ष।</p>
    </td></tr>
  </table>
  </td></tr></table>
</body></html>`;

const DEFAULT_ADMIN_HTML = `<!DOCTYPE html>
<html><body style="margin:0;background:#f1f5f9;font-family:Segoe UI,Roboto,Arial,sans-serif;color:#0f172a;">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px;"><tr><td align="center">
  <table width="560" style="max-width:560px;background:#fff;border-radius:16px;border:1px solid #e2e8f0;overflow:hidden;">
    <tr><td style="background:linear-gradient(135deg,#9a3412,#ea580c);padding:28px;">
      <p style="margin:0;color:#ffedd5;font-size:12px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;">Japto.in™ Admin</p>
      <h1 style="margin:8px 0 0;color:#fff;font-size:22px;">नया Franchise आवेदन</h1>
    </td></tr>
    <tr><td style="padding:28px;">
      ${LOGO_BLOCK}
      <p style="margin:0 0 14px;font-size:14px;color:#334155;">Admin Dashboard में नया आवेदन आया है — कृपया रिव्यू करें।</p>
      <div style="background:#fff7ed;border:1px solid #fed7aa;border-radius:12px;padding:14px;margin-bottom:18px;">
        <p style="margin:0;font-size:12px;color:#c2410c;font-weight:700;">APPLICATION ID</p>
        <p style="margin:6px 0 0;font-size:18px;font-family:monospace;color:#9a3412;font-weight:800;">{{applicationId}}</p>
      </div>
      <p style="margin:0;font-size:13px;"><strong>आवेदक:</strong> {{ownerName}}</p>
      <p style="margin:6px 0 0;font-size:13px;"><strong>मोबाइल:</strong> {{phone}}</p>
      <p style="margin:6px 0 0;font-size:13px;"><strong>ईमेल:</strong> {{email}}</p>
      <p style="margin:6px 0 0;font-size:13px;"><strong>शहर / PIN:</strong> {{city}} / {{pincode}}</p>
      <p style="margin:6px 0 0;font-size:13px;"><strong>पता:</strong> {{address}}</p>
      <p style="margin:6px 0 0;font-size:13px;"><strong>Experience:</strong> {{businessExperience}}</p>
      <p style="margin:6px 0 0;font-size:13px;"><strong>Message:</strong> {{message}}</p>
      <p style="margin:6px 0 0;font-size:13px;"><strong>Promoters:</strong> {{promoters}}</p>
      <p style="margin:6px 0 0;font-size:13px;"><strong>Submitted:</strong> {{submittedAt}}</p>
    </td></tr>
  </table>
  </td></tr></table>
</body></html>`;

const DEFAULT_SELLER_APPLICANT_HTML = `<!DOCTYPE html>
<html><body style="margin:0;background:#f1f5f9;font-family:Segoe UI,Roboto,Arial,sans-serif;color:#0f172a;">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px;"><tr><td align="center">
  <table width="560" style="max-width:560px;background:#fff;border-radius:16px;border:1px solid #e2e8f0;overflow:hidden;">
    <tr><td style="background:linear-gradient(135deg,#0f766e,#059669);padding:28px;">
      <p style="margin:0;color:#ccfbf1;font-size:12px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;">Japto.in™</p>
      <h1 style="margin:8px 0 0;color:#fff;font-size:22px;">Seller आवेदन प्राप्त</h1>
    </td></tr>
    <tr><td style="padding:28px;">
      ${LOGO_BLOCK}
      <p style="margin:0 0 12px;font-size:15px;">नमस्ते <strong>{{ownerName}}</strong>,</p>
      <p style="margin:0 0 16px;font-size:14px;line-height:1.7;color:#334155;">आपका Japto.in seller registration (<strong>{{storeName}}</strong>) सफलतापूर्वक प्राप्त हो गया है। Admin verification के बाद login कर सकेंगे।</p>
      <div style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:12px;padding:14px;margin-bottom:18px;">
        <p style="margin:0;font-size:12px;color:#047857;font-weight:700;">APPLICATION ID</p>
        <p style="margin:6px 0 0;font-size:20px;font-family:monospace;color:#065f46;font-weight:800;">{{applicationId}}</p>
      </div>
      ${PAYMENT_BLOCK}
      <p style="margin:0;font-size:13px;color:#475569;"><strong>मोबाइल:</strong> {{phone}}</p>
      <p style="margin:6px 0 0;font-size:13px;color:#475569;"><strong>ईमेल:</strong> {{email}}</p>
      <p style="margin:6px 0 0;font-size:13px;color:#475569;"><strong>Store:</strong> {{storeName}}</p>
      <p style="margin:6px 0 0;font-size:13px;color:#475569;"><strong>पता:</strong> {{address}}</p>
      <p style="margin:6px 0 0;font-size:13px;color:#475569;"><strong>शहर / PIN:</strong> {{city}} / {{pincode}}</p>
      <p style="margin:6px 0 0;font-size:13px;color:#475569;"><strong>PAN:</strong> {{panNumber}}</p>
      <p style="margin:6px 0 0;font-size:13px;color:#475569;"><strong>Promoters:</strong> {{promoters}}</p>
      <p style="margin:16px 0 0;font-size:12px;color:#64748b;">कृपया अपना ईमेल चेक करें। Admin approval के बाद आप password से login कर सकते हैं।</p>
    </td></tr>
  </table>
  </td></tr></table>
</body></html>`;

const DEFAULT_SELLER_ADMIN_HTML = `<!DOCTYPE html>
<html><body style="margin:0;background:#f1f5f9;font-family:Segoe UI,Roboto,Arial,sans-serif;color:#0f172a;">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px;"><tr><td align="center">
  <table width="560" style="max-width:560px;background:#fff;border-radius:16px;border:1px solid #e2e8f0;overflow:hidden;">
    <tr><td style="background:linear-gradient(135deg,#1e3a8a,#3730a3);padding:28px;">
      <p style="margin:0;color:#c7d2fe;font-size:12px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;">Japto.in™ Admin</p>
      <h1 style="margin:8px 0 0;color:#fff;font-size:22px;">New Seller Registration</h1>
    </td></tr>
    <tr><td style="padding:28px;">
      ${LOGO_BLOCK}
      <p style="margin:0 0 14px;font-size:14px;color:#334155;">Review KYC docs in Admin → Sellers.</p>
      <div style="background:#eef2ff;border:1px solid #c7d2fe;border-radius:12px;padding:14px;margin-bottom:18px;">
        <p style="margin:0;font-size:12px;color:#3730a3;font-weight:700;">APPLICATION ID</p>
        <p style="margin:6px 0 0;font-size:20px;font-family:monospace;color:#312e81;font-weight:800;">{{applicationId}}</p>
      </div>
      ${ADMIN_PAYMENT_BLOCK}
      <p style="margin:0;font-size:13px;"><strong>Owner:</strong> {{ownerName}}</p>
      <p style="margin:6px 0 0;font-size:13px;"><strong>Store:</strong> {{storeName}}</p>
      <p style="margin:6px 0 0;font-size:13px;"><strong>Mobile:</strong> {{phone}}</p>
      <p style="margin:6px 0 0;font-size:13px;"><strong>Email:</strong> {{email}}</p>
      <p style="margin:6px 0 0;font-size:13px;"><strong>Address:</strong> {{address}}</p>
      <p style="margin:6px 0 0;font-size:13px;"><strong>City / PIN:</strong> {{city}} / {{pincode}}</p>
      <p style="margin:6px 0 0;font-size:13px;"><strong>PAN:</strong> {{panNumber}}</p>
      <p style="margin:6px 0 0;font-size:13px;"><strong>GST:</strong> {{gstNumber}}</p>
      <p style="margin:6px 0 0;font-size:13px;"><strong>Enrollment:</strong> {{enrollmentNumber}}</p>
      <p style="margin:6px 0 0;font-size:13px;"><strong>Bank:</strong> {{bankAccount}} / {{ifsc}}</p>
      <p style="margin:6px 0 0;font-size:13px;"><strong>Promoters:</strong> {{promoters}}</p>
      <p style="margin:6px 0 0;font-size:13px;"><strong>Submitted:</strong> {{submittedAt}}</p>
    </td></tr>
  </table>
  </td></tr></table>
</body></html>`;

const DEFAULT_RIDER_APPLICANT_HTML = `<!DOCTYPE html>
<html><body style="margin:0;background:#f1f5f9;font-family:Segoe UI,Roboto,Arial,sans-serif;color:#0f172a;">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px;"><tr><td align="center">
  <table width="560" style="max-width:560px;background:#fff;border-radius:16px;border:1px solid #e2e8f0;overflow:hidden;">
    <tr><td style="background:linear-gradient(135deg,#0f766e,#059669);padding:28px;">
      <p style="margin:0;color:#ccfbf1;font-size:12px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;">Japto.in™</p>
      <h1 style="margin:8px 0 0;color:#fff;font-size:22px;">Delivery Partner आवेदन प्राप्त</h1>
    </td></tr>
    <tr><td style="padding:28px;">
      ${LOGO_BLOCK}
      <p style="margin:0 0 12px;font-size:15px;">नमस्ते <strong>{{ownerName}}</strong>,</p>
      <p style="margin:0 0 16px;font-size:14px;line-height:1.7;color:#334155;">आपका Japto.in delivery partner registration सफलतापूर्वक प्राप्त हो गया है। Admin verification के बाद password से login कर सकेंगे।</p>
      <div style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:12px;padding:14px;margin-bottom:18px;">
        <p style="margin:0;font-size:12px;color:#047857;font-weight:700;">APPLICATION ID</p>
        <p style="margin:6px 0 0;font-size:20px;font-family:monospace;color:#065f46;font-weight:800;">{{applicationId}}</p>
      </div>
      <p style="margin:0;font-size:13px;color:#475569;"><strong>मोबाइल:</strong> {{phone}}</p>
      <p style="margin:6px 0 0;font-size:13px;color:#475569;"><strong>ईमेल:</strong> {{email}}</p>
      <p style="margin:6px 0 0;font-size:13px;color:#475569;"><strong>शहर:</strong> {{city}}</p>
      <p style="margin:6px 0 0;font-size:13px;color:#475569;"><strong>पता:</strong> {{address}}</p>
      <p style="margin:6px 0 0;font-size:13px;color:#475569;"><strong>Vehicle:</strong> {{vehicleType}} {{vehicleModel}}</p>
      <p style="margin:6px 0 0;font-size:13px;color:#475569;"><strong>Plate:</strong> {{plateNumber}}</p>
      <p style="margin:16px 0 0;font-size:12px;color:#64748b;">कृपया अपना ईमेल चेक करें। Admin approval के बाद आप password से login कर सकते हैं।</p>
    </td></tr>
  </table>
  </td></tr></table>
</body></html>`;

const DEFAULT_RIDER_ADMIN_HTML = `<!DOCTYPE html>
<html><body style="margin:0;background:#f1f5f9;font-family:Segoe UI,Roboto,Arial,sans-serif;color:#0f172a;">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px;"><tr><td align="center">
  <table width="560" style="max-width:560px;background:#fff;border-radius:16px;border:1px solid #e2e8f0;overflow:hidden;">
    <tr><td style="background:linear-gradient(135deg,#0f172a,#334155);padding:28px;">
      <p style="margin:0;color:#cbd5e1;font-size:12px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;">Japto.in™ Admin</p>
      <h1 style="margin:8px 0 0;color:#fff;font-size:22px;">New Delivery Partner</h1>
    </td></tr>
    <tr><td style="padding:28px;">
      ${LOGO_BLOCK}
      <p style="margin:0 0 14px;font-size:14px;color:#334155;">Review KYC in Admin → Delivery partners.</p>
      <div style="background:#f1f5f9;border:1px solid #cbd5e1;border-radius:12px;padding:14px;margin-bottom:18px;">
        <p style="margin:0;font-size:12px;color:#475569;font-weight:700;">APPLICATION ID</p>
        <p style="margin:6px 0 0;font-size:20px;font-family:monospace;color:#0f172a;font-weight:800;">{{applicationId}}</p>
      </div>
      <p style="margin:0;font-size:13px;"><strong>Name:</strong> {{ownerName}}</p>
      <p style="margin:6px 0 0;font-size:13px;"><strong>Mobile:</strong> {{phone}}</p>
      <p style="margin:6px 0 0;font-size:13px;"><strong>Email:</strong> {{email}}</p>
      <p style="margin:6px 0 0;font-size:13px;"><strong>City:</strong> {{city}}</p>
      <p style="margin:6px 0 0;font-size:13px;"><strong>Address:</strong> {{address}}</p>
      <p style="margin:6px 0 0;font-size:13px;"><strong>Aadhaar:</strong> {{aadhaarNo}}</p>
      <p style="margin:6px 0 0;font-size:13px;"><strong>Vehicle:</strong> {{vehicleType}} {{vehicleModel}}</p>
      <p style="margin:6px 0 0;font-size:13px;"><strong>Plate / Licence:</strong> {{plateNumber}} / {{licenseNo}}</p>
      <p style="margin:6px 0 0;font-size:13px;"><strong>Bank:</strong> {{bankAccount}} / {{ifsc}}</p>
      <p style="margin:6px 0 0;font-size:13px;"><strong>Submitted:</strong> {{submittedAt}}</p>
    </td></tr>
  </table>
  </td></tr></table>
</body></html>`;

const hasPaymentBlock = (html) => {
  const h = String(html || '');
  return (
    h.includes('{{registrationFeeTxnId}}') ||
    h.includes('PAYMENT / REGISTRATION FEE') ||
    h.includes('Razorpay Order ID') ||
    h.includes('{{paymentProofHtml}}')
  );
};

/** Refresh seller templates when old indigo design / Razorpay leftovers / missing proof */
const needsSellerPaymentPlaceholders = (html) => {
  const h = String(html || '');
  if (!h || !hasPaymentBlock(h)) return true;
  if (h.includes('Razorpay Order ID') || h.includes('Transaction ID') || h.includes('{{registrationFeeTxnId}}')) {
    return true;
  }
  if (!h.includes('{{paymentProofHtml}}') || !h.includes('{{paymentMode}}')) return true;
  if (!h.includes('ATTACHMENT (Payment proof)')) return true;
  if (!h.includes('APPLICATION ID') && !h.includes('FORM ID') && !h.includes('{{applicationId}}')) {
    return true;
  }
  if (h.includes('FORM ID')) return true; // rename label to APPLICATION ID
  // Old indigo English seller applicant → franchise-style green Hindi
  if (h.includes('#4338ca') || h.includes('Seller registration received')) return true;
  return false;
};

/** Franchise online payment removed — strip any leftover payment/gateway block */
const needsFranchisePaymentStrip = (html) => !html || hasPaymentBlock(html);

/** Refresh when missing CID logo, or still has old circular / duplicate text block */
const needsLogo = (html) => {
  const h = String(html || '');
  if (!h.includes('cid:logo@japto.in')) return true;
  if (h.includes('border-radius:50%')) return true;
  return false;
};

const getOrCreateEmailSettings = async () => {
  let s = await EmailSettings.findOne({ key: 'default' });
  if (!s) {
    s = await EmailSettings.create({
      key: 'default',
      // Defaults only — live SMTP is always Admin Panel DB (never .env)
      smtpProvider: 'custom',
      adminEmail: 'admin@japto.in',
      smtpHost: 'mail.japto.in',
      smtpPort: 465,
      smtpUser: 'admin@japto.in',
      smtpPass: '',
      smtpFrom: 'Japto.in <admin@japto.in>',
      smtpSecure: true,
      templates: {
        franchiseApplicant: {
          subject: 'Japto.in Franchise — आवेदन प्राप्त ({{applicationId}})',
          html: DEFAULT_APPLICANT_HTML
        },
        franchiseAdmin: {
          subject: '[Japto] New Franchise Application {{applicationId}}',
          html: DEFAULT_ADMIN_HTML
        },
        sellerApplicant: {
          subject: 'Japto.in Seller — आवेदन प्राप्त ({{applicationId}})',
          html: DEFAULT_SELLER_APPLICANT_HTML
        },
        sellerAdmin: {
          subject: '[Japto] New Seller Registration — {{storeName}}',
          html: DEFAULT_SELLER_ADMIN_HTML
        },
        riderApplicant: {
          subject: 'Japto.in Delivery Partner — Application received ({{applicationId}})',
          html: DEFAULT_RIDER_APPLICANT_HTML
        },
        riderAdmin: {
          subject: '[Japto] New Delivery Partner — {{applicationId}}',
          html: DEFAULT_RIDER_ADMIN_HTML
        }
      }
    });
  } else {
    let dirty = false;
    // Infer provider from host if missing — do NOT rewrite Gmail → Custom via .env
    if (!s.smtpProvider) {
      s.smtpProvider = s.smtpHost === 'smtp.gmail.com' ? 'gmail' : 'custom';
      dirty = true;
    }

    s.templates = s.templates || {};
    const refreshTpl = (key, subject, html, shouldRefresh) => {
      const cur = s.templates[key];
      if (shouldRefresh(cur?.html) || needsLogo(cur?.html)) {
        s.templates[key] = {
          subject: cur?.subject || subject,
          html
        };
        dirty = true;
        // Nested template maps need explicit mark or Mongoose may skip persist
        if (typeof s.markModified === 'function') s.markModified('templates');
      }
    };
    refreshTpl(
      'franchiseApplicant',
      'Japto.in Franchise — आवेदन प्राप्त ({{applicationId}})',
      DEFAULT_APPLICANT_HTML,
      needsFranchisePaymentStrip
    );
    refreshTpl(
      'franchiseAdmin',
      '[Japto] New Franchise Application {{applicationId}}',
      DEFAULT_ADMIN_HTML,
      needsFranchisePaymentStrip
    );
    refreshTpl(
      'sellerApplicant',
      'Japto.in Seller — आवेदन प्राप्त ({{applicationId}})',
      DEFAULT_SELLER_APPLICANT_HTML,
      needsSellerPaymentPlaceholders
    );
    refreshTpl(
      'sellerAdmin',
      '[Japto] New Seller Registration — {{storeName}}',
      DEFAULT_SELLER_ADMIN_HTML,
      needsSellerPaymentPlaceholders
    );
    const needsRiderTpl = (html) =>
      !html || !String(html).includes('{{applicationId}}') || needsLogo(html);
    refreshTpl(
      'riderApplicant',
      'Japto.in Delivery Partner — Application received ({{applicationId}})',
      DEFAULT_RIDER_APPLICANT_HTML,
      needsRiderTpl
    );
    refreshTpl(
      'riderAdmin',
      '[Japto] New Delivery Partner — {{applicationId}}',
      DEFAULT_RIDER_ADMIN_HTML,
      needsRiderTpl
    );
    if (dirty) await s.save();
  }
  return s;
};

const renderTemplate = (template, vars = {}) => {
  let out = String(template || '');
  for (const [k, v] of Object.entries(vars)) {
    const re = new RegExp(`\\{\\{\\s*${k}\\s*\\}\\}`, 'g');
    out = out.replace(re, String(v ?? ''));
  }
  return out;
};

const publicEmailSettings = (s) => {
  const obj = s.toObject ? s.toObject() : { ...s };
  return {
    ...obj,
    smtpPassSet: !!(obj.smtpPass && String(obj.smtpPass).length),
    smtpPass: obj.smtpPass ? '********' : ''
  };
};

module.exports = {
  getOrCreateEmailSettings,
  renderTemplate,
  publicEmailSettings,
  DEFAULT_APPLICANT_HTML,
  DEFAULT_ADMIN_HTML,
  DEFAULT_SELLER_APPLICANT_HTML,
  DEFAULT_SELLER_ADMIN_HTML,
  DEFAULT_RIDER_APPLICANT_HTML,
  DEFAULT_RIDER_ADMIN_HTML
};

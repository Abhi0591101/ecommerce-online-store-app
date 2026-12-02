const {
  getOrCreateEmailSettings,
  renderTemplate,
  DEFAULT_RIDER_APPLICANT_HTML,
  DEFAULT_RIDER_ADMIN_HTML,
  DEFAULT_APPLICANT_HTML,
  DEFAULT_ADMIN_HTML,
  DEFAULT_SELLER_APPLICANT_HTML,
  DEFAULT_SELLER_ADMIN_HTML
} = require('./emailSettingsStore');

const moneyInr = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

const buildVars = (app = {}) => ({
  applicationId: app.applicationId || app.storeId || '',
  ownerName: app.ownerName || app.name || '',
  phone: app.phone || '',
  email: app.email || '',
  city: app.city || '',
  pincode: app.pincode || '',
  address: app.address || app.fullAddress || '',
  storeName: app.storeName || '',
  businessExperience:
    app.businessExperience === 'experienced' ? 'अनुभव है' : app.businessExperience === 'new' ? 'नया व्यवसाय' : (app.businessExperience || ''),
  message: app.message || '',
  promoters: Array.isArray(app.promoters)
    ? app.promoters.map((p) => `${p.name || '—'} (${p.phone || '—'})`).join(' · ')
    : String(app.promoters || ''),
  registrationFeeAmount: moneyInr(app.registrationFeeAmount),
  paymentMode: app.paymentMode || '—',
  paymentProofHtml: app.paymentProofHtml ||
    '<p style="margin:0;font-size:12px;color:#64748b;">No payment proof attached</p>',
  panNumber: app.panNumber || '',
  gstNumber: app.gstNumber || '',
  enrollmentNumber: app.enrollmentNumber || '',
  bankAccount: app.bankAccount || '',
  ifsc: app.ifsc || '',
  aadhaarNo: app.aadhaarNo || '',
  vehicleType: app.vehicleType || '',
  vehicleModel: app.vehicleModel || '',
  plateNumber: app.plateNumber || '',
  licenseNo: app.licenseNo || '',
  submittedAt: app.createdAt
    ? new Date(app.createdAt).toLocaleString('en-IN')
    : new Date().toLocaleString('en-IN')
});

const pickHtml = (stored, fallback) => {
  const h = String(stored || '').trim();
  return h.length > 40 ? h : fallback;
};

const franchiseApplicationConfirmation = async (app) => {
  const settings = await getOrCreateEmailSettings();
  const vars = buildVars(app);
  const subjectTpl =
    settings.templates?.franchiseApplicant?.subject ||
    'Japto.in Franchise — आवेदन प्राप्त ({{applicationId}})';
  const htmlTpl = pickHtml(settings.templates?.franchiseApplicant?.html, DEFAULT_APPLICANT_HTML);
  return {
    subject: renderTemplate(subjectTpl, vars),
    html: renderTemplate(htmlTpl, vars),
    text: `Japto.in Franchise आवेदन प्राप्त। ID: ${vars.applicationId}. नमस्ते ${vars.ownerName}. कृपया ईमेल चेक करें। Admin approval के बाद OTP या password से login करें।`
  };
};

const franchiseApplicationAdminAlert = async (app) => {
  const settings = await getOrCreateEmailSettings();
  const vars = buildVars(app);
  const subjectTpl =
    settings.templates?.franchiseAdmin?.subject ||
    '[Japto] New Franchise Application {{applicationId}}';
  const htmlTpl = pickHtml(settings.templates?.franchiseAdmin?.html, DEFAULT_ADMIN_HTML);
  return {
    subject: renderTemplate(subjectTpl, vars),
    html: renderTemplate(htmlTpl, vars),
    text: `New franchise ${vars.applicationId} from ${vars.ownerName} (${vars.phone} / ${vars.email}). City: ${vars.city}. No online payment collected.`
  };
};

const sellerRegistrationConfirmation = async (app) => {
  const settings = await getOrCreateEmailSettings();
  const vars = buildVars(app);
  const subjectTpl =
    settings.templates?.sellerApplicant?.subject ||
    'Japto.in Seller — आवेदन प्राप्त ({{applicationId}})';
  const htmlTpl = pickHtml(settings.templates?.sellerApplicant?.html, DEFAULT_SELLER_APPLICANT_HTML);
  return {
    subject: renderTemplate(subjectTpl, vars),
    html: renderTemplate(htmlTpl, vars),
    text: `Japto.in Seller आवेदन प्राप्त। Application ID: ${vars.applicationId}. Store: ${vars.storeName}. Fee: ${vars.registrationFeeAmount}. Mode: ${vars.paymentMode}. नमस्ते ${vars.ownerName}.`
  };
};

const sellerRegistrationAdminAlert = async (app) => {
  const settings = await getOrCreateEmailSettings();
  const vars = buildVars(app);
  const subjectTpl =
    settings.templates?.sellerAdmin?.subject ||
    '[Japto] New Seller Registration — {{storeName}}';
  const htmlTpl = pickHtml(settings.templates?.sellerAdmin?.html, DEFAULT_SELLER_ADMIN_HTML);
  return {
    subject: renderTemplate(subjectTpl, vars),
    html: renderTemplate(htmlTpl, vars),
    text: `New seller ${vars.storeName} / ${vars.ownerName} (${vars.phone}). Application ID: ${vars.applicationId}. Fee ${vars.registrationFeeAmount}. Mode: ${vars.paymentMode}. Payment proof attached.`
  };
};

const riderRegistrationConfirmation = async (app) => {
  const settings = await getOrCreateEmailSettings();
  const vars = buildVars(app);
  // Prefer ASCII subject for Gmail deliverability (Hindi stays in body)
  const subjectTpl =
    settings.templates?.riderApplicant?.subject ||
    'Japto.in Delivery Partner — Application received ({{applicationId}})';
  const htmlTpl = pickHtml(settings.templates?.riderApplicant?.html, DEFAULT_RIDER_APPLICANT_HTML);
  return {
    subject: renderTemplate(subjectTpl, vars),
    html: renderTemplate(htmlTpl, vars),
    text: `Japto.in Delivery Partner application received. Application ID: ${vars.applicationId}. Hello ${vars.ownerName}. After Admin approval, login with password.`
  };
};

const riderRegistrationAdminAlert = async (app) => {
  const settings = await getOrCreateEmailSettings();
  const vars = buildVars(app);
  const subjectTpl =
    settings.templates?.riderAdmin?.subject ||
    '[Japto] New Delivery Partner — {{applicationId}}';
  const htmlTpl = pickHtml(settings.templates?.riderAdmin?.html, DEFAULT_RIDER_ADMIN_HTML);
  return {
    subject: renderTemplate(subjectTpl, vars),
    html: renderTemplate(htmlTpl, vars),
    text: `New delivery partner ${vars.ownerName} (${vars.phone} / ${vars.email}). Application ID: ${vars.applicationId}. Vehicle: ${vars.vehicleType} ${vars.plateNumber}. City: ${vars.city}.`
  };
};

const IT_LISTING_SHELL = (title, intro, rowsHtml, paymentProofHtml) => `
<div style="font-family:Segoe UI,Arial,sans-serif;max-width:640px;margin:0 auto;background:#f8fafc;padding:20px;">
  <div style="background:#fff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;">
    <div style="background:#4f46e5;color:#fff;padding:16px 20px;">
      <p style="margin:0;font-size:11px;letter-spacing:.08em;text-transform:uppercase;opacity:.9;">JAPTO.IN · IT Product Listing</p>
      <h1 style="margin:6px 0 0;font-size:20px;">${title}</h1>
    </div>
    <div style="padding:20px;">
      <p style="margin:0 0 14px;font-size:14px;color:#334155;line-height:1.5;">${intro}</p>
      <table style="width:100%;border-collapse:collapse;font-size:13px;color:#1e293b;">
        ${rowsHtml}
      </table>
      <div style="margin-top:18px;padding:14px;border-radius:12px;background:#f5f3ff;border:1px solid #ddd6fe;">
        <p style="margin:0 0 8px;font-size:11px;font-weight:700;color:#5b21b6;text-transform:uppercase;">Payment proof / Transaction</p>
        ${paymentProofHtml}
      </div>
      <p style="margin:16px 0 0;font-size:11px;color:#64748b;">GST extra wherever applicable. Unused monthly limits do not carry forward.</p>
    </div>
  </div>
</div>`;

const itListingRow = (label, value) => `
  <tr>
    <td style="padding:8px 0;border-bottom:1px solid #f1f5f9;color:#64748b;width:42%;vertical-align:top;">${label}</td>
    <td style="padding:8px 0;border-bottom:1px solid #f1f5f9;font-weight:600;vertical-align:top;">${value || '—'}</td>
  </tr>`;

const buildItListingMail = (app = {}, { forItTeam = false } = {}) => {
  const amount = moneyInr(app.amount);
  const products =
    app.products != null && app.products !== ''
      ? String(Number(app.products).toLocaleString('en-IN'))
      : app.quantity > 1
        ? `${app.quantity} (qty)`
        : '—';
  const rowsHtml = [
    itListingRow('Order ID', app.orderId || app.applicationId || ''),
    itListingRow('Store', app.storeName || ''),
    itListingRow('Owner', app.ownerName || ''),
    itListingRow('Phone', app.phone || ''),
    itListingRow('Email', app.email || ''),
    itListingRow('City / PIN', [app.city, app.pincode].filter(Boolean).join(' · ')),
    itListingRow('Package / Service', app.packageLabel || ''),
    itListingRow('Category', app.packageCategory || ''),
    itListingRow('Products / Qty', products),
    itListingRow('Quantity', app.quantity != null ? String(app.quantity) : '1'),
    itListingRow('Amount paid', `<span style="color:#6d28d9;font-size:16px;">${amount}</span>`),
    itListingRow('Payment mode', app.paymentMode || 'PHONEPE_QR'),
    itListingRow('Seller note', app.sellerNote || '—'),
    itListingRow('Submitted at', app.submittedAt || new Date().toLocaleString('en-IN'))
  ].join('');

  const proof = app.paymentProofHtml ||
    '<p style="margin:0;font-size:12px;color:#64748b;">No payment proof attached</p>';

  if (forItTeam) {
    return {
      subject: `[Japto IT] Listing payment ${amount} — ${app.storeName || 'Store'} · ${app.packageLabel || 'package'}`,
      html: IT_LISTING_SHELL(
        'New IT listing payment',
        `Seller ne IT Product Listing package select karke PhonePe payment submit kiya hai. Details + transaction proof neeche hain.`,
        rowsHtml,
        proof
      ),
      text: `IT listing payment ${amount}. Store: ${app.storeName}. Owner: ${app.ownerName} (${app.phone}). Package: ${app.packageLabel}. Products/Qty: ${products}. Order: ${app.orderId || ''}.`
    };
  }

  return {
    subject: `Japto.in — IT listing order received (${amount})`,
    html: IT_LISTING_SHELL(
      'IT listing order received',
      `Namaste ${app.ownerName || 'Seller'}, aapka IT Product Listing payment submit ho gaya hai. Japto IT team verify karegi. Order details:`,
      rowsHtml,
      proof
    ),
    text: `Japto IT listing order received. Amount ${amount}. Package: ${app.packageLabel}. Store: ${app.storeName}. Order ID: ${app.orderId || ''}.`
  };
};

const itListingPaymentSellerConfirmation = async (app) => buildItListingMail(app, { forItTeam: false });
const itListingPaymentItTeamAlert = async (app) => buildItListingMail(app, { forItTeam: true });

module.exports = {
  franchiseApplicationConfirmation,
  franchiseApplicationAdminAlert,
  sellerRegistrationConfirmation,
  sellerRegistrationAdminAlert,
  riderRegistrationConfirmation,
  riderRegistrationAdminAlert,
  itListingPaymentSellerConfirmation,
  itListingPaymentItTeamAlert,
  buildVars,
  moneyInr
};

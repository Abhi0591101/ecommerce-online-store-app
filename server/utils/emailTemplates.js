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

module.exports = {
  franchiseApplicationConfirmation,
  franchiseApplicationAdminAlert,
  sellerRegistrationConfirmation,
  sellerRegistrationAdminAlert,
  riderRegistrationConfirmation,
  riderRegistrationAdminAlert,
  buildVars,
  moneyInr
};

const {
  getOrCreateEmailSettings,
  renderTemplate
} = require('./emailSettingsStore');

const moneyInr = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

const buildVars = (app = {}) => ({
  applicationId: app.applicationId || app.storeId || '',
  ownerName: app.ownerName || app.name || '',
  phone: app.phone || '',
  email: app.email || '',
  city: app.city || '',
  pincode: app.pincode || '',
  address: app.address || '',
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
  submittedAt: app.createdAt
    ? new Date(app.createdAt).toLocaleString('en-IN')
    : new Date().toLocaleString('en-IN')
});

const franchiseApplicationConfirmation = async (app) => {
  const settings = await getOrCreateEmailSettings();
  const vars = buildVars(app);
  const subjectTpl =
    settings.templates?.franchiseApplicant?.subject ||
    'Japto.in Franchise — आवेदन प्राप्त ({{applicationId}})';
  const htmlTpl = settings.templates?.franchiseApplicant?.html || '';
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
  const htmlTpl = settings.templates?.franchiseAdmin?.html || '';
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
  const htmlTpl = settings.templates?.sellerApplicant?.html || '';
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
  const htmlTpl = settings.templates?.sellerAdmin?.html || '';
  return {
    subject: renderTemplate(subjectTpl, vars),
    html: renderTemplate(htmlTpl, vars),
    text: `New seller ${vars.storeName} / ${vars.ownerName} (${vars.phone}). Application ID: ${vars.applicationId}. Fee ${vars.registrationFeeAmount}. Mode: ${vars.paymentMode}. Payment proof attached.`
  };
};

module.exports = {
  franchiseApplicationConfirmation,
  franchiseApplicationAdminAlert,
  sellerRegistrationConfirmation,
  sellerRegistrationAdminAlert,
  buildVars,
  moneyInr
};

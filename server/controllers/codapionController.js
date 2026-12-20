const CodapionEnquiry = require('../models/CodapionEnquiry');
const { queueEmail } = require('../utils/emailQueue');
const { escapeHtml } = require('../utils/adminNotificationEmail');

const ALERT_INBOXES = ['japto.in@gmail.com', 'director@codapiontech.in'];

const REQUIREMENTS = [
  'Business Website',
  'E-Commerce Website',
  'Marketplace Website',
  'Web Application',
  'Admin Panel / Dashboard',
  'Seller Panel',
  'Delivery Partner Panel',
  'Franchise / Partner Panel',
  'Website Redesign',
  'Other'
];

const BUDGETS = [
  'Below ₹25,000',
  '₹25,000–₹50,000',
  '₹50,000–₹1,00,000',
  '₹1,00,000–₹3,00,000',
  'Above ₹3,00,000',
  'Discuss with Company'
];

const TIMELINES = ['15 Days', '30 Days', '45 Days', '60 Days', 'As per Scope'];

const ENQUIRY_STATUSES = ['New', 'In Discussion', 'Approved', 'Rejected'];

const yesNo = (value) => (String(value || '').toLowerCase() === 'yes' ? 'yes' : String(value || '').toLowerCase() === 'no' ? 'no' : '');

const nextEnquiryId = async () => {
  const year = new Date().getFullYear();
  const count = await CodapionEnquiry.countDocuments();
  return `CODAPION-${year}-${String(count + 1).padStart(4, '0')}`;
};

const row = (label, value) =>
  `<tr><td style="padding:8px 10px;border:1px solid #e2e8f0;font-weight:700;width:38%;">${escapeHtml(label)}</td><td style="padding:8px 10px;border:1px solid #e2e8f0;">${escapeHtml(value || '—')}</td></tr>`;

const buildMail = (doc, { forClient }) => {
  const requirements = [...(doc.requirements || [])];
  if (doc.otherRequirement) requirements.push(`Other: ${doc.otherRequirement}`);
  const rows = [
    ['Registration ID', doc.enquiryId],
    ['Client / Company Name', doc.companyName],
    ['Contact Person', doc.contactPerson],
    ['Mobile Number', doc.mobile],
    ['WhatsApp', doc.whatsapp],
    ['Email ID', doc.email],
    ['Company Address', doc.companyAddress],
    ['Project Requirements', requirements.join(', ')],
    ['Project Name', doc.projectName],
    ['Brief Project Description', doc.projectDescription],
    ['Required Pages / Modules', doc.pagesModules],
    ['Reference Website', doc.referenceWebsite],
    ['Mobile Responsive Design', doc.mobileResponsive === 'yes' ? 'Yes' : 'No'],
    ['Payment Gateway', doc.paymentGateway === 'yes' ? 'Yes' : 'No'],
    ['User Login / Registration', doc.userLogin === 'yes' ? 'Yes' : 'No'],
    ['Android / iOS App Also Required', doc.mobileApp === 'yes' ? 'Yes' : 'No'],
    ['Estimated Budget', doc.budget],
    ['Expected Completion', doc.timeline],
    ['Additional Requirements', doc.additionalRequirements],
    ['Enquiry Status', (doc.enquiryStatuses && doc.enquiryStatuses.length ? doc.enquiryStatuses : [doc.enquiryStatus]).join(', ')],
    ['Date', doc.enquiryDate]
  ];
  const subject = forClient
    ? `Codapion Registration — ${doc.enquiryId}`
    : `[Codapion] New registration ${doc.enquiryId}`;
  const intro = forClient
    ? `Hello ${doc.contactPerson}, your Codapion registration form was received. Registration ID: ${doc.enquiryId}.`
    : `New Codapion registration ${doc.enquiryId} from ${doc.companyName} (${doc.contactPerson}).`;
  const html = `<div style="font-family:Arial,sans-serif;color:#0f172a;line-height:1.5;">
    <p style="margin:0 0 8px;font-size:12px;letter-spacing:.08em;color:#6d28d9;font-weight:700;">CODAPION TECHNOLOGIES</p>
    <h2 style="margin:0 0 12px;font-size:18px;">Codapion Registration Form</h2>
    <p style="margin:0 0 14px;">${escapeHtml(intro)}</p>
    <table style="border-collapse:collapse;width:100%;font-size:13px;">${rows.map(([label, value]) => row(label, value)).join('')}</table>
  </div>`;
  const text = `${intro}\n\n${rows.map(([label, value]) => `${label}: ${value || '—'}`).join('\n')}`;
  return { subject, html, text };
};

/** POST /api/codapion/register — public Codapion registration form */
const submitRegistration = async (req, res, next) => {
  try {
    const b = req.body || {};
    const companyName = String(b.companyName || '').trim();
    const contactPerson = String(b.contactPerson || '').trim();
    const mobile = String(b.mobile || '').replace(/\D/g, '').slice(-10);
    const whatsapp = String(b.whatsapp || '').replace(/\D/g, '').slice(-10);
    const email = String(b.email || '').trim().toLowerCase();
    const projectName = String(b.projectName || '').trim();
    const projectDescription = String(b.projectDescription || '').trim();
    const requirements = Array.isArray(b.requirements)
      ? b.requirements.map((item) => String(item || '').trim()).filter((item) => REQUIREMENTS.includes(item))
      : [];
    const otherRequirement = String(b.otherRequirement || '').trim();
    const budget = String(b.budget || '').trim();
    const timeline = String(b.timeline || '').trim();
    const enquiryStatuses = Array.isArray(b.enquiryStatuses)
      ? [...new Set(b.enquiryStatuses.map((item) => String(item || '').trim()).filter((item) => ENQUIRY_STATUSES.includes(item)))]
      : [];
    const mobileResponsive = yesNo(b.mobileResponsive);
    const paymentGateway = yesNo(b.paymentGateway);
    const userLogin = yesNo(b.userLogin);
    const mobileApp = yesNo(b.mobileApp);

    if (!companyName || !contactPerson || !projectName || !projectDescription) {
      return res.status(400).json({ success: false, message: 'Company name, contact person, project name and description are required' });
    }
    if (!/^[6-9]\d{9}$/.test(mobile)) {
      return res.status(400).json({ success: false, message: 'Enter a valid 10-digit mobile number' });
    }
    if (whatsapp && !/^[6-9]\d{9}$/.test(whatsapp)) {
      return res.status(400).json({ success: false, message: 'Enter a valid 10-digit WhatsApp number' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ success: false, message: 'Enter a valid email ID' });
    }
    if (!requirements.length) {
      return res.status(400).json({ success: false, message: 'Select at least one project requirement' });
    }
    if (requirements.includes('Other') && !otherRequirement) {
      return res.status(400).json({ success: false, message: 'Enter the other project requirement' });
    }
    if (!mobileResponsive || !paymentGateway || !userLogin || !mobileApp) {
      return res.status(400).json({ success: false, message: 'Answer Yes or No for each project option' });
    }
    if (!BUDGETS.includes(budget) || !TIMELINES.includes(timeline)) {
      return res.status(400).json({ success: false, message: 'Select budget and expected completion' });
    }
    if (enquiryStatuses.length > 1) {
      return res.status(400).json({ success: false, message: 'Select only one enquiry status' });
    }

    let enquiryId = await nextEnquiryId();
    for (let i = 0; i < 5; i += 1) {
      const exists = await CodapionEnquiry.exists({ enquiryId });
      if (!exists) break;
      enquiryId = `CODAPION-${new Date().getFullYear()}-${String(Date.now()).slice(-4)}${i}`;
    }

    const doc = await CodapionEnquiry.create({
      enquiryId,
      companyName,
      contactPerson,
      mobile,
      whatsapp,
      email,
      companyAddress: String(b.companyAddress || '').trim(),
      requirements,
      otherRequirement,
      projectName,
      projectDescription,
      pagesModules: String(b.pagesModules || '').trim(),
      referenceWebsite: String(b.referenceWebsite || '').trim(),
      mobileResponsive,
      paymentGateway,
      userLogin,
      mobileApp,
      budget,
      timeline,
      additionalRequirements: String(b.additionalRequirements || '').trim(),
      enquiryStatus: enquiryStatuses.join(', '),
      enquiryStatuses,
      enquiryDate: new Date().toLocaleDateString('en-IN')
    });

    const clientMail = buildMail(doc, { forClient: true });
    const alertMail = buildMail(doc, { forClient: false });
    const queued = [];
    queued.push(
      await queueEmail({
        to: doc.email,
        subject: clientMail.subject,
        html: clientMail.html,
        text: clientMail.text,
        template: 'codapion_registration_confirmation',
        meta: { enquiryId: doc.enquiryId }
      })
    );
    for (const inbox of ALERT_INBOXES) {
      queued.push(
        await queueEmail({
          to: inbox,
          subject: alertMail.subject,
          html: alertMail.html,
          text: alertMail.text,
          template: 'codapion_registration_alert',
          meta: { enquiryId: doc.enquiryId }
        })
      );
    }

    res.status(201).json({
      success: true,
      message: 'Check your email',
      data: { enquiryId: doc.enquiryId, emailsQueued: queued.length }
    });

    setImmediate(() => {
      Promise.resolve()
        .then(async () => {
          const { sendQueuedEmails } = require('../utils/sendQueuedEmails');
          await sendQueuedEmails({ limit: 20 });
        })
        .catch(() => { });
    });
  } catch (err) {
    next(err);
  }
};

module.exports = { submitRegistration };

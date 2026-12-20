import { useState } from 'react';
import { submitCodapionRegistration } from '../services/api';
import { isValidIndianMobile, sanitizeIndianMobile } from '../utils/inputSanitize';
import './codapion-registration.css';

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

const YES_NO = [
  ['mobileResponsive', 'Mobile Responsive Design'],
  ['paymentGateway', 'Payment Gateway'],
  ['userLogin', 'User Login / Registration'],
  ['mobileApp', 'Android / iOS App Also Required']
];

function Field({ label, name, type = 'text', required = false, textarea = false }) {
  return (
    <label className="codapion-field">
      <span>
        {label}
        {required ? ' *' : ''}
      </span>
      {textarea ? (
        <textarea name={name} required={required} placeholder=" " rows={3} />
      ) : (
        <input name={name} type={type} required={required} placeholder=" " />
      )}
    </label>
  );
}

export default function CodapionRegistrationPage({ onBack, onOpenFranchise }) {
  const [flash, setFlash] = useState('');
  const [busy, setBusy] = useState(false);
  const [enquiryId, setEnquiryId] = useState('');
  const [requirements, setRequirements] = useState([]);
  const [enquiryStatuses, setEnquiryStatuses] = useState([]);
  const today = new Date().toLocaleDateString('en-IN');

  const toggleRequirement = (item) => {
    setRequirements((prev) => (prev.includes(item) ? prev.filter((x) => x !== item) : [...prev, item]));
  };

  const onSubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setFlash('');
    const fd = new FormData(e.target);
    const mobile = sanitizeIndianMobile(fd.get('mobile'));
    const whatsapp = sanitizeIndianMobile(fd.get('whatsapp'));
    if (!isValidIndianMobile(mobile)) {
      setFlash('Enter a valid 10-digit mobile number');
      return;
    }
    if (whatsapp && !isValidIndianMobile(whatsapp)) {
      setFlash('Enter a valid 10-digit WhatsApp number');
      return;
    }
    if (!requirements.length) {
      setFlash('Select at least one project requirement');
      return;
    }
    setBusy(true);
    try {
      const res = await submitCodapionRegistration({
        companyName: fd.get('companyName'),
        contactPerson: fd.get('contactPerson'),
        mobile,
        whatsapp,
        email: fd.get('email'),
        companyAddress: fd.get('companyAddress'),
        requirements,
        otherRequirement: fd.get('otherRequirement'),
        projectName: fd.get('projectName'),
        projectDescription: fd.get('projectDescription'),
        pagesModules: fd.get('pagesModules'),
        referenceWebsite: fd.get('referenceWebsite'),
        mobileResponsive: fd.get('mobileResponsive'),
        paymentGateway: fd.get('paymentGateway'),
        userLogin: fd.get('userLogin'),
        mobileApp: fd.get('mobileApp'),
        budget: fd.get('budget'),
        timeline: fd.get('timeline'),
        additionalRequirements: fd.get('additionalRequirements'),
        enquiryStatuses
      });
      setEnquiryId(res?.data?.enquiryId || res?.enquiryId || '');
    } catch (err) {
      setFlash(err.response?.data?.message || err.message || 'Submit failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="codapion-page">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white px-4 py-3 flex flex-wrap gap-2 justify-between items-center">
        <div>
          <p className="text-[11px] font-semibold tracking-wide text-violet-700">CODAPION TECHNOLOGIES</p>
          <h1 className="text-lg font-semibold text-slate-900">Codapion Registration Form</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={onBack} className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 bg-white">
            Storefront
          </button>
          <button type="button" onClick={onOpenFranchise} className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 text-white">
            Franchise enquiry
          </button>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 py-8">
        {enquiryId ? (
          <div className="space-y-3">
            <p className="text-sm text-slate-700">Registration ID</p>
            <p className="text-2xl font-semibold tracking-wide text-slate-900">{enquiryId}</p>
            <p className="text-sm text-slate-700">Check your email</p>
            <button type="button" onClick={onBack} className="mt-2 rounded-md bg-violet-700 px-4 py-2 text-sm font-semibold text-white">
              Back to storefront
            </button>
          </div>
        ) : (
          <form className="space-y-6" onSubmit={onSubmit}>
            <p className="text-sm text-slate-600">Website & Web Application Development</p>
            {flash ? <p className="text-sm text-rose-700">{flash}</p> : null}

            <section className="space-y-3">
              <h2 className="text-sm font-semibold text-violet-800">1. Client information</h2>
              <div className="grid sm:grid-cols-2 gap-x-4">
                <Field label="Client / Company Name" name="companyName" required />
                <Field label="Contact Person" name="contactPerson" required />
                <Field label="Mobile Number" name="mobile" required />
                <Field label="WhatsApp" name="whatsapp" />
                <Field label="Email ID" name="email" type="email" required />
                <Field label="Company Address" name="companyAddress" />
              </div>
            </section>

            <section className="space-y-3">
              <h2 className="text-sm font-semibold text-violet-800">2. Project requirements</h2>
              <div className="grid sm:grid-cols-2 gap-2">
                {REQUIREMENTS.map((item) => (
                  <label key={item} className="codapion-choice">
                    <input type="checkbox" checked={requirements.includes(item)} onChange={() => toggleRequirement(item)} />
                    {item}
                  </label>
                ))}
              </div>
              {requirements.includes('Other') ? <Field label="Other requirement" name="otherRequirement" required /> : null}
            </section>

            <section className="space-y-3">
              <h2 className="text-sm font-semibold text-violet-800">3. Project details</h2>
              <Field label="Project Name" name="projectName" required />
              <Field label="Brief Project Description" name="projectDescription" required textarea />
              <Field label="Required Pages / Modules" name="pagesModules" textarea />
              <Field label="Reference Website (if any)" name="referenceWebsite" />
              {YES_NO.map(([name, label]) => (
                <div key={name} className="flex flex-wrap items-center gap-4 text-sm text-slate-700">
                  <span className="min-w-[220px]">{label} *</span>
                  <label className="codapion-choice">
                    <input type="radio" name={name} value="yes" required /> Yes
                  </label>
                  <label className="codapion-choice">
                    <input type="radio" name={name} value="no" required /> No
                  </label>
                </div>
              ))}
            </section>

            <section className="space-y-3">
              <h2 className="text-sm font-semibold text-violet-800">4. Budget & timeline</h2>
              <p className="text-sm text-slate-700">Estimated Budget *</p>
              <div className="grid sm:grid-cols-2 gap-2">
                {BUDGETS.map((item) => (
                  <label key={item} className="codapion-choice">
                    <input type="radio" name="budget" value={item} required />
                    {item}
                  </label>
                ))}
              </div>
              <p className="text-sm text-slate-700">Expected Completion *</p>
              <div className="grid sm:grid-cols-2 gap-2">
                {TIMELINES.map((item) => (
                  <label key={item} className="codapion-choice">
                    <input type="radio" name="timeline" value={item} required />
                    {item}
                  </label>
                ))}
              </div>
            </section>

            <section className="space-y-3">
              <h2 className="text-sm font-semibold text-violet-800">5. Additional requirements</h2>
              <Field label="Additional requirements" name="additionalRequirements" textarea />
              <p className="text-sm text-slate-700">Enquiry Status</p>
              <div className="flex flex-wrap gap-4">
                {ENQUIRY_STATUSES.map((item) => (
                  <label key={item} className="codapion-choice">
                    <input
                      type="checkbox"
                      checked={enquiryStatuses.includes(item)}
                      onChange={() =>
                        setEnquiryStatuses((prev) =>
                          prev.includes(item) ? prev.filter((x) => x !== item) : [...prev, item]
                        )
                      }
                    />
                    {item}
                  </label>
                ))}
              </div>
              <p className="text-sm text-slate-600">Date: {today}</p>
            </section>

            <button
              type="submit"
              disabled={busy}
              className="rounded-md bg-violet-700 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
            >
              {busy ? 'Submitting…' : 'Submit form'}
            </button>
          </form>
        )}
      </main>
    </div>
  );
}

import { useRef, useState } from 'react';
import { Field, PasswordField, PublicFormPage } from '../components/PublicForm';
import MobileInput from '../components/MobileInput';
import { submitFranchiseApplication } from '../services/api';
import {
  bindDigitsInput,
  isValidIndianMobile,
  isValidIndianPincode,
  sanitizeIndianMobile,
  sanitizeIndianPincode
} from '../utils/inputSanitize';

const emptyApplicant = { ownerName: '', phone: '', email: '' };

const onPincodeInput = bindDigitsInput(6, sanitizeIndianPincode);

export default function FranchisePage({ onBack, onOpenLogin }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState('form'); // form | done
  const [applicationId, setApplicationId] = useState('');
  const [password, setPassword] = useState('');
  const [formKey, setFormKey] = useState(0);
  const [applicant, setApplicant] = useState(emptyApplicant);
  const submittingRef = useRef(false);
  const resetAll = () => {
    setPassword('');
    setApplicant(emptyApplicant);
    setFormKey((k) => k + 1);
    setStep('form');
    submittingRef.current = false;
  };

  const onFormSubmit = async (e) => {
    e.preventDefault();
    if (submittingRef.current) return;
    setError('');
    const fd = new FormData(e.target);
    const pw = String(fd.get('password') || password || '');
    if (pw.length < 6) {
      setError('Password required (min 6 characters)');
      return;
    }

    const phone = sanitizeIndianMobile(fd.get('phone') || applicant.phone);
    const pincode = sanitizeIndianPincode(fd.get('pincode'));
    const promoter1Phone = sanitizeIndianMobile(fd.get('promoter1Phone'));
    const promoter2Phone = sanitizeIndianMobile(fd.get('promoter2Phone'));

    if (!isValidIndianMobile(phone)) {
      setError('Enter a valid 10-digit mobile number');
      return;
    }
    if (!isValidIndianPincode(pincode)) {
      setError('Enter a valid 6-digit PIN code');
      return;
    }
    if (promoter1Phone && !isValidIndianMobile(promoter1Phone)) {
      setError('Promoter 1 mobile must be a valid 10-digit number');
      return;
    }
    if (promoter2Phone && !isValidIndianMobile(promoter2Phone)) {
      setError('Promoter 2 mobile must be a valid 10-digit number');
      return;
    }

    const payload = {
      ownerName: fd.get('ownerName'),
      phone,
      email: fd.get('email'),
      password: pw,
      city: fd.get('city'),
      pincode,
      state: fd.get('state'),
      houseNo: fd.get('houseNo'),
      streetArea: fd.get('streetArea'),
      businessExperience: fd.get('businessExperience'),
      message: fd.get('message'),
      promoter1Name: fd.get('promoter1Name'),
      promoter1Phone,
      promoter2Name: fd.get('promoter2Name'),
      promoter2Phone,
      name: fd.get('ownerName')
    };

    setApplicant({
      ownerName: String(payload.ownerName || ''),
      phone: String(payload.phone || ''),
      email: String(payload.email || '')
    });

    submittingRef.current = true;
    setBusy(true);
    try {
      const res = await submitFranchiseApplication(payload);
      const id =
        res?.data?.applicationId ||
        res?.applicationId ||
        res?.data?.data?.applicationId ||
        '';
      setApplicationId(id);
      setStep('done');
    } catch (err) {
      setError(err.message || 'Submit failed');
      submittingRef.current = false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <PublicFormPage
      title="Franchise Enquiry"
      onBack={onBack}
      backLabel="Storefront"
      action={{ label: 'Franchise login', onClick: onOpenLogin }}
    >
      {busy ? (
        <div className="fixed inset-0 z-50 bg-slate-950/45 backdrop-blur-[2px] flex items-center justify-center px-4">
          <div className="rounded-2xl bg-white shadow-xl border border-slate-200 px-6 py-5 max-w-sm w-full text-center">
            <div className="mx-auto mb-3 h-10 w-10 rounded-full border-4 border-emerald-200 border-t-emerald-600 animate-spin" />
            <p className="text-sm font-semibold text-slate-900">Submitting application…</p>
            <p className="text-xs font-semibold text-slate-500 mt-1">
              Confirmation email queue हो रहा है — कृपया प्रतीक्षा करें
            </p>
          </div>
        </div>
      ) : null}
      {step === 'form' && error && (
        <p role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
          {error}
        </p>
      )}

      {step === 'form' ? (
        <form key={formKey} onSubmit={onFormSubmit} autoComplete="off">
        <section>
          <h2>1. Applicant details</h2>
          <div className="grid sm:grid-cols-2 gap-x-4">
            <Field label="Applicant name *">
              <input
                name="ownerName"
                placeholder=" "
                required
                value={applicant.ownerName}
                onChange={(e) => setApplicant((p) => ({ ...p, ownerName: e.target.value }))}
              />
            </Field>
            <Field label="Mobile *">
              <MobileInput
                name="phone"
                required
                value={applicant.phone}
                onChange={(v) => setApplicant((p) => ({ ...p, phone: v }))}
              />
            </Field>
            <Field label="Email *" hint="Confirmation यहीं जाएगा।">
              <input
                name="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                placeholder=" "
                required
                value={applicant.email}
                onChange={(e) => setApplicant((p) => ({ ...p, email: e.target.value.trim() }))}
              />
            </Field>
            <PasswordField name="password" label="Create password" value={password}
              onChange={(e) => setPassword(e.target.value)} hint="Approval के बाद password से login करें।" />
          </div>
        </section>
        <section>
          <h2>2. Business and address</h2>
          <div className="grid sm:grid-cols-2 gap-x-4">
            <Field label="City *">
              <input name="city" placeholder=" " required />
            </Field>
            <Field label="PIN code *">
              <input
                name="pincode"
                type="text"
                inputMode="numeric"
                autoComplete="postal-code"
                pattern="[1-9][0-9]{5}"
                title="6-digit Indian PIN code"
                maxLength={6}
                placeholder=" "
                required
                onInput={onPincodeInput}
              />
            </Field>
            <Field label="Business experience *">
              <select name="businessExperience" defaultValue="new" required>
                <option value="experienced">अनुभव है</option>
                <option value="new">नया व्यवसाय</option>
              </select>
            </Field>
            <Field label="House / building">
              <input name="houseNo" placeholder=" " />
            </Field>
            <Field label="Street / area">
              <input name="streetArea" placeholder=" " />
            </Field>
            <Field label="State">
              <input name="state" placeholder=" " defaultValue="UP" />
            </Field>
            <Field label="Message" className="sm:col-span-2">
              <textarea name="message" placeholder=" " rows={2} />
            </Field>
          </div>
        </section>
        <section>
          <h2>3. Promoters</h2>
          <div className="grid sm:grid-cols-2 gap-x-4">
            <Field label="Promoter 1 name">
              <input name="promoter1Name" placeholder=" " autoComplete="off" />
            </Field>
            <Field label="Promoter 1 mobile">
              <MobileInput name="promoter1Phone" />
            </Field>
            <Field label="Promoter 2 name">
              <input name="promoter2Name" placeholder=" " autoComplete="off" />
            </Field>
            <Field label="Promoter 2 mobile">
              <MobileInput name="promoter2Phone" />
            </Field>
          </div>
        </section>
          <button
            type="submit"
            disabled={busy}
            className="public-submit"
          >
            Submit application
          </button>
        </form>
      ) : null}

      {step === 'done' ? (
        <div className="space-y-4">
          <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-bold text-emerald-900">
            <p>Application submit हो गई।</p>
            {applicationId ? (
              <p className="mt-2 font-mono text-lg font-semibold tracking-wide">
                Application ID: {applicationId}
              </p>
            ) : (
              <p className="mt-2 text-xs font-semibold text-amber-800">
                Application ID response में नहीं मिला — Admin panel / email में चेक करें।
              </p>
            )}
            <p className="mt-2 text-xs font-semibold text-emerald-800/90">
              कृपया अपना ईमेल चेक करें। Admin approval के बाद आप password से login कर सकते हैं।
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setApplicationId('');
              setError('');
              resetAll();
            }}
            className="public-submit"
          >
            Register another franchise
          </button>
        </div>
      ) : null}
    </PublicFormPage>
  );
}

import { useEffect, useRef, useState } from 'react';
import { JAPTO_LOGO_SRC } from '../brandAssets';
import PasswordStrengthMeter from '../components/PasswordStrengthMeter';
import { getPublicSettings, registerSeller, sendSellerOtp, uploadPublicFile } from '../services/api';
import { OTP_AUTH_ENABLED } from '../config/authFlags';
import {
  bindDigitsInput,
  isValidIndianMobile,
  isValidIndianPincode,
  sanitizeBankAccount,
  sanitizeGstin,
  sanitizeIfsc,
  sanitizeIndianMobile,
  sanitizeIndianPincode,
  sanitizeOtp,
  sanitizePan
} from '../utils/inputSanitize';
import { prepareUploadFile } from '../utils/imageCompress';
import UploadLimitHint from '../components/UploadLimitHint';

const onMobileInput = bindDigitsInput(10, sanitizeIndianMobile);
const onPincodeInput = bindDigitsInput(6, sanitizeIndianPincode);
const onPanInput = (e) => {
  e.target.value = sanitizePan(e.target.value);
};
const onGstinInput = (e) => {
  e.target.value = sanitizeGstin(e.target.value);
};
const onIfscInput = (e) => {
  e.target.value = sanitizeIfsc(e.target.value);
};
const onBankAccountInput = (e) => {
  e.target.value = sanitizeBankAccount(e.target.value);
};

const Field = ({ label, required, children }) => (
  <div>
    <label className="font-bold text-slate-700 block mb-1">
      {label}
      {required ? ' *' : ''}
    </label>
    {children}
  </div>
);

const emptyDocs = {
  panDocUrl: '',
  gstDocUrl: '',
  enrollmentDocUrl: '',
  bankProofUrl: '',
  fssaiDocUrl: '',
  photoUrl: ''
};

const moneyInr = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

const mediaSrc = (url) => {
  const raw = String(url || '').trim();
  if (!raw || raw.startsWith('data:') || /^https?:\/\//i.test(raw)) return raw;
  const apiBase = import.meta.env.VITE_API_URL || 'http://127.0.0.1:5000/api';
  const origin = String(apiBase).replace(/\/api\/?$/, '');
  return `${origin}${raw.startsWith('/') ? raw : `/${raw}`}`;
};

/**
 * Seller registration: Step 1 form → Step 2 PhonePe QR → Submit.
 */
export default function SellerRegisterPage({ onSuccess, onBackToLogin }) {
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpHint, setOtpHint] = useState('');
  const [taxMode, setTaxMode] = useState('gst');
  const [dealsInFood, setDealsInFood] = useState(false);
  const [registrationFee, setRegistrationFee] = useState(500);
  const [paymentProofUrl, setPaymentProofUrl] = useState('');
  const [paymentProofName, setPaymentProofName] = useState('');
  const [ownerNameDraft, setOwnerNameDraft] = useState('');
  const [docs, setDocs] = useState(emptyDocs);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [step, setStep] = useState('form'); // form | payment | done
  const [draft, setDraft] = useState(null);
  const [formKey, setFormKey] = useState(0);
  const [doneMessage, setDoneMessage] = useState('');
  const [formId, setFormId] = useState('');
  const submittingRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    getPublicSettings()
      .then((res) => {
        const fee = Number(res?.data?.sellerRegistrationFee);
        if (!cancelled && Number.isFinite(fee) && fee >= 0) setRegistrationFee(fee);
      })
      .catch(() => { });
    return () => {
      cancelled = true;
    };
  }, []);

  const onFile = async (key, file) => {
    if (!file) return;
    setError('');
    try {
      const ready = await prepareUploadFile(file);
      const res = await uploadPublicFile(ready, { folder: 'seller-kyc' });
      setDocs((d) => ({ ...d, [key]: res.url }));
    } catch (err) {
      setError(err.message || 'Document upload failed — max 500 KB');
    }
  };

  const sendOtp = async () => {
    setError('');
    if (!OTP_AUTH_ENABLED) {
      setError('OTP temporarily disabled — continue with password registration');
      return;
    }
    const mobile = sanitizeIndianMobile(phone);
    if (!isValidIndianMobile(mobile)) {
      setError('Enter a valid 10-digit mobile number');
      return;
    }
    try {
      const res = await sendSellerOtp({ phone: mobile });
      setOtpSent(true);
      const code = res.demoOtp || res.otp;
      if (code) {
        setOtp(String(code));
        setOtpHint(res.message || `OTP sent. Use ${code}`);
      } else {
        setOtp('');
        setOtpHint(res.message || 'OTP sent to your mobile number');
      }
    } catch (err) {
      setError(err.message || 'OTP failed');
    }
  };

  const resetForAnother = () => {
    setPhone('');
    setOtp('');
    setOtpSent(false);
    setOtpHint('');
    setTaxMode('gst');
    setDealsInFood(false);
    setPaymentProofUrl('');
    setPaymentProofName('');
    setOwnerNameDraft('');
    setDocs(emptyDocs);
    setPassword('');
    setShowPassword(false);
    setDraft(null);
    setDoneMessage('');
    setFormId('');
    setError('');
    setFormKey((k) => k + 1);
    setStep('form');
    submittingRef.current = false;
  };

  const finalizeRegistration = async (payload, paymentMeta) => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setError('');
    try {
      const res = await registerSeller({
        ...payload,
        registrationFeePaid: true,
        registrationFeeTxnId: '',
        registrationFeeProofUrl: paymentMeta?.paymentProofUrl || '',
        registrationFeeRazorpayOrderId: '',
        razorpayPaymentId: '',
        paymentMode: paymentMeta?.paymentMode || 'PHONEPE_QR'
      });
      const id =
        res?.applicationId ||
        res?.data?.applicationId ||
        res?.formId ||
        res?.data?.formId ||
        res?.data?.store?._id ||
        res?.store?._id ||
        '';
      setFormId(id ? String(id) : '');
      setDoneMessage('Registration submit हो गई।');
      setStep('done');
    } catch (err) {
      setError(err.message || 'Registration failed');
      submittingRef.current = false;
    } finally {
      setSubmitting(false);
    }
  };

  const buildPayloadFromForm = (fd) => ({
    name: fd.get('ownerName'),
    ownerName: fd.get('ownerName'),
    phone: sanitizeIndianMobile(phone),
    password: fd.get('password') || password,
    email: fd.get('email') || undefined,
    otp: OTP_AUTH_ENABLED ? sanitizeOtp(otp) : '000000',
    storeName: fd.get('storeName'),
    address: fd.get('address'),
    pincode: sanitizeIndianPincode(fd.get('pincode')),
    city: String(fd.get('city') || '').trim(),
    lat: fd.get('lat') !== null && String(fd.get('lat') || '').trim() !== ''
      ? Number(fd.get('lat'))
      : undefined,
    lng: fd.get('lng') !== null && String(fd.get('lng') || '').trim() !== ''
      ? Number(fd.get('lng'))
      : undefined,
    photoUrl: docs.photoUrl || '',
    panNumber: sanitizePan(fd.get('panNumber')),
    panDocUrl: docs.panDocUrl,
    gstNumber: taxMode === 'gst' ? sanitizeGstin(fd.get('gstNumber')) : '',
    gstDocUrl: taxMode === 'gst' ? docs.gstDocUrl : '',
    enrollmentNumber: taxMode === 'enrollment' ? String(fd.get('enrollmentNumber') || '').trim() : '',
    enrollmentDocUrl: taxMode === 'enrollment' ? docs.enrollmentDocUrl : '',
    bankAccount: sanitizeBankAccount(fd.get('bankAccount')),
    ifsc: sanitizeIfsc(fd.get('ifsc')),
    bankProofUrl: docs.bankProofUrl,
    dealsInFood,
    fssai: dealsInFood ? fd.get('fssai') : '',
    fssaiDocUrl: dealsInFood ? docs.fssaiDocUrl : '',
    promoter1Name: fd.get('promoter1Name') || '',
    promoter1Phone: sanitizeIndianMobile(fd.get('promoter1Phone')),
    promoter2Name: fd.get('promoter2Name') || '',
    promoter2Phone: sanitizeIndianMobile(fd.get('promoter2Phone')),
    category: 'grocery'
  });

  const onFormContinue = async (e) => {
    e.preventDefault();
    setError('');
    const fd = new FormData(e.target);
    const mobile = sanitizeIndianMobile(phone);
    const pin = sanitizeIndianPincode(fd.get('pincode'));
    const p1 = sanitizeIndianMobile(fd.get('promoter1Phone'));
    const p2 = sanitizeIndianMobile(fd.get('promoter2Phone'));

    if (!isValidIndianMobile(mobile)) {
      setError('Enter a valid 10-digit mobile number');
      return;
    }
    if (OTP_AUTH_ENABLED && (!otpSent || !sanitizeOtp(otp))) {
      setError('Verify mobile with OTP first');
      return;
    }
    if (!isValidIndianPincode(pin)) {
      setError('Enter a valid 6-digit PIN code');
      return;
    }
    if (p1 && !isValidIndianMobile(p1)) {
      setError('Promoter 1 mobile must be a valid 10-digit number');
      return;
    }
    if (p2 && !isValidIndianMobile(p2)) {
      setError('Promoter 2 mobile must be a valid 10-digit number');
      return;
    }
    if (!String(fd.get('city') || '').trim()) {
      setError('City enter करें');
      return;
    }
    if (!docs.photoUrl) {
      setError('Store photo upload करें');
      return;
    }
    if (!docs.panDocUrl) {
      setError('Upload PAN document');
      return;
    }
    if (taxMode === 'gst' && (!fd.get('gstNumber') || !docs.gstDocUrl)) {
      setError('GST number and document required (or switch to Enrollment)');
      return;
    }
    if (taxMode === 'enrollment' && (!fd.get('enrollmentNumber') || !docs.enrollmentDocUrl)) {
      setError('Enrollment number and document required');
      return;
    }
    if (!docs.bankProofUrl) {
      setError('Upload bank proof');
      return;
    }
    if (dealsInFood && (!fd.get('fssai') || !docs.fssaiDocUrl)) {
      setError('FSSAI number and document required for food sellers');
      return;
    }
    const pw = String(fd.get('password') || password || '');
    if (pw.length < 6) {
      setError('Password required (min 6 characters)');
      return;
    }

    const payload = buildPayloadFromForm(fd);
    setDraft(payload);
    setOwnerNameDraft(String(payload.ownerName || ''));

    if (registrationFee <= 0) {
      await finalizeRegistration(payload, null);
      return;
    }

    setStep('payment');
    setError('');
  };

  const onPhonePeSubmit = async () => {
    if (!draft) {
      setError('Form data missing — कृपया Step 1 फिर से भरें');
      setStep('form');
      return;
    }
    if (!paymentProofUrl) {
      setError('Payment screenshot / proof upload करें');
      return;
    }
    const meta = {
      paymentProofUrl,
      paymentMode: 'PHONEPE_QR',
      amount: registrationFee
    };
    await finalizeRegistration(draft, meta);
  };

  const onPaymentProof = async (file) => {
    if (!file) {
      setPaymentProofUrl('');
      setPaymentProofName('');
      return;
    }
    try {
      const ready = await prepareUploadFile(file);
      const res = await uploadPublicFile(ready, { folder: 'seller-payment' });
      setPaymentProofUrl(res.url);
      setPaymentProofName(ready.name || file.name || 'payment-proof');
      setError('');
    } catch (err) {
      setError(err.message || 'Payment proof upload failed — max 500 KB');
    }
  };

  const inputClass = 'w-full border rounded-xl px-3 py-2';

  return (
    <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-white rounded-3xl border border-slate-200 shadow-sm p-6 sm:p-8">
        <div className="flex items-center justify-between mb-4 gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={JAPTO_LOGO_SRC}
              alt="Japto.in"
              className="h-20 w-20 md:h-24 md:w-24 rounded-2xl object-contain bg-white border border-slate-200 shrink-0"
            />
            <div className="min-w-0">
              <p className="text-[10px] font-black uppercase tracking-wide text-orange-600">Japto.in™</p>
              <h1 className="font-black text-xl text-slate-900">Seller Registration</h1>
            </div>
          </div>
          <button type="button" onClick={onBackToLogin} className="text-xs font-bold text-indigo-600">
            Back to login
          </button>
        </div>

        <div className="flex gap-1 text-[10px] font-black uppercase tracking-wide mb-4">
          <span
            className={`px-2 py-1 rounded-lg border ${step === 'form' ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-slate-100 text-slate-600 border-slate-200'
              }`}
          >
            1. Form
          </span>
          <span
            className={`px-2 py-1 rounded-lg border ${step === 'payment' ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-slate-100 text-slate-600 border-slate-200'
              }`}
          >
            2. Payment
          </span>
          <span
            className={`px-2 py-1 rounded-lg border ${step === 'done' ? 'bg-slate-900 text-white border-slate-900' : 'bg-slate-100 text-slate-600 border-slate-200'
              }`}
          >
            Done
          </span>
        </div>

        {error && (
          <div className="mb-3 px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
            {error}
          </div>
        )}

        {step === 'form' ? (
          <form key={formKey} onSubmit={onFormContinue} className="space-y-4 text-xs" autoComplete="off">
            <section className="space-y-2 border-b border-slate-100 pb-4">
              <h2 className="font-black text-sm text-slate-800">
                {OTP_AUTH_ENABLED ? '1. Mobile OTP verification' : '1. Mobile number'}
              </h2>
              <Field label="Mobile number" required>
                <div className="flex gap-2">
                  <input
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel"
                    pattern="[6-9][0-9]{9}"
                    title="10-digit Indian mobile (starts with 6–9)"
                    maxLength={10}
                    value={phone}
                    onChange={(e) => setPhone(sanitizeIndianMobile(e.target.value))}
                    className={`flex-grow ${inputClass}`}
                    required
                  />
                  {OTP_AUTH_ENABLED ? (
                    <button
                      type="button"
                      onClick={sendOtp}
                      className="px-3 py-2 bg-slate-900 text-white rounded-xl font-bold whitespace-nowrap"
                    >
                      Send OTP
                    </button>
                  ) : null}
                </div>
              </Field>
              {OTP_AUTH_ENABLED && otpSent && (
                <Field label="OTP code" required>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]{4,6}"
                    maxLength={6}
                    value={otp}
                    onChange={(e) => setOtp(sanitizeOtp(e.target.value))}
                    className={inputClass}
                    required
                  />
                  <p className="text-[10px] text-emerald-700 font-bold mt-1">{otpHint}</p>
                </Field>
              )}
            </section>

            <section className="space-y-2 border-b border-slate-100 pb-4">
              <h2 className="font-black text-sm text-slate-800">2. Account & store</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <Field label="Owner name" required>
                  <input
                    name="ownerName"
                    required
                    className={inputClass}
                    value={ownerNameDraft}
                    onChange={(e) => setOwnerNameDraft(e.target.value)}
                  />
                </Field>
                <Field label="Password" required>
                  <div className="relative">
                    <input
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      className={`${inputClass} pr-14`}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete="new-password"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[11px] font-bold text-emerald-700 px-2"
                    >
                      {showPassword ? 'Hide' : 'Show'}
                    </button>
                  </div>
                  <PasswordStrengthMeter password={password} />
                </Field>
                <Field label="Email">
                  <input
                    name="email"
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    className={inputClass}
                    defaultValue={draft?.email || ''}
                  />
                </Field>
                <Field label="Store name" required>
                  <input
                    name="storeName"
                    required
                    className={inputClass}
                    defaultValue={draft?.storeName || ''}
                  />
                </Field>
              </div>
              <Field label="Store address" required>
                <input
                  name="address"
                  required
                  className={inputClass}
                  defaultValue={draft?.address || ''}
                />
              </Field>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <Field label="PIN code" required>
                  <input
                    name="pincode"
                    type="text"
                    inputMode="numeric"
                    autoComplete="postal-code"
                    pattern="[1-9][0-9]{5}"
                    title="6-digit Indian PIN code"
                    maxLength={6}
                    required
                    className={inputClass}
                    defaultValue={draft?.pincode || ''}
                    onInput={onPincodeInput}
                  />
                </Field>
                <Field label="City" required>
                  <input
                    name="city"
                    required
                    className={inputClass}
                    autoComplete="address-level2"
                    defaultValue={draft?.city || ''}
                  />
                </Field>
                <Field label="Store photo" required>
                  <input
                    type="file"
                    accept="image/*"
                    required={!docs.photoUrl}
                    onChange={(e) => onFile('photoUrl', e.target.files?.[0])}
                    className="text-[10px] file:rounded-lg file:border-0 file:bg-indigo-50 file:px-2 file:py-1 file:font-bold file:text-indigo-700"
                  />
                  <UploadLimitHint />
                  {docs.photoUrl ? (
                    <p className="text-[10px] text-emerald-600 font-bold mt-1">Store photo attached</p>
                  ) : null}
                </Field>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                <Field label="Promoter 1 name">
                  <input
                    name="promoter1Name"
                    className={inputClass}
                    autoComplete="off"
                    defaultValue={draft?.promoter1Name || ''}
                  />
                </Field>
                <Field label="Promoter 1 mobile">
                  <input
                    name="promoter1Phone"
                    type="tel"
                    inputMode="numeric"
                    pattern="[6-9][0-9]{9}"
                    title="10-digit Indian mobile (starts with 6–9)"
                    maxLength={10}
                    className={inputClass}
                    defaultValue={draft?.promoter1Phone || ''}
                    onInput={onMobileInput}
                  />
                </Field>
                <Field label="Promoter 2 name">
                  <input
                    name="promoter2Name"
                    className={inputClass}
                    autoComplete="off"
                    defaultValue={draft?.promoter2Name || ''}
                  />
                </Field>
                <Field label="Promoter 2 mobile">
                  <input
                    name="promoter2Phone"
                    type="tel"
                    inputMode="numeric"
                    pattern="[6-9][0-9]{9}"
                    title="10-digit Indian mobile (starts with 6–9)"
                    maxLength={10}
                    className={inputClass}
                    defaultValue={draft?.promoter2Phone || ''}
                    onInput={onMobileInput}
                  />
                </Field>
              </div>
            </section>

            <section className="space-y-2 border-b border-slate-100 pb-4">
              <h2 className="font-black text-sm text-slate-800">3. PAN (required)</h2>
              <Field label="PAN number" required>
                <input
                  name="panNumber"
                  required
                  className={inputClass}
                  maxLength={10}
                  pattern="[A-Z]{5}[0-9]{4}[A-Z]"
                  title="PAN format e.g. ABCDE1234F"
                  autoComplete="off"
                  style={{ textTransform: 'uppercase' }}
                  defaultValue={draft?.panNumber || ''}
                  onInput={onPanInput}
                />
              </Field>
              <Field label="PAN document upload" required>
                <input
                  type="file"
                  accept="image/*,.pdf"
                  required={!docs.panDocUrl}
                  onChange={(e) => onFile('panDocUrl', e.target.files?.[0])}
                  className="text-[10px] file:rounded-lg file:border-0 file:bg-indigo-50 file:px-2 file:py-1 file:font-bold file:text-indigo-700"
                />
                <UploadLimitHint />
                {docs.panDocUrl && (
                  <p className="text-[10px] text-emerald-600 font-bold mt-1">PAN document attached</p>
                )}
              </Field>
            </section>

            <section className="space-y-2 border-b border-slate-100 pb-4">
              <h2 className="font-black text-sm text-slate-800">4. GST or Enrollment (one required)</h2>
              <div className="flex gap-2 p-1 bg-slate-100 rounded-2xl w-fit">
                {[
                  ['gst', 'GST Number'],
                  ['enrollment', 'Enrollment Number']
                ].map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setTaxMode(id)}
                    className={`px-3 py-1.5 rounded-xl font-bold ${taxMode === id ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600'
                      }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {taxMode === 'gst' ? (
                <>
                  <Field label="GSTIN" required>
                    <input
                      name="gstNumber"
                      className={inputClass}
                      maxLength={15}
                      pattern="[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]"
                      title="15-character GSTIN"
                      autoComplete="off"
                      style={{ textTransform: 'uppercase' }}
                      defaultValue={draft?.gstNumber || ''}
                      onInput={onGstinInput}
                    />
                  </Field>
                  <Field label="GST document upload" required>
                    <input
                      type="file"
                      accept="image/*,.pdf"
                      onChange={(e) => onFile('gstDocUrl', e.target.files?.[0])}
                      className="text-[10px] file:rounded-lg file:border-0 file:bg-indigo-50 file:px-2 file:py-1 file:font-bold file:text-indigo-700"
                    />
                    <UploadLimitHint />
                    {docs.gstDocUrl ? (
                      <p className="text-[10px] text-emerald-600 font-bold mt-1">GST document attached</p>
                    ) : null}
                  </Field>
                </>
              ) : (
                <>
                  <Field label="Enrollment number" required>
                    <input
                      name="enrollmentNumber"
                      className={inputClass}
                      defaultValue={draft?.enrollmentNumber || ''}
                    />
                  </Field>
                  <Field label="Enrollment document upload" required>
                    <input
                      type="file"
                      accept="image/*,.pdf"
                      onChange={(e) => onFile('enrollmentDocUrl', e.target.files?.[0])}
                      className="text-[10px] file:rounded-lg file:border-0 file:bg-indigo-50 file:px-2 file:py-1 file:font-bold file:text-indigo-700"
                    />
                    <UploadLimitHint />
                    {docs.enrollmentDocUrl ? (
                      <p className="text-[10px] text-emerald-600 font-bold mt-1">Enrollment document attached</p>
                    ) : null}
                  </Field>
                </>
              )}
            </section>

            <section className="space-y-2 border-b border-slate-100 pb-4">
              <h2 className="font-black text-sm text-slate-800">5. Bank details</h2>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Account number" required>
                  <input
                    name="bankAccount"
                    required
                    className={inputClass}
                    inputMode="numeric"
                    pattern="[0-9]{9,18}"
                    title="Bank account number (9–18 digits)"
                    maxLength={18}
                    autoComplete="off"
                    defaultValue={draft?.bankAccount || ''}
                    onInput={onBankAccountInput}
                  />
                </Field>
                <Field label="IFSC" required>
                  <input
                    name="ifsc"
                    required
                    className={inputClass}
                    maxLength={11}
                    pattern="[A-Z]{4}0[A-Z0-9]{6}"
                    title="IFSC e.g. SBIN0001234"
                    autoComplete="off"
                    style={{ textTransform: 'uppercase' }}
                    defaultValue={draft?.ifsc || ''}
                    onInput={onIfscInput}
                  />
                </Field>
              </div>
              <Field label="Bank proof upload" required>
                <input
                  type="file"
                  accept="image/*,.pdf"
                  required={!docs.bankProofUrl}
                  onChange={(e) => onFile('bankProofUrl', e.target.files?.[0])}
                  className="text-[10px] file:rounded-lg file:border-0 file:bg-indigo-50 file:px-2 file:py-1 file:font-bold file:text-indigo-700"
                />
                <UploadLimitHint />
                {docs.bankProofUrl ? (
                  <p className="text-[10px] text-emerald-600 font-bold mt-1">Bank proof attached</p>
                ) : null}
              </Field>
              <p className="text-[10px] text-slate-400">Exact bank-proof formats pending Company policy.</p>
            </section>

            <section className="space-y-2 border-b border-slate-100 pb-4">
              <label className="flex items-center gap-2 font-bold text-slate-700">
                <input
                  type="checkbox"
                  checked={dealsInFood}
                  onChange={(e) => setDealsInFood(e.target.checked)}
                />
                I sell food products (FSSAI required)
              </label>
              {dealsInFood && (
                <>
                  <Field label="FSSAI licence number" required>
                    <input
                      name="fssai"
                      className={inputClass}
                      defaultValue={draft?.fssai || ''}
                    />
                  </Field>
                  <Field label="FSSAI document upload" required>
                    <input
                      type="file"
                      accept="image/*,.pdf"
                      onChange={(e) => onFile('fssaiDocUrl', e.target.files?.[0])}
                      className="text-[10px] file:rounded-lg file:border-0 file:bg-indigo-50 file:px-2 file:py-1 file:font-bold file:text-indigo-700"
                    />
                    <UploadLimitHint />
                  </Field>
                </>
              )}
            </section>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-2xl font-black text-sm"
            >
              Continue to payment →
            </button>
          </form>
        ) : null}

        {step === 'payment' && draft ? (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 font-semibold text-slate-700 space-y-1">
              <p className="text-[10px] font-black uppercase text-slate-500">Seller summary</p>
              <p>{draft.ownerName}</p>
              <p>{draft.phone}</p>
              <p>{draft.storeName}</p>
              <p>
                {draft.city} / {draft.pincode}
              </p>
            </div>

            <div className="space-y-3 rounded-xl border border-purple-100 bg-purple-50/50 p-4 text-center">
              <p className="text-base font-black text-slate-900">कृपया registration fee जमा करें</p>
              <p className="text-4xl sm:text-5xl font-black text-purple-700 tracking-tight leading-none py-1">
                {moneyInr(registrationFee)}
              </p>
              <p className="text-[11px] font-semibold text-slate-600">
                PhonePe app से QR scan करके exactly यही amount pay करें, फिर payment screenshot
                upload करें — तभी Submit चालू होगा।
              </p>
              <div className="mx-auto max-w-[280px] rounded-2xl bg-white border border-slate-200 p-3 shadow-sm">
                <img
                  src="/phonepe-qr.jpg"
                  alt="PhonePe QR — AJAY ENTERPRISES"
                  className="w-full h-auto rounded-xl object-contain"
                />
              </div>
              <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wide">
                AJAY ENTERPRISES · PhonePe
              </p>

              <div className="text-left space-y-2 pt-1">
                <label className="font-bold text-slate-700 block">
                  Payment screenshot upload *
                </label>
                <input
                  type="file"
                  accept="image/*,.pdf"
                  onChange={(e) => onPaymentProof(e.target.files?.[0])}
                  className="w-full text-[11px] font-semibold file:mr-3 file:rounded-lg file:border-0 file:bg-purple-600 file:px-3 file:py-2 file:text-white file:font-bold"
                />
                <UploadLimitHint />
                {paymentProofUrl ? (
                  <div className="rounded-xl border border-emerald-200 bg-white p-3 space-y-2">
                    <p className="text-[10px] font-bold text-emerald-700">
                      ✓ Uploaded{paymentProofName ? `: ${paymentProofName}` : ''}
                    </p>
                    {/\.pdf($|\?)/i.test(paymentProofUrl) ? (
                      <p className="text-[11px] font-semibold text-slate-600">
                        PDF uploaded —{' '}
                        <a
                          href={mediaSrc(paymentProofUrl)}
                          target="_blank"
                          rel="noreferrer"
                          className="underline text-indigo-700"
                        >
                          open file
                        </a>
                      </p>
                    ) : (
                      <img
                        src={mediaSrc(paymentProofUrl)}
                        alt="Payment proof preview"
                        className="mx-auto max-h-48 w-auto rounded-lg border border-slate-200 object-contain"
                      />
                    )}
                  </div>
                ) : (
                  <p className="text-[10px] font-semibold text-slate-500">
                    PhonePe success screen screenshot लगाएँ
                  </p>
                )}
              </div>

              <button
                type="button"
                disabled={submitting || !paymentProofUrl}
                onClick={onPhonePeSubmit}
                className="w-full py-3.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-2xl font-black text-sm"
              >
                {submitting ? 'Submitting…' : 'Submit registration'}
              </button>
            </div>

            <button
              type="button"
              disabled={submitting}
              onClick={() => {
                setStep('form');
                setError('');
                submittingRef.current = false;
              }}
              className="text-xs font-bold text-slate-600 underline"
            >
              ← Back to edit form
            </button>
          </div>
        ) : null}

        {step === 'done' ? (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-bold text-emerald-900">
              <p>{doneMessage || 'Registration submit हो गई।'}</p>
              {formId ? (
                <p className="mt-2 font-mono text-lg sm:text-xl font-black tracking-wide break-all">
                  Application ID: {formId}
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
              onClick={resetForAnother}
              className="w-full py-3.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-2xl font-black text-sm"
            >
              Register another seller
            </button>
            <button
              type="button"
              onClick={() => {
                onSuccess?.({ message: doneMessage, formId });
                onBackToLogin?.();
              }}
              className="w-full py-3 rounded-2xl font-black text-sm border border-slate-200 text-slate-700"
            >
              Back to login
            </button>
          </div>
        ) : null}

        {submitting ? (
          <div className="fixed inset-0 z-50 bg-slate-950/45 backdrop-blur-[2px] flex items-center justify-center px-4">
            <div className="rounded-2xl bg-white shadow-xl border border-slate-200 px-6 py-5 max-w-sm w-full text-center">
              <div className="mx-auto mb-3 h-10 w-10 rounded-full border-4 border-indigo-200 border-t-indigo-600 animate-spin" />
              <p className="text-sm font-black text-slate-900">Submitting registration…</p>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

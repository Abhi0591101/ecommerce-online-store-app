import { useRef, useState } from 'react';
import { JAPTO_LOGO_SRC } from '../brandAssets';
import PasswordStrengthMeter from '../components/PasswordStrengthMeter';
import UploadLimitHint from '../components/UploadLimitHint';
import MobileInput from '../components/MobileInput';
import { OTP_AUTH_ENABLED } from '../config/authFlags';
import { registerDeliveryBoy, sendRiderOtp, uploadPublicFile } from '../services/api';
import { prepareUploadFile } from '../utils/imageCompress';
import {
  isValidAadhaar,
  isValidBankAccount,
  isValidEmail,
  isValidIfsc,
  isValidIndianMobile,
  sanitizeAadhaar,
  sanitizeBankAccount,
  sanitizeIfsc,
  sanitizeIndianMobile,
  sanitizeOtp
} from '../utils/inputSanitize';

const Field = ({ label, required, children }) => (
  <div>
    <label className="font-bold text-slate-700 block mb-1">
      {label}
      {required ? ' *' : ''}
    </label>
    {children}
  </div>
);

const inputClass = 'w-full border border-slate-200 rounded-xl px-3 py-2 focus:ring-2 focus:ring-emerald-600 focus:outline-none';

const emptyDocs = {
  avatarUrl: '',
  idProofUrl: '',
  rcDocUrl: '',
  licenseDocUrl: '',
  insuranceDocUrl: '',
  bikePhotoUrl: '',
  bankProofUrl: ''
};

/**
 * Delivery partner KYC registration — validation aligned with Seller / Franchise forms.
 */
export default function RiderRegisterPage({ onBackToLogin }) {
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpHint, setOtpHint] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fullAddress, setFullAddress] = useState('');
  const [city, setCity] = useState('');
  const [aadhaarNo, setAadhaarNo] = useState('');
  const [vehicleType, setVehicleType] = useState('');
  const [vehicleModel, setVehicleModel] = useState('');
  const [plateNumber, setPlateNumber] = useState('');
  const [licenseNo, setLicenseNo] = useState('');
  const [bankAccount, setBankAccount] = useState('');
  const [ifsc, setIfsc] = useState('');
  const [docs, setDocs] = useState(emptyDocs);
  const [uploading, setUploading] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [step, setStep] = useState('form'); // form | done
  const [applicationId, setApplicationId] = useState('');
  const submittingRef = useRef(false);
  const errorRef = useRef(null);

  const showError = (msg) => {
    setError(msg);
    requestAnimationFrame(() => {
      errorRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    });
  };

  const onFile = async (key, file) => {
    if (!file) return;
    setError('');
    setUploading(key);
    try {
      const ready = await prepareUploadFile(file);
      const res = await uploadPublicFile(ready, { folder: 'rider-kyc' });
      setDocs((d) => ({ ...d, [key]: res.url }));
    } catch (err) {
      showError(err?.message || 'Document upload failed — max 500 KB');
    } finally {
      setUploading('');
    }
  };

  const DocField = ({ label, fieldKey, accept = 'image/*,.pdf', required = true }) => (
    <Field label={label} required={required}>
      <input
        type="file"
        accept={accept}
        disabled={!!uploading || submitting}
        required={required && !docs[fieldKey]}
        onChange={(e) => onFile(fieldKey, e.target.files?.[0])}
        className="text-[10px] file:rounded-lg file:border-0 file:bg-emerald-50 file:px-2 file:py-1 file:font-bold file:text-emerald-800"
      />
      <UploadLimitHint />
      {uploading === fieldKey ? (
        <p className="text-[10px] text-amber-700 font-bold mt-1">Uploading…</p>
      ) : docs[fieldKey] ? (
        <p className="text-[10px] text-emerald-600 font-bold mt-1">Attached ✓</p>
      ) : null}
    </Field>
  );

  const sendOtp = async () => {
    setError('');
    if (!OTP_AUTH_ENABLED) {
      showError('OTP temporarily disabled — continue with password registration');
      return;
    }
    const mobile = sanitizeIndianMobile(phone);
    if (!isValidIndianMobile(mobile)) {
      showError('Enter a valid 10-digit mobile number');
      return;
    }
    try {
      const res = await sendRiderOtp({ phone: mobile, purpose: 'register' });
      setOtpSent(true);
      const code = res?.demoOtp || res?.otp;
      if (code) {
        setOtp(String(code));
        setOtpHint(res?.message || `OTP sent. Use ${code}`);
      } else {
        setOtpHint(res?.message || 'OTP sent to your mobile number');
      }
    } catch (err) {
      showError(err?.message || 'OTP failed');
    }
  };

  const onSubmit = async (e) => {
    e.preventDefault();
    if (submittingRef.current) return;
    setError('');

    const mobile = sanitizeIndianMobile(phone);
    const aadhaar = sanitizeAadhaar(aadhaarNo);
    const account = sanitizeBankAccount(bankAccount);
    const ifscCode = sanitizeIfsc(ifsc);
    const plate = String(plateNumber || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    const licence = String(licenseNo || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');

    if (!String(name || '').trim()) {
      showError('Full name enter करें');
      return;
    }
    if (!isValidIndianMobile(mobile)) {
      showError('Enter a valid 10-digit mobile number');
      return;
    }
    if (!isValidEmail(email)) {
      showError('Enter a valid email address');
      return;
    }
    if (!password || password.length < 6) {
      showError('Password required (min 6 characters)');
      return;
    }
    if (OTP_AUTH_ENABLED && (!otpSent || !sanitizeOtp(otp))) {
      showError('Verify mobile with OTP first');
      return;
    }
    if (!String(fullAddress || '').trim()) {
      showError('Full address enter करें');
      return;
    }
    if (!String(city || '').trim()) {
      showError('City enter करें');
      return;
    }
    if (!docs.avatarUrl) {
      showError('Photograph upload करें');
      return;
    }
    if (!isValidAadhaar(aadhaar)) {
      showError('Enter a valid 12-digit Aadhaar number');
      return;
    }
    if (!docs.idProofUrl) {
      showError('Upload Aadhaar / ID proof');
      return;
    }
    if (!String(vehicleType || '').trim()) {
      showError('Bike / vehicle type enter करें');
      return;
    }
    if (!String(vehicleModel || '').trim()) {
      showError('Vehicle model enter करें');
      return;
    }
    if (plate.length < 6) {
      showError('Enter a valid vehicle registration number');
      return;
    }
    if (licence.length < 8) {
      showError('Enter a valid driving licence number');
      return;
    }
    if (!docs.rcDocUrl) {
      showError('Upload RC document');
      return;
    }
    if (!docs.licenseDocUrl) {
      showError('Upload driving licence document');
      return;
    }
    if (!docs.insuranceDocUrl) {
      showError('Upload bike insurance document');
      return;
    }
    if (!docs.bikePhotoUrl) {
      showError('Bike photograph upload करें');
      return;
    }
    if (!isValidBankAccount(account)) {
      showError('Enter a valid bank account number (9–18 digits)');
      return;
    }
    if (!isValidIfsc(ifscCode)) {
      showError('Enter a valid IFSC (e.g. SBIN0001234)');
      return;
    }
    if (!docs.bankProofUrl) {
      showError('Upload bank proof');
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const res = await registerDeliveryBoy({
        name: name.trim(),
        phone: mobile,
        email: email.trim().toLowerCase(),
        password,
        otp: OTP_AUTH_ENABLED ? sanitizeOtp(otp) : '000000',
        fullAddress: fullAddress.trim(),
        city: city.trim(),
        aadhaarNo: aadhaar,
        vehicleType: vehicleType.trim(),
        vehicleModel: vehicleModel.trim(),
        plateNumber: plate,
        licenseNo: licence,
        bankAccount: account,
        ifsc: ifscCode,
        ...docs
      });
      const id =
        res?.applicationId ||
        res?.data?.applicationId ||
        res?.data?.user?._id ||
        '';
      setApplicationId(id ? String(id) : '');
      setStep('done');
    } catch (err) {
      showError(err?.message || 'Registration failed');
      submittingRef.current = false;
    } finally {
      setSubmitting(false);
    }
  };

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
              <h1 className="font-black text-xl text-slate-900">Delivery Partner Registration</h1>
            </div>
          </div>
          {onBackToLogin ? (
            <button type="button" onClick={onBackToLogin} className="text-xs font-bold text-indigo-600 shrink-0">
              Back to login
            </button>
          ) : null}
        </div>

        <div className="flex gap-1 text-[10px] font-black uppercase tracking-wide mb-4">
          <span
            className={`px-2 py-1 rounded-lg border ${
              step === 'form' ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-slate-100 text-slate-600 border-slate-200'
            }`}
          >
            1. Form
          </span>
          <span
            className={`px-2 py-1 rounded-lg border ${
              step === 'done' ? 'bg-slate-900 text-white border-slate-900' : 'bg-slate-100 text-slate-600 border-slate-200'
            }`}
          >
            Done
          </span>
        </div>

        <div ref={errorRef}>
          {error ? (
            <div className="mb-3 px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
              {error}
            </div>
          ) : null}
        </div>

        {step === 'done' ? (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 space-y-3">
            <p className="font-black text-emerald-900">Registration submit हो गई</p>
            <p className="text-xs font-semibold text-emerald-800">
              कृपया अपना ईमेल चेक करें। Admin approval के बाद password से login करें।
            </p>
            {applicationId ? (
              <div>
                <p className="text-[10px] font-black uppercase text-emerald-700">Application ID</p>
                <p className="mt-1 font-mono text-sm font-black text-emerald-950 break-all">{applicationId}</p>
              </div>
            ) : null}
            {onBackToLogin ? (
              <button
                type="button"
                onClick={onBackToLogin}
                className="w-full rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-sm py-3"
              >
                Go to Rider login
              </button>
            ) : null}
          </div>
        ) : (
          <form onSubmit={onSubmit} className="space-y-4 text-xs" autoComplete="off">
            <section className="space-y-2 border-b border-slate-100 pb-4">
              <h2 className="font-black text-sm text-slate-800">
                {OTP_AUTH_ENABLED ? '1. Mobile OTP verification' : '1. Account'}
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <Field label="Full name" required>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className={inputClass}
                    required
                    minLength={2}
                    title="Full name"
                    autoComplete="name"
                  />
                </Field>
                <Field label="Mobile number" required>
                  <MobileInput
                    value={phone}
                    onChange={(v) => {
                      setPhone(v);
                      setOtpSent(false);
                      setOtp('');
                      setOtpHint('');
                    }}
                    required
                  />
                </Field>
                <Field label="Email" required>
                  <input
                    type="email"
                    inputMode="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value.trim())}
                    className={inputClass}
                    required
                    autoComplete="email"
                    title="Valid email address"
                  />
                </Field>
                <Field label="Password" required>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className={`${inputClass} pr-14`}
                      required
                      minLength={6}
                      title="Minimum 6 characters"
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
              </div>
              {OTP_AUTH_ENABLED ? (
                <div className="flex gap-2 items-end">
                  <div className="flex-1">
                    <Field label="OTP" required>
                      <input
                        type="text"
                        value={otp}
                        onChange={(e) => setOtp(sanitizeOtp(e.target.value))}
                        className={inputClass}
                        required
                        inputMode="numeric"
                        pattern="[0-9]{4,6}"
                        title="4–6 digit OTP"
                        maxLength={6}
                        autoComplete="one-time-code"
                      />
                    </Field>
                  </div>
                  <button
                    type="button"
                    onClick={sendOtp}
                    className="px-3 py-2 bg-slate-900 text-white rounded-xl font-bold whitespace-nowrap"
                  >
                    {otpSent ? 'Resend OTP' : 'Send OTP'}
                  </button>
                </div>
              ) : (
                <p className="text-[10px] font-semibold text-slate-500">
                  OTP temporarily off — password से register / login करें।
                </p>
              )}
              {otpHint ? <p className="text-[10px] text-emerald-700 font-bold">{otpHint}</p> : null}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <Field label="Full address" required>
                  <input
                    value={fullAddress}
                    onChange={(e) => setFullAddress(e.target.value)}
                    className={inputClass}
                    required
                    minLength={5}
                    title="Full residential address"
                  />
                </Field>
                <Field label="City" required>
                  <input
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className={inputClass}
                    required
                    autoComplete="address-level2"
                  />
                </Field>
              </div>
              <DocField label="Photograph" fieldKey="avatarUrl" accept="image/*" />
            </section>

            <section className="space-y-2 border-b border-slate-100 pb-4">
              <h2 className="font-black text-sm text-slate-800">2. Identity</h2>
              <Field label="Aadhaar number" required>
                <input
                  value={aadhaarNo}
                  onChange={(e) => setAadhaarNo(sanitizeAadhaar(e.target.value))}
                  className={inputClass}
                  inputMode="numeric"
                  pattern="[2-9][0-9]{11}"
                  title="12-digit Aadhaar (starts with 2–9)"
                  maxLength={12}
                  required
                />
              </Field>
              <DocField label="Aadhaar / ID proof" fieldKey="idProofUrl" />
            </section>

            <section className="space-y-2 border-b border-slate-100 pb-4">
              <h2 className="font-black text-sm text-slate-800">3. Vehicle</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <Field label="Bike name / vehicle type" required>
                  <input
                    value={vehicleType}
                    onChange={(e) => setVehicleType(e.target.value)}
                    className={inputClass}
                    required
                    placeholder="e.g. Bike / Scooter"
                  />
                </Field>
                <Field label="Vehicle model" required>
                  <input
                    value={vehicleModel}
                    onChange={(e) => setVehicleModel(e.target.value)}
                    className={inputClass}
                    required
                    placeholder="e.g. Honda Activa"
                  />
                </Field>
                <Field label="Registration number (plate)" required>
                  <input
                    value={plateNumber}
                    onChange={(e) =>
                      setPlateNumber(
                        String(e.target.value || '')
                          .toUpperCase()
                          .replace(/[^A-Z0-9]/g, '')
                          .slice(0, 12)
                      )
                    }
                    className={inputClass}
                    required
                    minLength={6}
                    maxLength={12}
                    pattern="[A-Z0-9]{6,12}"
                    title="Vehicle registration e.g. DL01AB1234"
                    style={{ textTransform: 'uppercase' }}
                  />
                </Field>
                <Field label="Driving licence number" required>
                  <input
                    value={licenseNo}
                    onChange={(e) =>
                      setLicenseNo(
                        String(e.target.value || '')
                          .toUpperCase()
                          .replace(/[^A-Z0-9]/g, '')
                          .slice(0, 20)
                      )
                    }
                    className={inputClass}
                    required
                    minLength={8}
                    maxLength={20}
                    pattern="[A-Z0-9]{8,20}"
                    title="Driving licence number"
                    style={{ textTransform: 'uppercase' }}
                  />
                </Field>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <DocField label="RC copy / photo" fieldKey="rcDocUrl" />
                <DocField label="Driving licence" fieldKey="licenseDocUrl" />
                <DocField label="Bike insurance" fieldKey="insuranceDocUrl" />
                <DocField label="Bike photograph" fieldKey="bikePhotoUrl" accept="image/*" />
              </div>
            </section>

            <section className="space-y-2 pb-2">
              <h2 className="font-black text-sm text-slate-800">4. Bank</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <Field label="Bank account number" required>
                  <input
                    value={bankAccount}
                    onChange={(e) => setBankAccount(sanitizeBankAccount(e.target.value))}
                    className={inputClass}
                    inputMode="numeric"
                    required
                    pattern="[0-9]{9,18}"
                    title="Bank account number (9–18 digits)"
                    maxLength={18}
                  />
                </Field>
                <Field label="IFSC" required>
                  <input
                    value={ifsc}
                    onChange={(e) => setIfsc(sanitizeIfsc(e.target.value))}
                    className={inputClass}
                    required
                    maxLength={11}
                    pattern="[A-Z]{4}0[A-Z0-9]{6}"
                    title="IFSC e.g. SBIN0001234"
                    style={{ textTransform: 'uppercase' }}
                  />
                </Field>
              </div>
              <DocField label="Bank proof" fieldKey="bankProofUrl" />
            </section>

            <button
              type="submit"
              disabled={submitting || !!uploading}
              className="w-full rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-black text-sm py-3.5 transition"
            >
              {submitting ? 'Submitting…' : uploading ? 'Wait — file uploading…' : 'Submit registration'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

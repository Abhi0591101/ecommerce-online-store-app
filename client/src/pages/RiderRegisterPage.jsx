import { useRef, useState } from 'react';
import { Field, PasswordField, PublicFormPage } from '../components/PublicForm';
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

  const renderDocument = (label, fieldKey, accept = 'image/*,.pdf', required = true) => (
    <Field label={label} required={required}>
      <input
        type="file"
        accept={accept}
        disabled={!!uploading || submitting}
        required={required && !docs[fieldKey]}
        onChange={(e) => onFile(fieldKey, e.target.files?.[0])}
      />
      <UploadLimitHint />
      {uploading === fieldKey ? (
        <p className="text-xs text-amber-700 font-bold mt-1">Uploading…</p>
      ) : docs[fieldKey] ? (
        <p className="text-xs text-emerald-600 font-bold mt-1">Attached ✓</p>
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
    <PublicFormPage title="Delivery Partner Registration" onBack={onBackToLogin}>
      <div ref={errorRef}>
        {error ? (
          <div className="mb-3 px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
            {error}
          </div>
        ) : null}
      </div>

      {step === 'done' ? (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 space-y-3">
          <p className="font-semibold text-emerald-900">Registration submit हो गई</p>
          <p className="text-xs font-semibold text-emerald-800">
            कृपया अपना ईमेल चेक करें। Admin approval के बाद password से login करें।
          </p>
          {applicationId ? (
            <div>
              <p className="text-xs font-semibold uppercase text-emerald-700">Application ID</p>
              <p className="mt-1 font-mono text-sm font-semibold text-emerald-950 break-all">{applicationId}</p>
            </div>
          ) : null}
          {onBackToLogin ? (
            <button
              type="button"
              onClick={onBackToLogin}
              className="public-submit"
            >
              Go to Rider login
            </button>
          ) : null}
        </div>
      ) : (
        <form onSubmit={onSubmit} autoComplete="off">
          <section>
            <h2>
              {OTP_AUTH_ENABLED ? '1. Mobile OTP verification' : '1. Account'}
            </h2>
            <div className="grid sm:grid-cols-2 gap-x-4">
              <Field label="Full name" required>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder=" "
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
                  placeholder=" "
                  required
                  autoComplete="email"
                  title="Valid email address"
                />
              </Field>
              <PasswordField title="Minimum 6 characters" value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            {OTP_AUTH_ENABLED ? (
              <div className="flex flex-wrap gap-2 items-end">
                <div className="flex-1 min-w-44">
                  <Field label="OTP" required>
                    <input
                      type="text"
                      value={otp}
                      onChange={(e) => setOtp(sanitizeOtp(e.target.value))}
                      placeholder=" "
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
                  className="public-otp"
                >
                  {otpSent ? 'Resend OTP' : 'Send OTP'}
                </button>
              </div>
            ) : (
              <p className="text-xs font-semibold text-slate-500">
                OTP temporarily off — password से register / login करें।
              </p>
            )}
            {otpHint ? <p className="text-xs text-emerald-700 font-bold">{otpHint}</p> : null}
            <div className="grid sm:grid-cols-2 gap-x-4">
              <Field label="Full address" required>
                <input
                  value={fullAddress}
                  onChange={(e) => setFullAddress(e.target.value)}
                  placeholder=" "
                  required
                  minLength={5}
                  title="Full residential address"
                />
              </Field>
              <Field label="City" required>
                <input
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder=" "
                  required
                  autoComplete="address-level2"
                />
              </Field>
            </div>
            {renderDocument('Photograph', 'avatarUrl', 'image/*')}
          </section>

          <section>
            <h2>2. Identity</h2>
            <Field label="Aadhaar number" required>
              <input
                value={aadhaarNo}
                onChange={(e) => setAadhaarNo(sanitizeAadhaar(e.target.value))}
                placeholder=" "
                inputMode="numeric"
                pattern="[2-9][0-9]{11}"
                title="12-digit Aadhaar (starts with 2–9)"
                maxLength={12}
                required
              />
            </Field>
            {renderDocument('Aadhaar / ID proof', 'idProofUrl')}
          </section>

          <section>
            <h2>3. Vehicle</h2>
            <div className="grid sm:grid-cols-2 gap-x-4">
              <Field label="Bike name / vehicle type" required>
                <input
                  value={vehicleType}
                  onChange={(e) => setVehicleType(e.target.value)}
                  placeholder=" "
                  required
                />
              </Field>
              <Field label="Vehicle model" required>
                <input
                  value={vehicleModel}
                  onChange={(e) => setVehicleModel(e.target.value)}
                  placeholder=" "
                  required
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
                  placeholder=" "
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
                  placeholder=" "
                  required
                  minLength={8}
                  maxLength={20}
                  pattern="[A-Z0-9]{8,20}"
                  title="Driving licence number"
                  style={{ textTransform: 'uppercase' }}
                />
              </Field>
            </div>
            <div className="grid sm:grid-cols-2 gap-x-4">
              {renderDocument('RC copy / photo', 'rcDocUrl')}
              {renderDocument('Driving licence', 'licenseDocUrl')}
              {renderDocument('Bike insurance', 'insuranceDocUrl')}
              {renderDocument('Bike photograph', 'bikePhotoUrl', 'image/*')}
            </div>
          </section>

          <section>
            <h2>4. Bank</h2>
            <div className="grid sm:grid-cols-2 gap-x-4">
              <Field label="Bank account number" required>
                <input
                  value={bankAccount}
                  onChange={(e) => setBankAccount(sanitizeBankAccount(e.target.value))}
                  placeholder=" "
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
                  placeholder=" "
                  required
                  maxLength={11}
                  pattern="[A-Z]{4}0[A-Z0-9]{6}"
                  title="IFSC e.g. SBIN0001234"
                  style={{ textTransform: 'uppercase' }}
                />
              </Field>
            </div>
            {renderDocument('Bank proof', 'bankProofUrl')}
          </section>

          <button
            type="submit"
            disabled={submitting || !!uploading}
            className="public-submit"
          >
            {submitting ? 'Submitting…' : uploading ? 'Wait — file uploading…' : 'Submit registration'}
          </button>
        </form>
      )}
    </PublicFormPage>
  );
}

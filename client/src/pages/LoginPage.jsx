import { ArrowRight, Bike, Building2, ShieldCheck, ShoppingBag, Store } from 'lucide-react';
import shoppingArt from '../assets/account-shopping.svg';
import { useMemo, useState } from 'react';
import { Field, PasswordField, PublicFormPage } from '../components/PublicForm';
import { useAuth } from '../context/AuthContext';
import {
  changeFranchisePassword,
  login,
  loginCustomerOtp,
  loginFranchiseApi,
  loginRiderEmail,
  loginRiderOtp,
  loginWithOtp,
  registerCustomer,
  resetCustomerPassword,
  sendCustomerOtp,
  sendFranchiseOtp,
  sendPortalOtp,
  sendRiderOtp
} from '../services/api';
import { OTP_AUTH_ENABLED } from '../config/authFlags';
import MobileInput from '../components/MobileInput';
import { sanitizeOtp } from '../utils/inputSanitize';

const PORTALS = [
  {
    id: 'customer',
    role: 'customer',
    label: 'Customer',
    icon: ShoppingBag,
    hint: 'Shop local stores, track orders and manage your wallet.',
    view: 'customer'
  },
  {
    id: 'store_owner',
    role: 'store_owner',
    label: 'Seller',
    icon: Store,
    hint: 'Manage your store, products and orders.',
    view: 'seller'
  },
  {
    id: 'driver',
    role: 'driver',
    label: 'Rider',
    icon: Bike,
    hint: 'Find delivery orders and track your earnings.',
    view: 'rider'
  },
  {
    id: 'franchise',
    role: 'franchise',
    label: 'Franchise',
    icon: Building2,
    hint: 'Manage delivery partners, service areas and payments.',
    view: 'franchise'
  },
  {
    id: 'superadmin',
    role: 'superadmin',
    label: 'Admin',
    icon: ShieldCheck,
    hint: 'Access the Japto administration dashboard.',
    view: 'superadmin'
  }
];

export function viewForRole(role) {
  const portal = PORTALS.find((p) => p.role === role);
  return portal?.view || 'customer';
}

export default function LoginPage({
  initialRole = 'store_owner',
  onSuccess,
  onBackToStore,
  onSellerRegister,
  onRiderRegister,
  onFranchiseRegister
}) {
  const { applySession, loading: authBooting } = useAuth();
  const [portalId, setPortalId] = useState(
    PORTALS.some((p) => p.id === initialRole) ? initialRole : 'store_owner'
  );
  // otp | password | register | forgot
  const [mode, setMode] = useState(OTP_AUTH_ENABLED ? 'otp' : 'password');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [otpHint, setOtpHint] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [referralCode, setReferralCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const portal = useMemo(
    () => PORTALS.find((p) => p.id === portalId) || PORTALS[1],
    [portalId]
  );
  const isCustomer = portal.role === 'customer';
  const isRider = portal.role === 'driver';
  const isFranchise = portal.role === 'franchise';

  const sendOtp = async (purpose) => {
    setError('');
    if (!phone.trim()) {
      setError('Enter mobile number');
      return;
    }
    try {
      let res;
      if (isRider) {
        res = await sendRiderOtp({ phone: phone.trim(), purpose });
      } else if (isFranchise) {
        res = await sendFranchiseOtp({ phone: phone.trim(), purpose });
      } else if (isCustomer) {
        res = await sendCustomerOtp({ phone: phone.trim(), purpose });
      } else {
        res = await sendPortalOtp({
          phone: phone.trim(),
          role: portal.role,
          purpose
        });
      }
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
      setOtpSent(false);
    }
  };

  const switchMode = (id) => {
    if (id === 'register' && !isCustomer) {
      if (isRider) onRiderRegister?.();
      else if (isFranchise) onFranchiseRegister?.();
      else onSellerRegister?.();
      return;
    }
    if (mode === id) return;
    setPassword('');
    setMode(id);
    setError('');
    setOtp('');
    setOtpHint('');
    setOtpSent(false);
  };

  const requireOtpGate = () => {
    if (!otpSent || !otp.trim()) {
      setError('Send OTP first, then enter the OTP');
      return false;
    }
    return true;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      if (isCustomer && mode === 'register') {
        if (OTP_AUTH_ENABLED && !requireOtpGate()) {
          setSubmitting(false);
          return;
        }
        if (
          !name.trim() ||
          !phone.trim() ||
          !email.trim() ||
          !password ||
          (OTP_AUTH_ENABLED && !otp.trim())
        ) {
          setError(
            OTP_AUTH_ENABLED
              ? 'Name, mobile number, email, password and OTP are all mandatory'
              : 'Name, mobile number, email and password are mandatory'
          );
          setSubmitting(false);
          return;
        }
        if (password.length < 6) {
          setError('Password must be at least 6 characters');
          setSubmitting(false);
          return;
        }
        const res = await registerCustomer({
          name: name.trim(),
          phone: phone.trim(),
          email: email.trim(),
          password,
          ...(OTP_AUTH_ENABLED ? { otp: otp.trim() } : {}),
          referralCode: referralCode.trim() || undefined
        });
        const user = applySession(res.data?.token, res.data?.user);
        onSuccess?.(user, 'customer');
        return;
      }

      if (OTP_AUTH_ENABLED && (isCustomer || isFranchise) && mode === 'forgot') {
        if (!requireOtpGate()) {
          setSubmitting(false);
          return;
        }
        if (!phone.trim() || !otp.trim() || !password) {
          setError('Phone, OTP and new password required');
          setSubmitting(false);
          return;
        }
        if (password.length < 6) {
          setError('Password must be at least 6 characters');
          setSubmitting(false);
          return;
        }
        if (isFranchise) {
          await changeFranchisePassword({
            phone: phone.trim(),
            otp: otp.trim(),
            newPassword: password
          });
        } else {
          await resetCustomerPassword({
            phone: phone.trim(),
            otp: otp.trim(),
            newPassword: password
          });
        }
        setMode('password');
        setError('');
        setOtpHint('Password updated — sign in with password');
        setOtpSent(false);
        setOtp('');
        setPassword('');
        return;
      }

      // Password login (all portals while OTP is temporarily off)
      if (mode === 'password' || !OTP_AUTH_ENABLED) {
        if (!phone.trim() || !password) {
          setError('Phone and password required');
          setSubmitting(false);
          return;
        }
        let res;
        if (isFranchise) {
          res = await loginFranchiseApi({ phone: phone.trim(), password });
        } else if (isRider) {
          res = await loginRiderEmail({ phone: phone.trim(), password });
        } else {
          res = await login({
            phone: phone.trim(),
            password,
            role: portal.role
          });
        }
        const user = applySession(res.data?.token, res.data?.user);
        onSuccess?.(user, viewForRole(user.role));
        return;
      }

      // OTP login (only when OTP_AUTH_ENABLED)
      if (!requireOtpGate()) {
        setSubmitting(false);
        return;
      }
      if (!phone.trim() || !otp.trim()) {
        setError('Phone and OTP required');
        setSubmitting(false);
        return;
      }

      let res;
      if (isCustomer) {
        res = await loginCustomerOtp({ phone: phone.trim(), otp: otp.trim() });
      } else if (isRider) {
        res = await loginRiderOtp({ phone: phone.trim(), otp: otp.trim() });
      } else if (isFranchise) {
        res = await loginFranchiseApi({ phone: phone.trim(), otp: otp.trim() });
      } else {
        res = await loginWithOtp({
          phone: phone.trim(),
          otp: otp.trim(),
          role: portal.role
        });
      }
      const user = applySession(res.data?.token, res.data?.user);
      onSuccess?.(user, viewForRole(user.role));
    } catch (err) {
      setError(err.message || 'Login failed');
    } finally {
      setSubmitting(false);
    }
  };

  if (authBooting) {
    return (
      <div className="min-h-screen bg-slate-100 flex items-center justify-center text-sm font-bold text-slate-500">
        Checking session…
      </div>
    );
  }

  const modeTabs = OTP_AUTH_ENABLED ? [['otp', 'OTP login']] : [['password', 'Login']];
  if (OTP_AUTH_ENABLED && (isFranchise || (isCustomer && mode === 'password'))) modeTabs.push(['password', 'Password login']);
  if (isCustomer || (isRider && onRiderRegister) || (isFranchise && onFranchiseRegister) ||
      (portalId === 'store_owner' && onSellerRegister)) modeTabs.push(['register', 'Register']);
  if (isCustomer || isFranchise) modeTabs.push(['forgot', 'Forgot password?']);

  const recoveryPaused = mode === 'forgot' && !OTP_AUTH_ENABLED;
  const heading = mode === 'register' ? 'Create your account' :
    mode === 'forgot' ? 'Reset your password' : 'Welcome back';

  return (
    <PublicFormPage account title="Japto.in" onBack={onBackToStore} backLabel="Storefront">
      <div className="account-card">
        <div className="account-hero">
          <div>
            <p className="account-kicker">{portal.label} account</p>
            <h2 aria-live="polite">{heading}</h2>
            <p>{mode === 'register' ? 'Sign up to start shopping with Japto.' :
              mode === 'forgot' ? 'Get back into your Japto account.' : portal.hint}</p>
          </div>
          <img src={shoppingArt} alt="" />
        </div>
        <div className="account-body">
          <div className="public-roles" role="group" aria-label="Account type">
            {PORTALS.map(({ id, label, icon: Icon }) => (
              <button key={id} type="button" aria-pressed={portalId === id}
                onClick={() => {
                  if (portalId === id) return;
                  setPortalId(id);
                  setMode(OTP_AUTH_ENABLED ? 'otp' : 'password');
                  setError('');
                  setOtpHint('');
                  setOtpSent(false);
                  setOtp('');
                  setPassword('');
                }}>
                <Icon size={22} aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
          {modeTabs.length > 1 && (
            <div className="account-modes" role="group" aria-label="Sign in options">
              {modeTabs.map(([id, label]) => (
                <button key={id} type="button" aria-pressed={mode === id} onClick={() => switchMode(id)}>
                  {label}
                </button>
              ))}
            </div>
          )}
          {recoveryPaused ? (
            <div className="account-pane grid gap-4" role="status">
              <p>Password reset by OTP is temporarily unavailable. Please try again later.</p>
              <button type="button" className="public-submit" onClick={() => switchMode('password')}>Back to login</button>
            </div>
          ) : (
            <form key={portalId + mode} className="account-pane" onSubmit={handleSubmit}>
            {error ? (
              <div className="rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold px-3 py-2">
                {error}
              </div>
            ) : null}
            {otpHint ? (
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold px-3 py-2">
                {otpHint}
              </div>
            ) : null}

            <div className="grid sm:grid-cols-2 gap-x-4">
              {mode === 'register' && isCustomer && (
                <Field label="Name" required>
                  <input value={name} onChange={(e) => setName(e.target.value)} placeholder=" " required autoComplete="name" />
                </Field>
              )}
              <Field label="Mobile number" required>
                <MobileInput value={phone} required onChange={(v) => {
                  setPhone(v);
                  setOtpSent(false);
                  setOtp('');
                  setOtpHint('');
                }} />
              </Field>
              {mode === 'register' && isCustomer && (
                <Field label="Email address" required>
                  <input type="email" inputMode="email" value={email} placeholder=" "
                    onChange={(e) => setEmail(e.target.value.trim())} required autoComplete="email" />
                </Field>
              )}
              {OTP_AUTH_ENABLED && mode !== 'password' ? (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      sendOtp(mode === 'register' ? 'register' : mode === 'forgot' ? 'reset' : 'login')
                    }
                    className="public-otp self-start mt-2.5"
                  >
                    {otpSent
                      ? 'Resend OTP'
                      : mode === 'register'
                        ? 'Send OTP to verify mobile'
                        : mode === 'forgot'
                          ? 'Send OTP to reset password'
                          : 'Send OTP to login'}
                  </button>
                  {otpSent ? (
                    <Field label="OTP *">
                      <input
                        value={otp}
                        onChange={(e) => setOtp(sanitizeOtp(e.target.value))}
                        placeholder=" "
                        required
                        autoFocus
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]{4,6}"
                        maxLength={6}
                        autoComplete="one-time-code"
                      />
                    </Field>
                  ) : null}
                </>
              ) : null}

              {(mode === 'password' ||
                (mode === 'register' && isCustomer) ||
                (OTP_AUTH_ENABLED && mode === 'forgot')) && (
                <PasswordField
                  key={portalId + mode}
                  label={mode === 'forgot' ? 'Create new password' : mode === 'password' ? 'Password' : 'Create password'}
                  current={mode === 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              )}

              {isCustomer && mode === 'register' ? (
                <Field label="Referral code (optional)">
                  <input
                    value={referralCode}
                    onChange={(e) => setReferralCode(e.target.value)}
                    placeholder=" "
                  />
                </Field>
              ) : null}

            </div>
          <button
            type="submit"
            disabled={submitting}
            className="public-submit"
          >
            {submitting
              ? 'Please wait…'
              : mode === 'register'
                ? 'Create customer account'
                : mode === 'forgot'
                  ? 'Reset password'
                  : `Sign in as ${portal.label}`}
            <ArrowRight size={18} aria-hidden="true" />
          </button>
          </form>
          )}
        </div>
      </div>
    </PublicFormPage>
  );
}

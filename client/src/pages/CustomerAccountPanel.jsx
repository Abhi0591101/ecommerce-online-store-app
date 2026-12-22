import NotificationBell from '../components/NotificationBell';
import useNotificationPages from '../hooks/useNotificationPages';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { t } from '../context/LanguageContext';
import { Bell, CreditCard, Gift, Heart, LifeBuoy, LogOut, MapPin, Menu, Moon, Package,
  RefreshCw, Settings, Star, Store, Sun, Ticket, User, Wallet } from 'lucide-react';
import { JAPTO_LOGO_SRC } from '../brandAssets';
import '../panel-shell.css';
import usePanelLook from '../hooks/usePanelLook';
import usePanelConfirm from '../hooks/usePanelConfirm';
import useNotificationInbox from '../hooks/useNotificationInbox';
import FormField, { openPanelDatePicker } from '../components/FormField';
import SearchableSelect from '../components/SearchableSelect';
import PanelBanner from '../components/PanelBanner';
import PasswordStrengthMeter from '../components/PasswordStrengthMeter';
import UploadLimitHint from '../components/UploadLimitHint';
import MobileInput from '../components/MobileInput';
import {
  getCustomerProfile,
  patchCustomerProfile,
  changeCustomerPassword,
  requestAccountDeletion,
  getCustomerAddresses,
  addCustomerAddress,
  patchCustomerAddress,
  deleteCustomerAddress,
  getWishlist,
  removeWishlist,
  getMyCustomerOrders,
  requestOrderCancel,
  getCustomerPayments,
  getCustomerCoupons,
  getCustomerWallet,
  getCustomerReferral,
  getCustomerNotifications,
  markCustomerNotification,
  getCustomerComplaints,
  createCustomerComplaint,
  getMyReviews,
  submitCustomerReview,
  getCustomerSettings,
  checkServiceability,
  sendCustomerOtp,
  uploadPublicFile
} from '../services/api';
import { sanitizeIndianPincode } from '../utils/inputSanitize';
import { prepareUploadFile } from '../utils/imageCompress';

const fileToDataUrl = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

const ICONS = {
  profile: User, addresses: MapPin, wishlist: Heart, orders: Package,
  payments: CreditCard, coupons: Ticket, wallet: Wallet, referral: Gift,
  notifications: Bell, support: LifeBuoy, reviews: Star, settings: Settings
};

const unwrap = (res) => res?.data ?? res ?? [];

const fmtRs = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

const btnPrimary = 'admin-btn admin-btn-primary';
const btnGhost = 'admin-btn';

const INDIAN_STATES = [
  'Andhra Pradesh',
  'Arunachal Pradesh',
  'Assam',
  'Bihar',
  'Chhattisgarh',
  'Goa',
  'Gujarat',
  'Haryana',
  'Himachal Pradesh',
  'Jharkhand',
  'Karnataka',
  'Kerala',
  'Madhya Pradesh',
  'Maharashtra',
  'Manipur',
  'Meghalaya',
  'Mizoram',
  'Nagaland',
  'Odisha',
  'Punjab',
  'Rajasthan',
  'Sikkim',
  'Tamil Nadu',
  'Telangana',
  'Tripura',
  'Uttar Pradesh',
  'Uttarakhand',
  'West Bengal',
  'Andaman and Nicobar Islands',
  'Chandigarh',
  'Dadra and Nagar Haveli and Daman and Diu',
  'Delhi',
  'Jammu and Kashmir',
  'Ladakh',
  'Lakshadweep',
  'Puducherry'
];

const ADDRESS_TYPES = [
  {
    id: 'House',
    hint: 'Independent house, villa, or builder floor (6 AM - 11 PM delivery)'
  },
  {
    id: 'Apartment',
    hint: 'Flat in a society or apartment complex (delivery to lobby / door)'
  },
  {
    id: 'Business',
    hint: 'Office, shop, or commercial building (delivery during business hours)'
  },
  {
    id: 'Other',
    hint: 'Hostel, PG, hotel, or other location type'
  }
];

const EMPTY_ADDR = () => ({
  fullName: '',
  mobile: '',
  pincode: '',
  flatBuilding: '',
  streetArea: '',
  landmark: '',
  city: '',
  state: '',
  addressType: 'House',
  tag: 'Home',
  weekendDelivery: '',
  deliveryInstructions: '',
  isDefault: false
});

const tagFromAddressType = (addressType) => {
  if (addressType === 'Business') return 'Office';
  if (addressType === 'Other') return 'Other';
  return 'Home';
};

function Btn({ children, variant, className = '', type = 'button', ...props }) {
  return (
    <button type={type} {...props} className={`admin-btn ${variant === 'primary' ? 'admin-btn-primary' : ''} ${className}`}>
      {children}
    </button>
  );
}

export default function CustomerAccountPanel({ open, ...props }) {
  return open ? <CustomerAccount {...props} /> : null;
}

function CustomerAccount({
  onClose,
  ordersOpen,
  onOpenOrders,
  onLogout,
  language = 'en',
  setLanguage
}) {
  const { user, logout } = useAuth();
  const tr = useCallback((key) => t(key, language), [language]);

  const [tab, setTab] = useState('profile');
  const [busy, setBusy] = useState(false);
  const { panelTheme, panelLookStyle, togglePanelTheme } = usePanelLook();
  const { askConfirm, confirmation } = usePanelConfirm();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const noticeRef = useRef(null);
  const [flash, setFlashState] = useState(null);
  const flashTimer = useRef(null);

  const closeMenu = useCallback(() => {
    setMobileNavOpen(false);
    setBellOpen(false);
  }, []);

  useEffect(() => {
    if (!bellOpen) return;
    const outside = (e) => {
      if (!noticeRef.current?.contains(e.target)) setBellOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
    };
  }, [bellOpen]);

  useEffect(() => () => clearTimeout(flashTimer.current), []);
  const panelRef = useRef(null);
  const addressRef = useRef(null);
  const notify = useCallback((text, tone = 'success') => {
    setFlashState({ text, tone });
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlashState(null), 3000);
  }, []);

  const setFlash = (text) => notify(text);
  const setErr = useCallback((text) => {
    if (text) notify(text, 'error');
    else setFlashState(null);
  }, [notify]);

  const [profile, setProfile] = useState(null);
  const [profileForm, setProfileForm] = useState({ name: '', email: '', avatarUrl: '' });
  const [emailOtp, setEmailOtp] = useState('');
  const [emailOtpSent, setEmailOtpSent] = useState(false);
  const [emailOtpHint, setEmailOtpHint] = useState('');
  const [pwForm, setPwForm] = useState({ currentPassword: '', newPassword: '', otp: '' });
  const [pwOtpSent, setPwOtpSent] = useState(false);
  const [pwOtpHint, setPwOtpHint] = useState('');

  const [addresses, setAddresses] = useState([]);
  const [addrForm, setAddrForm] = useState(EMPTY_ADDR);
  const [editingAddrId, setEditingAddrId] = useState(null);
  const [deliveryPrefsOpen, setDeliveryPrefsOpen] = useState(true);
  const [weekendOpen, setWeekendOpen] = useState(false);
  const [instructionsOpen, setInstructionsOpen] = useState(true);
  const [pinCheck, setPinCheck] = useState(null);

  const [wishlist, setWishlist] = useState([]);
  const [orders, setOrders] = useState([]);
  const [cancelReason, setCancelReason] = useState({});
  const [payments, setPayments] = useState([]);
  const [coupons, setCoupons] = useState([]);
  const [wallet, setWallet] = useState({ balance: 0, ledger: [] });
  const [referral, setReferral] = useState(null);
  const { items: notifications, unread, load: loadNotifications } = useNotificationInbox(async () => {
    const rows = unwrap(await getCustomerNotifications());
    return { items: rows.map((n) => ({ ...n, body: n.body || n.message || '' })) };
  }, 20000, Boolean(user));
  const [complaints, setComplaints] = useState([]);
  const [complaintForm, setComplaintForm] = useState({ subject: '', message: '', category: 'general' });
  const [reviews, setReviews] = useState([]);
  const [reviewForm, setReviewForm] = useState({
    productId: '',
    storeId: '',
    orderId: '',
    rating: 5,
    comment: '',
    imageUrl: ''
  });
  const [reviewUploading, setReviewUploading] = useState(false);
  const [settings, setSettings] = useState(null);

  const tabLabels = useMemo(
    () => ({
      profile: tr('tab_profile'),
      addresses: tr('tab_addresses'),
      wishlist: tr('tab_wishlist'),
      orders: tr('tab_orders'),
      payments: tr('tab_payments'),
      coupons: tr('tab_coupons'),
      wallet: tr('tab_wallet'),
      referral: tr('tab_referral'),
      notifications: tr('tab_notifications'),
      support: tr('tab_support'),
      reviews: tr('tab_reviews'),
      settings: tr('tab_settings')
    }),
    [tr]
  );

  const runConfirmed = async (title, message, action, danger = false) => {
    if (!(await askConfirm(title, message, danger))) return;
    try {
      await action();
    } catch (error) {
      setErr(error.message || tr('error'));
    }
  };

  const inbox = useNotificationPages({
    items: notifications, markRead: markCustomerNotification, refresh: loadNotifications, notify, hindi: language === 'hi'
  });

  const defaultName = tab === 'addresses' ? profile?.name || user?.name || '' : '';
  const defaultPhone = tab === 'addresses' ? profile?.phone || user?.phone || '' : '';
  const loadTab = useCallback(async () => {
    if (!user) return;
    setBusy(true);
    try {
      switch (tab) {
        case 'profile': {
          const res = await getCustomerProfile();
          const p = unwrap(res);
          setProfile(p);
          setProfileForm({
            name: p.name || '',
            email: p.email || '',
            avatarUrl: p.avatarUrl || ''
          });
          setEmailOtp('');
          setEmailOtpSent(false);
          setEmailOtpHint('');
          setPwForm({ currentPassword: '', newPassword: '', otp: '' });
          setPwOtpSent(false);
          setPwOtpHint('');
          break;
        }
        case 'addresses': {
          const res = await getCustomerAddresses();
          setAddresses(unwrap(res));
          if (!editingAddrId) {
            setAddrForm((f) => ({
              ...f,
              fullName: f.fullName || defaultName,
              mobile: f.mobile || defaultPhone
            }));
          }
          break;
        }
        case 'wishlist': {
          const res = await getWishlist();
          setWishlist(unwrap(res));
          break;
        }
        case 'orders': {
          const res = await getMyCustomerOrders();
          setOrders(unwrap(res));
          break;
        }
        case 'payments': {
          const res = await getCustomerPayments();
          setPayments(unwrap(res));
          break;
        }
        case 'coupons': {
          const res = await getCustomerCoupons();
          setCoupons(unwrap(res));
          break;
        }
        case 'wallet': {
          const res = await getCustomerWallet();
          const w = unwrap(res);
          setWallet({ balance: w.balance ?? 0, ledger: w.ledger || [], note: w.note });
          break;
        }
        case 'referral': {
          const res = await getCustomerReferral();
          setReferral(unwrap(res));
          break;
        }
        case 'notifications': {
          await loadNotifications();
          break;
        }
        case 'support': {
          const res = await getCustomerComplaints();
          setComplaints(unwrap(res));
          break;
        }
        case 'reviews': {
          const [revRes, ordRes] = await Promise.all([
            getMyReviews(),
            getMyCustomerOrders().catch(() => ({ data: [] }))
          ]);
          setReviews(unwrap(revRes));
          setOrders(unwrap(ordRes));
          break;
        }
        case 'settings': {
          const res = await getCustomerSettings();
          setSettings(unwrap(res));
          break;
        }
        default:
          break;
      }
    } catch (e) {
      setErr(e.message || tr('error'));
    } finally {
      setBusy(false);
    }
  }, [user, tab, tr, loadNotifications, setErr, editingAddrId, defaultName, defaultPhone]);

  useEffect(() => {
    if (ordersOpen) return;
    let active = true;
    queueMicrotask(() => { if (active) loadTab(); });
    return () => { active = false; };
  }, [loadTab, ordersOpen]);

  useEffect(() => {
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = oldOverflow; };
  }, []);

  useEffect(() => {
    if (ordersOpen) return;
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented ||
        panelRef.current?.querySelector('.panel-confirm-dialog, [aria-expanded="true"][aria-haspopup="listbox"]')) return;
      if (bellOpen || mobileNavOpen) closeMenu();
      else onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ordersOpen, onClose, bellOpen, mobileNavOpen, closeMenu]);

  const emailChanged = useMemo(() => {
    const next = String(profileForm.email || '').trim().toLowerCase();
    const cur = String(profile?.email || '').trim().toLowerCase();
    return !!next && next !== cur;
  }, [profileForm.email, profile?.email]);

  const saveProfile = async (e) => {
    e.preventDefault();
    if (!profileForm.name?.trim()) {
      setErr('Name is required');
      return;
    }
    if (!profileForm.email?.trim()) {
      setErr('Email is required');
      return;
    }
    if (emailChanged && (!emailOtpSent || !emailOtp.trim())) {
      setErr('Send OTP and verify to update email');
      return;
    }
    setBusy(true);
    setErr('');
    try {
      const payload = {
        name: profileForm.name.trim(),
        email: profileForm.email.trim(),
        avatarUrl: profileForm.avatarUrl
      };
      if (emailChanged) payload.otp = emailOtp.trim();
      const res = await patchCustomerProfile(payload);
      setProfile(unwrap(res));
      setEmailOtp('');
      setEmailOtpSent(false);
      setEmailOtpHint('');
      setFlash(tr('saved'));
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  };

  const sendEmailChangeOtp = async () => {
    const phone = profile?.phone || user?.phone;
    if (!phone) {
      setErr('Phone not found on profile');
      return;
    }
    if (!emailChanged) {
      setErr('Change email first, then verify with OTP');
      return;
    }
    setBusy(true);
    setErr('');
    try {
      const res = await sendCustomerOtp({ phone, purpose: 'email_change' });
      setEmailOtpSent(true);
      setEmailOtpHint(res.message || 'OTP sent to your mobile');
      setEmailOtp('');
    } catch (ex) {
      setErr(ex.message);
      setEmailOtpSent(false);
    } finally {
      setBusy(false);
    }
  };

  const sendPasswordOtp = async () => {
    const phone = profile?.phone || user?.phone;
    if (!phone) {
      setErr('Phone not found on profile');
      return;
    }
    setBusy(true);
    setErr('');
    try {
      const res = await sendCustomerOtp({ phone, purpose: 'reset' });
      setPwOtpSent(true);
      setPwOtpHint(res.message || 'OTP sent');
      setPwForm((f) => ({ ...f, otp: '' }));
    } catch (ex) {
      setErr(ex.message);
      setPwOtpSent(false);
    } finally {
      setBusy(false);
    }
  };

  const handleSecureLogout = async () => {
    try {
      if (onLogout) await onLogout();
      else await logout();
    } finally {
      onClose?.();
    }
  };

  const handleDeletionRequest = async () => {
    if (profile?.deletionRequested) {
      setFlash(
        language === 'hi'
          ? 'हटाने का अनुरोध पहले से Admin के पास है'
          : 'Deletion request already pending Admin review'
      );
      return;
    }
    if (!(await askConfirm(tr('deleteAccount'), 'Request permanent account deletion for Admin review?', true))) {
      return;
    }
    setBusy(true);
    setErr('');
    try {
      const res = await requestAccountDeletion();
      setProfile(unwrap(res) || { ...profile, deletionRequested: true });
      setFlash(
        language === 'hi' ? 'हटाने का अनुरोध भेजा गया' : 'Deletion request submitted for Admin review'
      );
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  };

  const savePassword = async (e) => {
    e.preventDefault();
    if (!pwOtpSent || !pwForm.otp?.trim()) {
      setErr('Send OTP first — password cannot change without OTP');
      return;
    }
    setBusy(true);
    setErr('');
    try {
      await changeCustomerPassword(pwForm);
      setPwForm({ currentPassword: '', newPassword: '', otp: '' });
      setPwOtpSent(false);
      setPwOtpHint('');
      setFlash(tr('saved'));
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  };

  const onAvatarFile = async (file) => {
    if (!file) return;
    if (!file.type?.startsWith('image/')) {
      setErr('Please upload an image');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setErr('Image must be under 4MB');
      return;
    }
    try {
      const avatarUrl = await fileToDataUrl(file);
      setProfileForm((f) => ({ ...f, avatarUrl }));
      setBusy(true);
      const res = await patchCustomerProfile({ avatarUrl });
      setProfile(unwrap(res));
      setFlash('Profile photo updated');
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  };

  const onPincodeBlur = async () => {
    const pin = addrForm.pincode?.trim();
    if (pin?.length !== 6) return;
    try {
      const res = await checkServiceability(pin);
      const d = unwrap(res);
      setPinCheck(d);
      if (d.serviceable && d.city) setAddrForm((f) => ({ ...f, city: d.city }));
    } catch {
      setPinCheck({ serviceable: false, pincode: pin });
    }
  };

  const startEditAddress = (a) => {
    setEditingAddrId(a._id);
    setAddrForm({
      fullName: a.fullName || profile?.name || user?.name || '',
      mobile: a.mobile || profile?.phone || user?.phone || '',
      pincode: a.pincode || '',
      flatBuilding: a.flatBuilding || '',
      streetArea: a.streetArea || '',
      landmark: a.landmark || '',
      city: a.city || '',
      state: a.state || '',
      addressType: a.addressType || 'House',
      tag: a.tag || tagFromAddressType(a.addressType || 'House'),
      weekendDelivery: a.weekendDelivery || '',
      deliveryInstructions: a.deliveryInstructions || '',
      isDefault: !!a.isDefault
    });
    setDeliveryPrefsOpen(true);
    setWeekendOpen(!!a.weekendDelivery);
    setInstructionsOpen(!!a.deliveryInstructions);
    setPinCheck(null);
    setErr('');
  };

  const resetAddressForm = () => {
    setEditingAddrId(null);
    setAddrForm({
      ...EMPTY_ADDR(),
      fullName: profile?.name || user?.name || '',
      mobile: profile?.phone || user?.phone || ''
    });
    setPinCheck(null);
  };

  const submitAddress = async (e) => {
    e.preventDefault();
    const {
      fullName,
      mobile,
      flatBuilding,
      streetArea,
      landmark,
      pincode,
      city,
      state
    } = addrForm;
    if (
      !fullName?.trim() ||
      !mobile?.trim() ||
      !flatBuilding?.trim() ||
      !streetArea?.trim() ||
      !landmark?.trim() ||
      !pincode?.trim() ||
      !city?.trim() ||
      !state?.trim()
    ) {
      setErr('All address fields are required');
      return;
    }
    const mob = String(mobile).replace(/\s+/g, '');
    if (!/^[6-9]\d{9}$/.test(mob) && !/^\+91[6-9]\d{9}$/.test(mob)) {
      setErr('Enter a valid 10-digit mobile number');
      return;
    }
    if (!/^\d{6}$/.test(String(pincode).trim())) {
      setErr('Pincode must be 6 digits');
      return;
    }
    const payload = {
      ...addrForm,
      mobile: mob,
      tag: tagFromAddressType(addrForm.addressType)
    };
    setBusy(true);
    setErr('');
    try {
      const res = editingAddrId
        ? await patchCustomerAddress(editingAddrId, payload)
        : await addCustomerAddress(payload);
      setAddresses(unwrap(res));
      resetAddressForm();
      setFlash(tr('saved'));
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  };

  const shareReferral = () => {
    if (!referral) return;
    const text = referral.whatsappText || `Join Japto.in: ${referral.link}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
  };

  const switchLanguage = async (lang) => {
    setLanguage?.(lang);
    try {
      await patchCustomerProfile({ preferredLanguage: lang });
      setFlash(tr('saved'));
    } catch (ex) {
      setErr(ex.message);
    }
  };

  const tabs = Object.entries(ICONS).map(([id, icon]) => ({ id, icon, label: tabLabels[id] }));
  const navigate = (id) => {
    inbox.reset();
    closeMenu();
    setTab(id);
    panelRef.current?.scrollTo(0, 0);
  };

  return (
    <div
      className={`admin-shell panel-shell customer-panel fixed inset-0 z-[61] flex overflow-y-auto overscroll-contain ${panelTheme === 'dark' ? 'admin-dark' : ''}`}
      ref={panelRef}
      role="dialog"
      aria-label={tr('account')}
      aria-modal="true"
      style={panelLookStyle}
      onClickCapture={openPanelDatePicker}
    >
      <button type="button" aria-label="Close menu" className={`admin-backdrop ${mobileNavOpen ? 'is-open' : ''}`} onClick={closeMenu} />
      <aside className={`admin-sidebar ${sidebarCollapsed ? 'is-collapsed' : ''} ${mobileNavOpen ? 'is-open' : ''}`}>
        <div className="admin-sidebar-brand">
          <img src={JAPTO_LOGO_SRC} alt="Japto.in" />
          <div className="admin-sidebar-copy min-w-0">
            <h1>Japto.in</h1>
            <p className="truncate">{profile?.name || user?.name}</p>
          </div>
          <button type="button" className="admin-collapse-icon" aria-label={sidebarCollapsed ? 'Expand menu' : 'Collapse menu'}
            onClick={() => { setBellOpen(false); setSidebarCollapsed((v) => !v); }}>
            <Menu size={18} />
          </button>
        </div>
        <div className="admin-side-notice" ref={noticeRef}>
          <button type="button" className="admin-notice-btn" aria-label={`Notifications, ${unread} unread`} aria-expanded={bellOpen}
            onClick={() => { setBellOpen(!bellOpen); if (!bellOpen) loadNotifications(); }}>
            <Bell size={16} />
            <span className="admin-nav-label">{tabLabels.notifications}</span>
            {unread > 0 && <span className="admin-badge">{unread > 99 ? '99+' : unread}</span>}
          </button>
          {bellOpen && <NotificationBell {...inbox.bell} navigate={() => navigate('notifications')} />}
        </div>
        <nav className="admin-nav" aria-label={tr('account')}>
          {tabs.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" title={label} aria-label={label} aria-current={tab === id ? 'page' : undefined}
              className={`admin-nav-btn ${tab === id ? 'is-active' : ''}`} onClick={() => navigate(id)}>
              <span className="admin-nav-btn-main">
                <Icon size={16} />
                <span className="admin-nav-label">{label}</span>
              </span>
            </button>
          ))}
        </nav>
        <div className="admin-sidebar-foot">
          <button type="button" className="admin-collapse-btn" aria-label="Storefront" onClick={onClose}>
            <Store size={16} /><span className="admin-nav-label">Storefront</span>
          </button>
          <button type="button" className="admin-collapse-btn mt-2" aria-label="Logout" onClick={handleSecureLogout}>
            <LogOut size={16} /><span className="admin-nav-label">Logout</span>
          </button>
        </div>
      </aside>

      <div className="admin-main">
        <header className="admin-topbar">
          <div className="flex items-center gap-2">
            <button type="button" className="admin-icon-btn admin-menu-btn" aria-label="Open menu" aria-expanded={mobileNavOpen}
              onClick={() => setMobileNavOpen(true)}><Menu size={18} /></button>
            <div>
              <p>{tr('account')}</p>
              <h2>{tabLabels[tab]}</h2>
            </div>
          </div>
          <div className="admin-top-actions">
            <button type="button" className="admin-theme-btn" onClick={togglePanelTheme}
              aria-label={panelTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}>
              {panelTheme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
            </button>
            <button type="button" className="admin-icon-btn" aria-label="Refresh" title="Refresh" disabled={busy} onClick={loadTab}>
              <RefreshCw size={16} />
            </button>
            <Btn className="admin-hide-sm" onClick={onClose}>Storefront</Btn>
            <Btn className="admin-hide-sm" variant="primary" onClick={handleSecureLogout}>Logout</Btn>
          </div>
        </header>
        <main className="admin-content" onInvalid={() => notify('Please check the required fields', 'warning')}>
          {tab === 'profile' && <PanelBanner audience="customer" />}
          {!user && <p className="panel-note">{tr('loginPrompt')}</p>}
          {busy && <p className="panel-note">{tr('loading')}</p>}
          {user && (
            <>
              {tab === 'profile' && (
                <div className="grid items-start gap-6 xl:grid-cols-2">
                  <div className="min-w-0 space-y-5">
                    {/* Profile photo */}
                    <section className="min-w-0">
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                        Profile photo
                      </h4>
                      <div className="mt-3 flex flex-wrap items-center gap-4">
                        <div className="h-20 w-20 overflow-hidden rounded-full border border-slate-200 bg-slate-50">
                          {profileForm.avatarUrl ? (
                            <img
                              src={profileForm.avatarUrl}
                              alt="Profile"
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-xs font-medium text-slate-400">
                              No photo
                            </div>
                          )}
                        </div>
                        <div className="min-w-0 space-y-1.5">
                          <p className="text-xs font-semibold text-slate-700">
                            Upload or change profile photo
                          </p>
                          <input
                            type="file"
                            accept="image/*"
                            className="block w-full text-xs"
                            onChange={(e) => onAvatarFile(e.target.files?.[0])}
                          />
                          <UploadLimitHint />
                          {profileForm.avatarUrl ? (
                            <button
                              type="button"
                              className={btnGhost}
                              onClick={async () => {
                                if (!(await askConfirm('Remove photo?', 'Remove your profile photo?', true))) return;
                                try {
                                  const res = await patchCustomerProfile({ avatarUrl: '' });
                                  setProfile(unwrap(res));
                                  setProfileForm((f) => ({ ...f, avatarUrl: '' }));
                                  setFlash('Photo removed');
                                } catch (ex) {
                                  setErr(ex.message);
                                }
                              }}
                            >
                              Remove photo
                            </button>
                          ) : null}
                        </div>
                      </div>
                    </section>

                    {/* Name / Mobile / Email */}
                    <section className="min-w-0">
                      <form onSubmit={saveProfile} className="grid min-w-0">
                        <div>
                          <FormField label="Name *">
                            <input
                              className="w-full" placeholder=" "
                              value={profileForm.name}
                              onChange={(e) =>
                                setProfileForm({ ...profileForm, name: e.target.value })
                              }
                              required
                            />
                          </FormField>
                        </div>

                        <div>
                          <div className="grid gap-2">
                            <FormField label="Mobile number (read only)">
                              <input
                                className="w-full" placeholder=" "
                                value={profile?.phone || user?.phone || ''}
                                readOnly
                                disabled
                              />
                            </FormField>
                            {profile?.phoneVerified || user?.phoneVerified ? (
                              <span className="admin-status-pill w-fit is-approved">
                                OTP verified
                              </span>
                            ) : (
                              <span className="admin-status-pill w-fit is-pending">
                                Not verified
                              </span>
                            )}
                          </div>
                          <p className="mt-1 text-xs text-slate-500">
                            Mobile number cannot be changed here.
                          </p>
                        </div>

                        <div>
                          <FormField label="Email *">
                            <input
                              type="email"
                              className="w-full" placeholder=" "
                              value={profileForm.email}
                              onChange={(e) => {
                                setProfileForm({ ...profileForm, email: e.target.value });
                                setEmailOtpSent(false);
                                setEmailOtp('');
                                setEmailOtpHint('');
                              }}
                              required
                            />
                          </FormField>
                          <div className="mt-1 flex flex-wrap items-center gap-2">
                            {profile?.emailVerified ? (
                              <span className="admin-status-pill w-fit is-approved">
                                Email verified
                              </span>
                            ) : (
                              <span className="admin-status-pill w-fit is-pending">
                                Verification pending
                              </span>
                            )}
                          </div>
                          {emailChanged ? (
                            <div className="mt-2 space-y-2 grid gap-3">
                              <p className="text-xs font-semibold text-sky-900">
                                Email change requires OTP sent to your registered mobile.
                              </p>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={sendEmailChangeOtp}
                                className={btnGhost}
                              >
                                {emailOtpSent ? 'Resend OTP' : 'Send OTP to verify email change'}
                              </button>
                              {emailOtpHint ? (
                                <p className="text-xs font-semibold text-emerald-700">
                                  {emailOtpHint}
                                </p>
                              ) : null}
                              {emailOtpSent ? (
                                <FormField label="OTP *">
                                  <input
                                    className="w-full" placeholder=" "
                                    value={emailOtp}
                                    onChange={(e) => setEmailOtp(e.target.value)}
                                    required
                                  />
                                </FormField>
                              ) : (
                                <p className="text-xs font-semibold text-slate-500">
                                  OTP field appears after Send OTP
                                </p>
                              )}
                            </div>
                          ) : null}
                        </div>

                        <button type="submit" disabled={busy} className={btnPrimary}>
                          Save profile
                        </button>
                      </form>
                    </section>
                  </div>
                  <div className="min-w-0 space-y-5">
                    <section className="min-w-0">
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                        Change password
                      </h4>
                      <form onSubmit={savePassword} className="mt-4 grid min-w-0">
                        <FormField label={tr('currentPassword') + ' *'}>
                          <input
                            type="password"
                            className="w-full" placeholder=" "
                            value={pwForm.currentPassword}
                            onChange={(e) =>
                              setPwForm({ ...pwForm, currentPassword: e.target.value })
                            }
                            required
                            autoComplete="current-password"
                          />
                        </FormField>
                        <FormField label={tr('newPassword') + ' *'}>
                          <input
                            type="password"
                            className="w-full" placeholder=" "
                            value={pwForm.newPassword}
                            onChange={(e) =>
                              setPwForm({ ...pwForm, newPassword: e.target.value })
                            }
                            required
                            minLength={6}
                            autoComplete="new-password"
                          />
                          <PasswordStrengthMeter password={pwForm.newPassword} />
                        </FormField>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={sendPasswordOtp}
                          className={btnGhost}
                        >
                          {pwOtpSent ? 'Resend OTP' : 'Send OTP'}
                        </button>
                        {pwOtpHint ? (
                          <p className="text-xs font-semibold text-emerald-700">{pwOtpHint}</p>
                        ) : null}
                        {pwOtpSent ? (
                          <FormField label="OTP *">
                            <input
                              className="w-full" placeholder=" "
                              value={pwForm.otp}
                              onChange={(e) => setPwForm({ ...pwForm, otp: e.target.value })}
                              required
                            />
                          </FormField>
                        ) : (
                          <p className="text-xs font-semibold text-slate-500">
                            OTP required — field appears after Send OTP. Password cannot change
                            without OTP.
                          </p>
                        )}
                        <button type="submit" disabled={busy || !pwOtpSent} className={btnPrimary}>
                          {tr('changePassword')}
                        </button>
                      </form>
                    </section>

                  {/* Account deletion */}
                    <section className="panel-list-row py-4">
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-red-600">
                        Account deletion request
                      </h4>
                      {profile?.deletionRequested ? (
                        <p className="mt-2 panel-note is-warn text-xs font-semibold text-amber-800">
                          Deletion request pending Admin review
                          {profile.deletionRequestedAt
                            ? ` · ${new Date(profile.deletionRequestedAt).toLocaleString()}`
                            : ''}
                        </p>
                      ) : (
                        <>
                          <p className="mt-1 text-xs text-slate-500">
                            Submit a request to permanently delete your account. Admin reviews before
                            action.
                          </p>
                          <button
                            type="button"
                            disabled={busy}
                            className="mt-3 bg-rose-700 text-white px-3 py-2 hover:bg-rose-800"
                            onClick={handleDeletionRequest}
                          >
                            {tr('deleteAccount')}
                          </button>
                        </>
                      )}
                    </section>

                  {profile?.walletBalance != null && (
                    <p className="text-xs text-slate-500">
                      {tr('balance')}: {fmtRs(profile.walletBalance)}
                    </p>
                  )}
                  </div>
                </div>
              )}

              {tab === 'addresses' && (
                <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
                  <ul className="space-y-3">
                    {addresses.length === 0 && (
                      <li className="rounded-xl border border-dashed border-slate-200 p-4 text-xs text-slate-500">
                        {tr('noData')}
                      </li>
                    )}
                    {addresses.map((a) => (
                      <li
                        key={a._id}
                        className={`panel-list-row py-4 text-sm ${editingAddrId === a._id
                          ? 'border-sky-400 ring-1 ring-sky-200'
                          : 'border-slate-200'
                          }`}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-slate-900">
                            {a.fullName || a.tag || 'Address'}
                          </span>
                          <span className="rounded border border-slate-200 px-1.5 py-0.5 text-xs font-semibold text-slate-600">
                            {a.addressType || a.tag || 'House'}
                          </span>
                          {a.isDefault ? (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-700">
                              {tr('default')}
                            </span>
                          ) : null}
                        </div>
                        {a.mobile ? (
                          <p className="mt-1 text-xs text-slate-500">Phone: {a.mobile}</p>
                        ) : null}
                        <p className="mt-1 text-xs leading-relaxed text-slate-600">
                          {[a.flatBuilding, a.streetArea, a.landmark]
                            .filter(Boolean)
                            .join(', ')}
                          <br />
                          {[a.city, a.state, a.pincode].filter(Boolean).join(', ')}
                        </p>
                        {a.deliveryInstructions ? (
                          <p className="mt-1 text-xs italic text-slate-500">
                            Note: {a.deliveryInstructions}
                          </p>
                        ) : null}
                        <div className="mt-3 flex flex-wrap gap-2">
                          <button
                            type="button"
                            className={btnGhost}
                            onClick={() => {
                              startEditAddress(a);
                              addressRef.current?.scrollIntoView({ block: 'start' });
                            }}
                          >
                            Edit
                          </button>
                          {!a.isDefault && (
                            <button
                              type="button"
                              className={btnGhost}
                              onClick={() => runConfirmed('Default address?', 'Use this address for future orders?', async () => {
                                const res = await patchCustomerAddress(a._id, { isDefault: true });
                                setAddresses(unwrap(res));
                              })}
                            >
                              {tr('default')}
                            </button>
                          )}
                          <button
                            type="button"
                            className={btnGhost}
                            onClick={() => runConfirmed('Remove address?', 'Remove this saved delivery address?', async () => {
                              const res = await deleteCustomerAddress(a._id);
                              setAddresses(unwrap(res));
                              if (editingAddrId === a._id) resetAddressForm();
                            }, true)}
                          >
                            {tr('remove')}
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>

                  <form
                    onSubmit={submitAddress}
                    ref={addressRef} className="grid min-w-0 scroll-mt-28"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-base font-semibold text-slate-900">
                        {editingAddrId ? 'Edit address' : tr('addAddress')}
                      </p>
                      {editingAddrId ? (
                        <button
                          type="button"
                          className="text-xs font-semibold text-sky-700 hover:underline"
                          onClick={resetAddressForm}
                        >
                          Cancel edit
                        </button>
                      ) : null}
                    </div>

                    <div>
                      <FormField label="Full name *">
                        <input
                          id="addr-fullName"
                          className="w-full" placeholder=" "
                          value={addrForm.fullName}
                          onChange={(e) => setAddrForm({ ...addrForm, fullName: e.target.value })}
                          required
                        />
                      </FormField>
                    </div>

                    <div>
                      <FormField label="Mobile number *">
                        <MobileInput
                          id="addr-mobile"
                          value={addrForm.mobile}
                          onChange={(v) => setAddrForm({ ...addrForm, mobile: v })}
                          required
                        />
                      </FormField>
                    </div>

                    <div>
                      <FormField label="PIN code *">
                        <input
                          id="addr-pincode"
                          className="w-full" placeholder=" "
                          value={addrForm.pincode}
                          onChange={(e) =>
                            setAddrForm({
                              ...addrForm,
                              pincode: sanitizeIndianPincode(e.target.value)
                            })
                          }
                          onBlur={onPincodeBlur}
                          required
                          minLength={6}
                          maxLength={6}
                          pattern="[1-9][0-9]{5}"
                          title="6-digit Indian PIN code"
                          inputMode="numeric"
                        />
                      </FormField>
                      <p className="mt-1 text-xs font-semibold text-slate-500">
                        6-digit India Post PIN code
                      </p>
                      {pinCheck && (
                        <p
                          className={`mt-1 text-xs font-semibold ${pinCheck.serviceable ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                        >
                          {pinCheck.serviceable ? tr('serviceable') : tr('notServiceable')}
                          {pinCheck.area ? ` · ${pinCheck.area}` : ''}
                        </p>
                      )}
                    </div>

                    <div>
                      <FormField label="Flat, house or building *">
                        <input
                          id="addr-flat"
                          className="w-full" placeholder=" "
                          value={addrForm.flatBuilding}
                          onChange={(e) =>
                            setAddrForm({ ...addrForm, flatBuilding: e.target.value })
                          }
                          required
                        />
                      </FormField>
                    </div>

                    <div>
                      <FormField label="Area, street or village *">
                        <input
                          id="addr-street"
                          className="w-full" placeholder=" "
                          value={addrForm.streetArea}
                          onChange={(e) =>
                            setAddrForm({ ...addrForm, streetArea: e.target.value })
                          }
                          required
                        />
                      </FormField>
                    </div>

                    <div>
                      <FormField label="Landmark *">
                        <input
                          id="addr-landmark"
                          className="w-full" placeholder=" "
                          value={addrForm.landmark}
                          onChange={(e) => setAddrForm({ ...addrForm, landmark: e.target.value })}
                          required
                        />
                      </FormField>
                      <p className="mt-1 text-xs font-semibold text-slate-500">
                        Example: near Apollo Hospital
                      </p>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
                      <div>
                        <FormField label="Town / city *">
                          <input
                            id="addr-city"
                            className="w-full" placeholder=" "
                            value={addrForm.city}
                            onChange={(e) => setAddrForm({ ...addrForm, city: e.target.value })}
                            required
                          />
                        </FormField>
                      </div>
                      <div>
                        <FormField label="State *">
                          <SearchableSelect
                            options={INDIAN_STATES.map((value) => ({ value, label: value }))}
                            value={addrForm.state}
                            onChange={(state) => setAddrForm((prev) => ({ ...prev, state }))}
                            placeholder="Choose a state"
                            required
                          />
                        </FormField>
                      </div>
                    </div>

                    <div className="border-t border-slate-200 pt-4">
                      <p className="text-sm font-medium text-slate-900">
                        Delivery instructions (optional)
                      </p>
                      <button
                        type="button"
                        className="mt-1 flex items-center gap-1 text-sm font-semibold text-sky-700 hover:underline"
                        onClick={() => setDeliveryPrefsOpen((v) => !v)}
                      >
                        Add preferences, notes, access codes and more
                        <span className="text-xs">{deliveryPrefsOpen ? '▴' : '▾'}</span>
                      </button>

                      {deliveryPrefsOpen && (
                        <div className="mt-3 space-y-3">
                          <div>
                            <p className="mb-2 text-sm text-slate-800">Address Type</p>
                            <div className="flex flex-wrap gap-2">
                              {ADDRESS_TYPES.map((atype) => {
                                const active = addrForm.addressType === atype.id;
                                return (
                                  <button
                                    key={atype.id}
                                    type="button"
                                    onClick={() =>
                                      setAddrForm({
                                        ...addrForm,
                                        addressType: atype.id,
                                        tag: tagFromAddressType(atype.id)
                                      })
                                    }
                                    aria-pressed={active} className={active ? btnPrimary : btnGhost}
                                  >
                                    {atype.id}
                                  </button>
                                );
                              })}
                            </div>
                            <p className="mt-2 text-xs italic text-slate-500">
                              {
                                ADDRESS_TYPES.find((atype) => atype.id === addrForm.addressType)
                                  ?.hint
                              }
                            </p>
                          </div>

                          <div className="overflow-hidden rounded-md border border-slate-300">
                            <button
                              type="button"
                              className="flex w-full items-center justify-between gap-2 px-3 py-3 text-left text-sm text-slate-800 hover:bg-slate-50"
                              onClick={() => setWeekendOpen((v) => !v)}
                            >
                              Can you receive deliveries at this address on weekends?
                              <span className="text-xs text-slate-500">
                                {weekendOpen ? '▴' : '▾'}
                              </span>
                            </button>
                            {weekendOpen && (
                              <div className="space-y-2 border-t border-slate-200 px-3 py-3">
                                {[
                                  { id: 'yes', label: 'Yes, weekends are fine' },
                                  { id: 'no', label: 'No, weekdays only' }
                                ].map((opt) => (
                                  <label
                                    key={opt.id}
                                    className="flex cursor-pointer items-center gap-2 text-sm text-slate-700"
                                  >
                                    <input
                                      type="radio"
                                      name="weekendDelivery"
                                      checked={addrForm.weekendDelivery === opt.id}
                                      onChange={() =>
                                        setAddrForm({
                                          ...addrForm,
                                          weekendDelivery: opt.id
                                        })
                                      }
                                    />
                                    {opt.label}
                                  </label>
                                ))}
                              </div>
                            )}
                          </div>

                          <div className="overflow-hidden rounded-md border border-slate-300">
                            <button
                              type="button"
                              className="flex w-full items-center justify-between gap-2 px-3 py-3 text-left text-sm text-slate-800 hover:bg-slate-50"
                              onClick={() => setInstructionsOpen((v) => !v)}
                            >
                              Do we need additional instructions to deliver to this address?
                              <span className="text-xs text-slate-500">
                                {instructionsOpen ? '▴' : '▾'}
                              </span>
                            </button>
                            {instructionsOpen && (
                              <div className="border-t border-slate-200 px-3 py-3">
                                <FormField label="Delivery instructions">
                                  <textarea
                                    id="addr-instructions"
                                    className="w-full min-h-[88px] resize-y" placeholder=" "
                                    value={addrForm.deliveryInstructions}
                                    onChange={(e) =>
                                      setAddrForm({
                                        ...addrForm,
                                        deliveryInstructions: e.target.value
                                      })
                                    }
                                  />
                                </FormField>
                                <p className="mt-1 text-xs text-slate-500">
                                  Building description, nearby landmark, or other navigation
                                  details.
                                </p>
                                <p className="mt-1 text-xs italic text-slate-500">
                                  Your instructions help us deliver your packages to your
                                  expectations and will be used when possible.
                                </p>
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>

                    <label className="flex items-center gap-2 text-sm text-slate-700">
                      <input
                        type="checkbox"
                        checked={addrForm.isDefault}
                        onChange={(e) =>
                          setAddrForm({ ...addrForm, isDefault: e.target.checked })
                        }
                      />
                      Use as default address
                    </label>

                    <div className="flex flex-wrap gap-2 pt-1">
                      <button type="submit" disabled={busy} className={btnPrimary}>
                        {editingAddrId ? 'Update address' : tr('addAddress')}
                      </button>
                      {editingAddrId ? (
                        <button type="button" className={btnGhost} onClick={resetAddressForm}>
                          Cancel
                        </button>
                      ) : null}
                    </div>
                  </form>
                </div>
              )}

              {tab === 'wishlist' && (
                <ul className="space-y-2">
                  {wishlist.length === 0 && (
                    <li className="text-xs text-slate-500">{tr('noData')}</li>
                  )}
                  {wishlist.map((w) => (
                    <li
                      key={w._id}
                      className="flex flex-wrap items-center justify-between gap-2 panel-list-row py-3 text-xs"
                    >
                      <div>
                        <p className="font-medium text-slate-900">
                          {w.product?.name || 'Product'}
                        </p>
                        <p className="text-slate-500">
                          {w.store?.name || ''} · {fmtRs(w.currentPrice ?? w.priceSnapshot)}
                          {w.outOfStock ? ' · OOS' : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        className={btnGhost}
                        onClick={() => runConfirmed('Remove item?', 'Remove this product from your wishlist?', async () => {
                          await removeWishlist(w.product?._id || w.product);
                          loadTab();
                        }, true)}
                      >
                        {tr('remove')}
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              {tab === 'orders' && (
                <div className="space-y-3">
                  {onOpenOrders && (
                    <button type="button" className={btnGhost} onClick={onOpenOrders}>
                      {tr('openOrders')}
                    </button>
                  )}
                  {orders.length === 0 && (
                    <p className="text-xs text-slate-500">{tr('noData')}</p>
                  )}
                  {orders.map((o) => (
                    <div
                      key={o._id}
                      className="panel-list-row py-3 text-xs"
                    >
                      <div className="flex flex-wrap justify-between gap-2">
                        <span className="font-semibold text-slate-900">#{o.orderNumber}</span>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium capitalize">
                          {o.status}
                        </span>
                      </div>
                      <p className="mt-1 text-slate-600">
                        {o.storeId?.name || 'Store'} · {fmtRs(o.grandTotal)} ·{' '}
                        {new Date(o.createdAt).toLocaleDateString()}
                      </p>
                      {o.cancellationRequest?.status === 'pending' ? (
                        <p className="panel-note is-warn">Cancellation pending Admin approval</p>
                      ) : !['completed', 'cancelled', 'rejected', 'out_for_delivery'].includes(
                        o.status
                      ) && (
                          <div className="mt-2 flex flex-wrap items-end gap-2">
                            <FormField label={tr('reason')} className="flex-1 min-w-[160px]">
                              <input
                                className="w-full" placeholder=" "
                                value={cancelReason[o._id] || ''}
                                onChange={(e) =>
                                  setCancelReason({ ...cancelReason, [o._id]: e.target.value })
                                }
                              />
                            </FormField>
                            <button
                              type="button"
                              className={btnPrimary}
                              onClick={async () => {
                                const reason = cancelReason[o._id];
                                if (!reason?.trim()) return notify('Enter a cancellation reason', 'warning');
                                await runConfirmed('Cancel order?', 'Send this cancellation request?', async () => {
                                  await requestOrderCancel(o._id, reason.trim());
                                  loadTab();
                                }, true);
                              }}
                            >
                              {tr('cancelOrder')}
                            </button>
                          </div>
                        )}
                    </div>
                  ))}
                </div>
              )}

              {tab === 'payments' && (
                <ul className="space-y-2">
                  {payments.length === 0 && (
                    <li className="text-xs text-slate-500">{tr('noData')}</li>
                  )}
                  {payments.map((p) => (
                    <li
                      key={p._id || p.orderNumber}
                      className="panel-list-row py-3 text-xs"
                    >
                      <p className="font-medium">#{p.orderNumber}</p>
                      <p className="text-slate-600">
                        {fmtRs(p.grandTotal)} · {p.paymentMode} · {p.paymentStatus}
                        {p.walletUsed ? ` · wallet ${fmtRs(p.walletUsed)}` : ''}
                      </p>
                    </li>
                  ))}
                </ul>
              )}

              {tab === 'coupons' && (
                <ul className="space-y-2">
                  {coupons.length === 0 && (
                    <li className="text-xs text-slate-500">{tr('noData')}</li>
                  )}
                  {coupons.map((c) => (
                    <li
                      key={c._id || c.code}
                      className="panel-list-row py-3 text-xs"
                    >
                      <p className="font-semibold text-slate-900">{c.code}</p>
                      <p className="text-slate-600">
                        {c.discountType === 'percent'
                          ? `${c.discountValue}% off`
                          : `${fmtRs(c.discountValue)} off`}
                        {c.minOrderValue ? ` · min ${fmtRs(c.minOrderValue)}` : ''}
                      </p>
                    </li>
                  ))}
                </ul>
              )}

              {tab === 'wallet' && (
                <div className="space-y-3 text-xs">
                  <p className="text-lg font-semibold text-slate-900">
                    {tr('balance')}: {fmtRs(wallet.balance)}
                  </p>
                  {wallet.note && <p className="text-slate-500">{wallet.note}</p>}
                  <ul className="space-y-1">
                    {(wallet.ledger || []).map((row) => (
                      <li
                        key={row._id}
                        className="flex justify-between panel-list-row py-2 gap-3"
                      >
                        <span>{row.description || row.type}</span>
                        <span
                          className={
                            Number(row.amount) >= 0 ? 'text-emerald-700' : 'text-red-600'
                          }
                        >
                          {fmtRs(row.amount)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {tab === 'referral' && referral && (
                <div className="max-w-sm space-y-3 text-xs">
                  <p>
                    {tr('referralCode')}:{' '}
                    <span className="font-mono text-base font-semibold">{referral.code}</span>
                  </p>
                  <p className="break-all text-slate-600">{referral.link}</p>
                  <p>
                    {tr('referred')}: <strong>{referral.referredCount ?? 0}</strong>
                  </p>
                  <button type="button" onClick={shareReferral} className={btnPrimary}>
                    {tr('shareWhatsApp')}
                  </button>
                </div>
              )}

              {tab === 'notifications' && inbox.page}

              {tab === 'support' && (
                <div className="space-y-4">
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setBusy(true);
                      try {
                        await createCustomerComplaint(complaintForm);
                        setComplaintForm({ subject: '', message: '', category: 'general' });
                        loadTab();
                        setFlash(tr('saved'));
                      } catch (ex) {
                        setErr(ex.message);
                      } finally {
                        setBusy(false);
                      }
                    }}
                    className="max-w-2xl grid min-w-0"
                  >
                    <p className="text-xs font-semibold">{tr('newComplaint')}</p>
                    <FormField label={tr('subject')}>
                      <input
                        className="w-full" placeholder=" "
                        value={complaintForm.subject}
                        onChange={(e) =>
                          setComplaintForm({ ...complaintForm, subject: e.target.value })
                        }
                      />
                    </FormField>
                    <FormField label={tr('message')}>
                      <textarea
                        className="w-full" placeholder=" "
                        rows={3}
                        value={complaintForm.message}
                        onChange={(e) =>
                          setComplaintForm({ ...complaintForm, message: e.target.value })
                        }
                      />
                    </FormField>
                    <button type="submit" disabled={busy} className={btnPrimary}>
                      {tr('submit')}
                    </button>
                  </form>
                  <ul className="space-y-2 text-xs">
                    {complaints.map((c) => (
                      <li key={c._id} className="panel-list-row py-3">
                        <p className="font-medium">{c.subject}</p>
                        <p className="text-slate-600">{c.message}</p>
                        <p className="mt-1 capitalize text-slate-400">{c.status}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {tab === 'reviews' && (
                <div className="space-y-4">
                  {(() => {
                    const reviewable = [];
                    orders
                      .filter((o) => o.status === 'completed')
                      .forEach((o) => {
                        (o.items || []).forEach((it) => {
                          const pid = it.productId?._id || it.productId;
                          const sid = o.storeId?._id || o.storeId;
                          if (!pid || !sid) return;
                          reviewable.push({
                            key: `${o._id}-${pid}`,
                            orderId: o._id,
                            productId: String(pid),
                            storeId: String(sid),
                            label: `${it.productName || it.name || 'Product'} · ${o.orderNumber || o._id}`
                          });
                        });
                      });
                    return (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!reviewForm.productId || !reviewForm.storeId) {
                        setErr('Pick a purchased product');
                        return;
                      }
                      const rating = Number(reviewForm.rating);
                      if (!(rating >= 1 && rating <= 5)) {
                        setErr('Rating must be 1–5 stars');
                        return;
                      }
                      setBusy(true);
                      try {
                        await submitCustomerReview(reviewForm);
                        setReviewForm({
                          productId: '',
                          storeId: '',
                          orderId: '',
                          rating: 5,
                          comment: '',
                          imageUrl: ''
                        });
                        loadTab();
                        setFlash(
                          language === 'hi'
                            ? 'Review भेजा — Admin approve के बाद storefront पर दिखेगा'
                            : 'Review submitted — visible after Admin approval'
                        );
                      } catch (ex) {
                        setErr(ex.message);
                      } finally {
                        setBusy(false);
                      }
                    }}
                    className="max-w-2xl grid min-w-0 text-xs"
                  >
                    <p className="font-semibold">Submit / edit review (verified purchase only)</p>
                    <FormField label="Purchased product *">
                      <SearchableSelect
                        options={reviewable.map((row) => ({
                          value: [row.orderId, row.productId, row.storeId].join('|'),
                          label: row.label
                        }))}
                        value={reviewForm.productId && reviewForm.storeId
                          ? [reviewForm.orderId, reviewForm.productId, reviewForm.storeId].join('|') : ''}
                        onChange={(value) => {
                          const [orderId, productId, storeId] = value.split('|');
                          setReviewForm((prev) => ({ ...prev, orderId, productId, storeId }));
                        }}
                        placeholder="Select from completed orders…"
                        required
                      />
                    </FormField>
                    <FormField label="Rating (1–5) *">
                      <input
                        className="w-full" placeholder=" "
                        type="number"
                        min={1}
                        max={5}
                        required
                        value={reviewForm.rating}
                        onChange={(e) =>
                          setReviewForm({ ...reviewForm, rating: Number(e.target.value) })
                        }
                      />
                    </FormField>
                    <FormField label="Written review">
                      <textarea
                        className="w-full" placeholder=" "
                        rows={2}
                        value={reviewForm.comment}
                        onChange={(e) =>
                          setReviewForm({ ...reviewForm, comment: e.target.value })
                        }
                      />
                    </FormField>
                    <div>
                      <label htmlFor="customer-review-image">Image (optional)</label>
                      <input
                        id="customer-review-image" type="file"
                        accept="image/*"
                        className="text-xs w-full"
                        disabled={reviewUploading}
                        onChange={async (e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          if (!f) return;
                          setReviewUploading(true);
                          try {
                            const ready = await prepareUploadFile(f);
                            const res = await uploadPublicFile(ready, { folder: 'reviews' });
                            if (res?.url) {
                              setReviewForm((p) => ({ ...p, imageUrl: res.url }));
                            }
                          } catch (ex) {
                            setErr(ex.message || 'Image upload failed');
                          } finally {
                            setReviewUploading(false);
                          }
                        }}
                      />
                      <UploadLimitHint />
                      {reviewForm.imageUrl ? (
                        <img
                          src={reviewForm.imageUrl}
                          alt=""
                          className="mt-1 h-16 w-16 rounded object-cover border"
                        />
                      ) : null}
                    </div>
                    <button type="submit" disabled={busy || reviewUploading} className={btnPrimary}>
                      {busy ? '…' : tr('submit')}
                    </button>
                  </form>
                    );
                  })()}
                  <ul className="space-y-2 text-xs">
                    {reviews.map((r) => (
                      <li key={r._id} className="panel-list-row py-3 space-y-1">
                        <p className="font-medium">{r.productId?.name || 'Product'}</p>
                        <p>
                          ★ {r.rating} ·{' '}
                          <span className="font-semibold uppercase text-xs">
                            {r.approvalStatus}
                          </span>
                        </p>
                        <p className="text-slate-600">{r.comment || '—'}</p>
                        {r.imageUrl ? (
                          <img
                            src={r.imageUrl}
                            alt=""
                            className="h-14 w-14 rounded object-cover border"
                          />
                        ) : null}
                        <button
                          type="button"
                          className="underline font-medium text-indigo-700"
                          onClick={() =>
                            setReviewForm({
                              productId: String(r.productId?._id || r.productId || ''),
                              storeId: String(r.storeId?._id || r.storeId || ''),
                              orderId: String(r.orderId?._id || r.orderId || ''),
                              rating: r.rating || 0,
                              comment: r.comment || '',
                              imageUrl: r.imageUrl || ''
                            })
                          }
                        >
                          Edit (re-submits for Admin approval)
                        </button>
                      </li>
                    ))}
                    {!reviews.length ? (
                      <li className="text-slate-400 font-medium text-center py-6">No reviews yet</li>
                    ) : null}
                  </ul>
                </div>
              )}

              {tab === 'settings' && (
                <div className="max-w-lg space-y-4 text-xs">
                  <div>
                    <p className="mb-2 font-semibold text-slate-900">{tr('language')}</p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        className={
                          language === 'en'
                            ? btnPrimary
                            : btnGhost
                        }
                        onClick={() => switchLanguage('en')}
                      >
                        {tr('english')}
                      </button>
                      <button
                        type="button"
                        className={
                          language === 'hi'
                            ? btnPrimary
                            : btnGhost
                        }
                        onClick={() => switchLanguage('hi')}
                      >
                        {tr('hindi')}
                      </button>
                    </div>
                  </div>
                  <p className="panel-note text-slate-600">{tr('logoutNote')}</p>
                  {settings && (
                    <>
                      {settings.privacyHtml && (
                        <details className="panel-list-row py-3">
                          <summary className="cursor-pointer font-medium">{tr('privacyPolicy')}</summary>
                          <div
                            className="prose prose-sm mt-2 max-w-none text-slate-700"
                            dangerouslySetInnerHTML={{ __html: settings.privacyHtml }}
                          />
                        </details>
                      )}
                      {settings.termsHtml && (
                        <details className="panel-list-row py-3">
                          <summary className="cursor-pointer font-medium">{tr('termsOfUse')}</summary>
                          <div
                            className="prose prose-sm mt-2 max-w-none text-slate-700"
                            dangerouslySetInnerHTML={{ __html: settings.termsHtml }}
                          />
                        </details>
                      )}
                    </>
                  )}
                  <p className="panel-note text-slate-600">
                    Account deletion is managed from the{' '}
                    <button
                      type="button"
                      className="font-medium text-slate-900 underline"
                      onClick={() => navigate('profile')}
                    >
                      Profile
                    </button>{' '}
                    tab.
                  </p>
                  {profile?.deletionRequested ? (
                    <p className="panel-note is-warn font-semibold text-amber-800">
                      Deletion request pending Admin review
                    </p>
                  ) : null}
                </div>
              )}
            </>
          )}
        </main>
      </div>
      {flash && <div role="status" className={`admin-toast is-${flash.tone}`}>{flash.text}</div>}
      {confirmation}
    </div>
  );
}

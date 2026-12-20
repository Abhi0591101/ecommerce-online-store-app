import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { JAPTO_LOGO_SRC, resolveBrandLogo } from '../brandAssets';
import { useAuth } from '../context/AuthContext';
import { getSocket, joinAdminsRoom } from '../services/socket';
import AdminCategoryMaster from '../components/AdminCategoryMaster';
import FormField from '../components/FormField';
import SearchableSelect from '../components/SearchableSelect';
import UnitPackFields from '../components/UnitPackFields';
import PasswordStrengthMeter from '../components/PasswordStrengthMeter';
import UploadLimitHint from '../components/UploadLimitHint';
import ImageUploadTile from '../components/ImageUploadTile';
import MobileInput from '../components/MobileInput';
import ConfirmModal from '../components/ConfirmModal';
import AdminCodDeposits from '../components/AdminCodDeposits';
import AdminEarningPayouts from '../components/AdminEarningPayouts';
import AdminRefundJobs from '../components/AdminRefundJobs';
import PanelBanner from '../components/PanelBanner';
import AdminDashboardView from '../components/AdminDashboardView';
import '../admin-panel.css';
import {
  Building2,
  LayoutDashboard,
  Mail,
  Megaphone,
  Menu,
  Moon,
  Package,
  Settings,
  ShoppingBag,
  Sun,
  Users
} from 'lucide-react';
import BannerFrame from '../components/BannerFrame';
import { externalUrl } from '../utils/externalUrl';
import { ProductReturnSettingsEditor, ReturnSettingsFields } from '../components/ProductReturnSettings';
import {
  ensureAudioUnlockedOnGesture,
  playNotificationChime,
  unlockAudio
} from '../utils/audio';
import {
  bindDigitsInput,
  sanitizeBankAccount,
  sanitizeIfsc,
  sanitizeIndianPincode
} from '../utils/inputSanitize';
import { emptyReturnDraft, returnSettingsPayload } from '../utils/returnPolicyUi';

const onPincodeInput = bindDigitsInput(6, sanitizeIndianPincode);
import {
  createAdminBanner,
  createAdminCity,
  createAdminFranchise,
  createAdminCoupon,
  createProduct,
  deleteAdminBanner,
  deleteAdminCoupon,
  deleteProduct,
  downloadAdminReportCsv,
  getAdminBanners,
  getAdminCities,
  getAdminCommission,
  getAdminComplaints,
  getAdminCustomer,
  getAdminCustomers,
  getAdminDashboard,
  getAdminDeliveryCharges,
  getAdminDeliveryPartners,
  getAdminEmailQueue,
  getAdminEmailSettings,
  getAdminFranchises,
  getAdminAlerts,
  getAdminNotifications,
  getAdminOrders,
  getAdminPayments,
  getAdminProducts,
  getAdminReports,
  getAdminSeller,
  getAdminSellers,
  getAdminSettings,
  getAdminTax,
  getAdminCoupons,
  getAdminProductReviews,
  patchAdminProductReview,
  markAdminAlertRead,
  markAllAdminAlertsRead,
  patchAdminEmailSettings,
  processAdminEmailQueue,
  sendAdminTestEmail,
  getCategoryTree,
  getPendingProducts,
  markCommissionPaid,
  patchAdminCommissionConfig,
  patchAdminCustomer,
  patchAdminDeliveryPartner,
  patchAdminFranchise,
  patchAdminOrder,
  patchAdminSeller,
  patchAdminSettings,
  patchAdminBanner,
  patchAdminCity,
  patchAdminCoupon,
  patchAdminTax,
  patchProductApproval,
  replyAdminComplaint,
  saveAdminDeliveryCharges,
  sendAdminNotification,
  updateProduct,
  uploadPublicFile
} from '../services/api';
import { prepareUploadFile } from '../utils/imageCompress';

/** Grouped main menu → submenu pages (one job per page) */
const NAV_GROUPS = [
  {
    id: 'home',
    label: 'Overview',
    items: [{ id: 'dashboard', label: 'Dashboard' }]
  },
  {
    id: 'users',
    label: 'Users',
    items: [
      { id: 'customers', label: 'Customers' },
      { id: 'sellers', label: 'Sellers' },
      { id: 'delivery', label: 'Delivery partners' }
    ]
  },
  {
    id: 'catalog',
    label: 'Catalog',
    items: [
      { id: 'products', label: 'All products' },
      { id: 'products_pending', label: 'Pending approvals' },
      { id: 'products_create', label: 'Add product' },
      { id: 'categories_ops', label: 'Category Master' }
    ]
  },
  {
    id: 'commerce',
    label: 'Orders & finance',
    items: [
      { id: 'orders', label: 'Orders' },
      { id: 'payments', label: 'Payments' },
      { id: 'refunds', label: 'Refunds' },
      { id: 'cod_deposits', label: 'COD deposits' },
      { id: 'earning_payouts', label: 'Earnings payouts' },
      { id: 'commission', label: 'Commission' },
      { id: 'reports', label: 'Reports' },
      { id: 'complaints', label: 'Complaints' },
      { id: 'reviews', label: 'Product reviews' }
    ]
  },
  {
    id: 'franchise',
    label: 'Franchise',
    items: [
      { id: 'franchises', label: 'All franchises', badge: 'franchiseApps' },
      { id: 'franchises_pins', label: 'PIN approvals', badge: 'pins' },
      { id: 'franchises_create', label: 'Add franchise' }
    ]
  },
  {
    id: 'marketing',
    label: 'Marketing',
    items: [
      { id: 'coupons', label: 'Coupons' },
      { id: 'banners', label: 'Banners' },
      { id: 'notifications', label: 'Notifications' }
    ]
  },
  {
    id: 'email',
    label: 'Email',
    items: [
      { id: 'email_smtp', label: 'SMTP setup' },
      { id: 'email_template_applicant', label: 'Applicant template' },
      { id: 'email_template_admin', label: 'Admin alert template' },
      { id: 'email_queue', label: 'Queue & send' }
    ]
  },
  {
    id: 'platform',
    label: 'Platform',
    items: [
      { id: 'settings', label: 'Site settings' },
      { id: 'appearance', label: 'Look & feel' },
      { id: 'cities', label: 'Cities' },
      { id: 'delivery_charges', label: 'Delivery charges' },
      { id: 'tax', label: 'Tax / GST' }
    ]
  }
];

const ALL_NAV_ITEMS = NAV_GROUPS.flatMap((g) =>
  g.items.map((item) => ({ ...item, groupId: g.id, groupLabel: g.label }))
);
const normalizeTabId = (id) => {
  if (id === 'email') return 'email_smtp';
  return id;
};
const findNavItem = (id) => ALL_NAV_ITEMS.find((i) => i.id === normalizeTabId(id));
const groupIdForTab = (tabId) => findNavItem(tabId)?.groupId || 'home';
const isEmailTab = (id) =>
  id === 'email' ||
  id === 'email_smtp' ||
  id === 'email_template_applicant' ||
  id === 'email_template_admin' ||
  id === 'email_queue';

const ORDER_STATUSES = [
  'placed',
  'accepted',
  'packing',
  'ready_for_pickup',
  'out_for_delivery',
  'completed',
  'cancelled',
  'rejected'
];

const REPORT_TYPES = ['sales', 'order', 'payment', 'commission', 'seller', 'city', 'franchise', 'delivery', 'gst'];

const fileToDataUrl = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const pickData = (res) => res?.data ?? res;

function Btn({ children, onClick, variant = 'default', className = '', disabled, type = 'button' }) {
  const base =
    'px-3 py-2 rounded-lg text-[length:calc(var(--admin-font,14px)-1px)] font-semibold border transition disabled:opacity-40 disabled:cursor-not-allowed disabled:pointer-events-none';
  const styles =
    variant === 'primary'
      ? 'admin-btn-primary bg-slate-900 text-white border-slate-900'
      : variant === 'danger'
        ? 'bg-rose-600 text-white border-rose-700 hover:bg-rose-700'
        : variant === 'ok'
          ? 'bg-emerald-600 text-white border-emerald-700 hover:bg-emerald-700'
          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50';
  return (
    <button type={type} disabled={disabled} onClick={onClick} className={`${base} ${styles} ${className}`}>
      {children}
    </button>
  );
}

/**
 * Clear Approve + Reject buttons with confirm popups.
 * - Approved → Approve disabled, Reject still active
 * - Rejected → Reject disabled, Approve active
 * - Status label shown beside buttons
 * Keeps optimistic local status so buttons update even if parent detail state is stale.
 */
function ApproveRejectControls({
  status,
  onApprove,
  onReject,
  approveLabel = 'Approve',
  rejectLabel = 'Reject',
  entityName = 'this item',
  className = '',
  stopPropagation = false
}) {
  const [dialog, setDialog] = useState(null); // 'approve' | 'reject' | null
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [localStatus, setLocalStatus] = useState(status);

  useEffect(() => {
    setLocalStatus(status);
  }, [status]);

  const normalized = String(localStatus || status || 'pending').toLowerCase();
  const isApproved = normalized === 'approved';
  const isRejected = normalized === 'rejected';
  const statusText = isApproved ? 'Approved' : isRejected ? 'Rejected' : 'Pending';
  const statusCls = isApproved
    ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
    : isRejected
      ? 'bg-rose-100 text-rose-800 border-rose-200'
      : 'bg-amber-100 text-amber-900 border-amber-200';

  const close = () => {
    setDialog(null);
    setReason('');
  };

  const runApprove = async () => {
    setBusy(true);
    try {
      await onApprove?.();
      setLocalStatus('approved');
      close();
    } catch {
      /* parent notifies; keep dialog open */
    } finally {
      setBusy(false);
    }
  };

  const runReject = async () => {
    const note = reason.trim();
    if (!note) return;
    setBusy(true);
    try {
      await onReject?.(note);
      setLocalStatus('rejected');
      close();
    } catch {
      /* parent notifies; keep dialog open */
    } finally {
      setBusy(false);
    }
  };

  return (
    <span
      className={`inline-flex flex-wrap items-center gap-2 ${className}`}
      onClick={stopPropagation ? (e) => e.stopPropagation() : undefined}
    >
      <Btn
        variant="ok"
        disabled={busy || isApproved}
        title={isApproved ? 'Already approved' : approveLabel}
        onClick={() => {
          if (busy || isApproved) return;
          setDialog('approve');
        }}
        className={isApproved ? 'grayscale' : ''}
      >
        {approveLabel}
      </Btn>
      <Btn
        variant="danger"
        disabled={busy || isRejected}
        title={isRejected ? 'Already rejected' : rejectLabel}
        onClick={() => {
          if (busy || isRejected) return;
          setReason('');
          setDialog('reject');
        }}
        className={isRejected ? 'grayscale' : ''}
      >
        {rejectLabel}
      </Btn>
      <span
        className={`text-[10px] font-black uppercase tracking-wide px-2 py-1 rounded-md border ${statusCls}`}
      >
        {statusText}
      </span>

      {dialog === 'approve' ? (
        <div
          className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-slate-900/45"
          onClick={close}
          role="presentation"
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white border border-slate-200 shadow-xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <div>
              <h3 className="font-black text-slate-900 text-sm">Confirm approval</h3>
              <p className="mt-1.5 text-xs font-semibold text-slate-600 leading-relaxed">
                Do you really want to approve {entityName}?
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <Btn type="button" disabled={busy} onClick={close}>
                Cancel
              </Btn>
              <Btn type="button" variant="ok" disabled={busy} onClick={runApprove}>
                {busy ? 'Please wait…' : 'OK'}
              </Btn>
            </div>
          </div>
        </div>
      ) : null}

      {dialog === 'reject' ? (
        <div
          className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-slate-900/45"
          onClick={close}
          role="presentation"
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white border border-slate-200 shadow-xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <div>
              <h3 className="font-black text-slate-900 text-sm">Confirm rejection</h3>
              <p className="mt-1.5 text-xs font-semibold text-slate-600 leading-relaxed">
                Please write the reason for rejecting {entityName}.
              </p>
            </div>
            <textarea
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 min-h-[88px] focus:outline-none focus:ring-2 focus:ring-rose-500"
              placeholder="Rejection reason *"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              autoFocus
            />
            <div className="flex justify-end gap-2">
              <Btn type="button" disabled={busy} onClick={close}>
                Cancel
              </Btn>
              <Btn
                type="button"
                variant="danger"
                disabled={busy || !reason.trim()}
                onClick={runReject}
              >
                {busy ? 'Please wait…' : 'OK'}
              </Btn>
            </div>
          </div>
        </div>
      ) : null}
    </span>
  );
}

/** Admin Add Franchise — exact same fields as public Franchise registration; auto-approved */
function AdminCreateFranchiseForm({ notify, goTo, createAdminFranchise: createFn }) {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);

  return (
    <div className="space-y-4 max-w-3xl">
      <p className="text-xs font-semibold text-slate-600">
        Same form as public Franchise registration. Whatever Admin creates here is auto-approved.
      </p>
      <form
        className="grid sm:grid-cols-2 gap-3 p-4 rounded-xl border border-slate-200 bg-white"
        onSubmit={async (e) => {
          e.preventDefault();
          const fd = new FormData(e.target);
          const pw = String(fd.get('password') || password || '');
          if (pw.length < 6) {
            notify('Password required (min 6 characters)');
            return;
          }
          setBusy(true);
          try {
            await createFn({
              ownerName: fd.get('ownerName'),
              phone: fd.get('phone'),
              email: fd.get('email'),
              password: pw,
              city: fd.get('city'),
              pincode: fd.get('pincode'),
              state: fd.get('state'),
              houseNo: fd.get('houseNo'),
              streetArea: fd.get('streetArea'),
              businessExperience: fd.get('businessExperience'),
              message: fd.get('message'),
              promoter1Name: fd.get('promoter1Name'),
              promoter1Phone: fd.get('promoter1Phone'),
              promoter2Name: fd.get('promoter2Name'),
              promoter2Phone: fd.get('promoter2Phone'),
              name: fd.get('ownerName') ? `${fd.get('ownerName')} Franchise` : undefined,
              status: 'approved'
            });
            notify('Franchise created (approved)');
            e.target.reset();
            setPassword('');
            goTo('franchises');
          } catch (err) {
            notify(err.message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <FormField label="Applicant name *">
          <input name="ownerName" className={inputCls} required />
        </FormField>
        <FormField label="Mobile *">
          <MobileInput name="phone" required />
        </FormField>
        <FormField label="Email * (confirmation यहीं जाएगा)">
          <input name="email" type="email" inputMode="email" className={inputCls} required autoComplete="email" />
        </FormField>
        <FormField label="Create password * (OTP या password से login)" className="sm:col-span-2">
          <div className="relative">
            <input
              name="password"
              type={showPassword ? 'text' : 'password'}
              className={`${inputCls} pr-14`}
              required
              minLength={6}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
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
        </FormField>
        <FormField label="City *">
          <input name="city" className={inputCls} required />
        </FormField>
        <FormField label="PIN code *">
          <input
            name="pincode"
            type="text"
            inputMode="numeric"
            pattern="[1-9][0-9]{5}"
            title="6-digit Indian PIN code"
            className={inputCls}
            required
            maxLength={6}
            onInput={onPincodeInput}
          />
        </FormField>
        <FormField label="Business experience *">
          <select name="businessExperience" className={inputCls} defaultValue="new" required>
            <option value="experienced">अनुभव है</option>
            <option value="new">नया व्यवसाय</option>
          </select>
        </FormField>
        <FormField label="House / building">
          <input name="houseNo" className={inputCls} />
        </FormField>
        <FormField label="Street / area">
          <input name="streetArea" className={inputCls} />
        </FormField>
        <FormField label="State">
          <input name="state" className={inputCls} defaultValue="UP" />
        </FormField>
        <FormField label="Message" className="sm:col-span-2">
          <textarea name="message" className={inputCls} rows={2} />
        </FormField>
        <FormField label="Promoter 1 name">
          <input name="promoter1Name" className={inputCls} />
        </FormField>
        <FormField label="Promoter 1 mobile">
          <MobileInput name="promoter1Phone" />
        </FormField>
        <FormField label="Promoter 2 name">
          <input name="promoter2Name" className={inputCls} />
        </FormField>
        <FormField label="Promoter 2 mobile">
          <MobileInput name="promoter2Phone" />
        </FormField>

        <div className="sm:col-span-2 flex gap-2">
          <Btn type="submit" variant="primary" disabled={busy}>
            {busy ? 'Creating…' : 'Create franchise'}
          </Btn>
          <Btn type="button" onClick={() => goTo('franchises')}>
            Cancel
          </Btn>
        </div>
      </form>
    </div>
  );
}

/** Shared on/off switcher — use everywhere instead of Toggle / Activate text buttons */
function OnOffSwitch({ checked, onChange, disabled, title }) {
  const on = !!checked;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      disabled={disabled}
      title={title || (on ? 'On' : 'Off')}
      onClick={(e) => {
        e.stopPropagation();
        if (disabled) return;
        onChange?.(!on);
      }}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 disabled:opacity-40 ${on ? 'bg-emerald-500 border-emerald-600' : 'bg-slate-300 border-slate-400'
        }`}
    >
      <span
        className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-[18px]' : 'translate-x-[3px]'
          }`}
      />
    </button>
  );
}

function PanelTable({ cols, rows, onRowClick }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="w-full text-left text-xs">
        <thead className="bg-slate-50 border-b border-slate-200">
          <tr>
            {cols.map((c) => (
              <th key={c.key || c} className="px-3 py-2 font-black text-slate-700 whitespace-nowrap">
                {typeof c === 'string' ? c : (c.label ?? '')}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {!rows?.length ? (
            <tr>
              <td colSpan={cols.length} className="px-3 py-6 text-center text-slate-400 font-bold">
                No records
              </td>
            </tr>
          ) : (
            rows.map((row, i) => (
              <tr
                key={row._id || row.id || i}
                onClick={() => onRowClick?.(row)}
                className={`border-b border-slate-100 ${onRowClick ? 'cursor-pointer hover:bg-slate-50' : ''}`}
              >
                {cols.map((c) => (
                  <td key={c.key} className="px-3 py-2 text-slate-700 font-semibold whitespace-nowrap">
                    {c.render ? c.render(row) : row[c.key]}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

const inputCls =
  'w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-800 bg-white';

/** Uploaded files may be /api/media/...pdf — not only data:application/pdf */
const isPdfAttachment = (url) => {
  const s = String(url || '').trim().toLowerCase();
  if (!s) return false;
  if (s.startsWith('data:application/pdf')) return true;
  const pathOnly = s.split('?')[0].split('#')[0];
  return pathOnly.endsWith('.pdf');
};

/** Relative /api/media paths must become absolute so phone “Open” works */
const resolveAttachmentUrl = (url) => {
  const raw = String(url || '').trim();
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw) || raw.startsWith('data:')) return raw;
  if (raw.startsWith('/')) {
    const origin =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : '';
    return origin ? `${origin}${raw}` : raw;
  }
  return raw;
};

export default function AdminPanel({ onNavigateCustomer, onLogout }) {
  const { user } = useAuth();
  const [tab, setTab] = useState(() => {
    try {
      const saved = normalizeTabId(sessionStorage.getItem('japto_admin_tab') || 'dashboard');
      return findNavItem(saved) ? saved : 'dashboard';
    } catch {
      return 'dashboard';
    }
  });
  const [adminTheme, setAdminTheme] = useState(() => {
    try {
      return localStorage.getItem('japto_admin_theme') === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [adminAccent, setAdminAccent] = useState(() => {
    try {
      return localStorage.getItem('japto_admin_accent') || '#6d4aff';
    } catch {
      return '#6d4aff';
    }
  });
  const [adminFont, setAdminFont] = useState(() => {
    try {
      const saved = localStorage.getItem('japto_admin_font');
      return saved === 'small' || saved === 'large' ? saved : 'medium';
    } catch {
      return 'medium';
    }
  });
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState(() => {
    const g = groupIdForTab(
      (() => {
        try {
          return normalizeTabId(sessionStorage.getItem('japto_admin_tab') || 'dashboard');
        } catch {
          return 'dashboard';
        }
      })()
    );
    return { [g]: true };
  });

  useEffect(() => {
    try {
      sessionStorage.setItem('japto_admin_tab', tab);
    } catch {
      /* ignore */
    }
    const g = groupIdForTab(tab);
    setOpenGroups((prev) => (prev[g] ? prev : { ...prev, [g]: true }));
  }, [tab]);

  const goTo = (id) => {
    setFranchiseDetail(null);
    setCustomerDetail(null);
    setSellerDetail(null);
    setRiderDetail(null);
    setOrderDetail(null);
    setTab(id);
    setMobileNavOpen(false);
    setBellOpen(false);
  };

  const saveAdminLook = (next) => {
    try {
      if (next.theme) localStorage.setItem('japto_admin_theme', next.theme);
      if (next.accent) localStorage.setItem('japto_admin_accent', next.accent);
      if (next.font) localStorage.setItem('japto_admin_font', next.font);
    } catch {
      /* ignore */
    }
  };

  const toggleAdminTheme = () => {
    setAdminTheme((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      saveAdminLook({ theme: next });
      return next;
    });
  };

  const toggleGroup = (groupId) => {
    setOpenGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  const activeNav = findNavItem(tab);
  const [flash, setFlash] = useState('');
  const [loading, setLoading] = useState(true);
  const [confirmState, setConfirmState] = useState(null);
  const [payoutFocus, setPayoutFocus] = useState(null);

  const openEarnings = (party) => {
    setPayoutFocus(party);
    setFranchiseDetail(null);
    setCustomerDetail(null);
    setSellerDetail(null);
    setRiderDetail(null);
    setOrderDetail(null);
    setTab('earning_payouts');
  };

  const askConfirm = useCallback((message, title = 'Confirm delete', options = {}) => {
    return new Promise((resolve) => {
      setConfirmState({ title, message, resolve, ...options });
    });
  }, []);

  const closeConfirm = (yes) => {
    confirmState?.resolve?.(!!yes);
    setConfirmState(null);
  };

  const [dashboard, setDashboard] = useState(null);
  const [customers, setCustomers] = useState([]);
  const [customerDetail, setCustomerDetail] = useState(null);
  const [sellers, setSellers] = useState([]);
  const [sellerFilter, setSellerFilter] = useState('');
  const [sellerDetail, setSellerDetail] = useState(null);
  const [attachmentPreview, setAttachmentPreview] = useState(null); // { url, title }
  const [riders, setRiders] = useState([]);
  const [riderDetail, setRiderDetail] = useState(null);
  const [franchises, setFranchises] = useState([]);
  const [franchiseDetail, setFranchiseDetail] = useState(null);
  const [products, setProducts] = useState([]);
  const [pendingProducts, setPendingProducts] = useState([]);
  const [productDetail, setProductDetail] = useState(null); // approved/catalogue product full view
  const [productFilter, setProductFilter] = useState({
    q: '',
    approvalStatus: '',
    isActive: '',
    sellerId: ''
  });
  const [productSearchInput, setProductSearchInput] = useState('');
  const [productSearching, setProductSearching] = useState(false);
  const productSearchSeq = useRef(0);
  const productsSearchReady = useRef(false);
  const [orders, setOrders] = useState([]);
  const [orderDetail, setOrderDetail] = useState(null);
  const [orderFilter, setOrderFilter] = useState({ status: '', paymentMode: '' });
  const [payments, setPayments] = useState([]);
  const [paymentFilter, setPaymentFilter] = useState({ paymentMode: '', paymentStatus: '', refundStatus: '' });
  const [commission, setCommission] = useState(null);
  const [commissionPct, setCommissionPct] = useState('');
  const [franchiseCommissionPct, setFranchiseCommissionPct] = useState('');
  const [sellerRegistrationFee, setSellerRegistrationFee] = useState('');
  const [franchiseRegistrationFee, setFranchiseRegistrationFee] = useState('');
  const [franchiseFeeMin, setFranchiseFeeMin] = useState('');
  const [franchiseFeeMax, setFranchiseFeeMax] = useState('');
  const [reports, setReports] = useState({ type: 'sales', range: 'monthly', rows: [] });
  const [complaints, setComplaints] = useState([]);
  const [complaintFilter, setComplaintFilter] = useState({ source: '', status: '' });
  /** Admin review drawer for seller support requests (approve/reject + note) */
  const [supportReview, setSupportReview] = useState(null);
  const [complaintDetail, setComplaintDetail] = useState(null);
  const [complaintNote, setComplaintNote] = useState('');
  const [complaintBusy, setComplaintBusy] = useState(false);
  const [settings, setSettings] = useState(null);
  const [emailSettings, setEmailSettings] = useState(null);
  const [emailQueueStats, setEmailQueueStats] = useState(null);
  const [emailQueueRows, setEmailQueueRows] = useState([]);
  const [emailForm, setEmailForm] = useState(null);
  const [coupons, setCoupons] = useState([]);
  const [productReviews, setProductReviews] = useState([]);
  const [reviewFilter, setReviewFilter] = useState('pending');
  const [banners, setBanners] = useState([]);
  const [bannerImageUrl, setBannerImageUrl] = useState('');
  const [bannerPreview, setBannerPreview] = useState('');
  const [bannerUploading, setBannerUploading] = useState(false);
  const [bannerDragOver, setBannerDragOver] = useState(false);
  const [bannerLook, setBannerLook] = useState(null);
  const bannerFileRef = useRef(null);
  const [notifications, setNotifications] = useState([]);
  const [noticeFiles, setNoticeFiles] = useState([]);
  const [noticeUploading, setNoticeUploading] = useState(false);
  const [cities, setCities] = useState([]);
  const [pendingPinCount, setPendingPinCount] = useState(0);
  const [adminBadges, setAdminBadges] = useState({
    unreadAlerts: 0,
    franchisePendingApps: 0,
    franchisePendingBank: 0,
    franchisePendingPins: 0,
    franchiseTotal: 0,
    pendingSellers: 0,
    pendingRiders: 0,
    pendingProducts: 0
  });
  const [inboxAlerts, setInboxAlerts] = useState([]);
  const [bellOpen, setBellOpen] = useState(false);
  const noticeRef = useRef(null);
  const shellRef = useRef(null);
  useEffect(() => {
    if (!bellOpen) return undefined;
    const onDown = (event) => {
      if (noticeRef.current && !noticeRef.current.contains(event.target)) setBellOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [bellOpen]);
  useEffect(() => {
    const root = shellRef.current;
    if (!root) return;
    root.querySelectorAll('label input, label textarea').forEach((el) => {
      const type = String(el.getAttribute('type') || 'text').toLowerCase();
      if (['checkbox', 'radio', 'file', 'color', 'hidden', 'date', 'datetime-local', 'month', 'time'].includes(type)) return;
      if (!el.getAttribute('placeholder')) el.setAttribute('placeholder', ' ');
    });
  }, [tab, loading, adminTheme]);
  const unreadAlertsRef = useRef(0);
  const inboxPrimedRef = useRef(false);
  const inboxRequestRef = useRef(0);
  const [deliveryRules, setDeliveryRules] = useState([]);
  const [taxInfo, setTaxInfo] = useState(null);
  const [categoryTree, setCategoryTree] = useState([]);
  const [prodCatId, setProdCatId] = useState('');
  const [prodSubId, setProdSubId] = useState('');
  const [prodPhotos, setProdPhotos] = useState([]);
  const [returnDraft, setReturnDraft] = useState(emptyReturnDraft);
  const [prodPhotosUploading, setProdPhotosUploading] = useState(false);

  const notify = (msg) => {
    setFlash(msg);
    setTimeout(() => setFlash(''), 2800);
  };

  const loadAdminInbox = useCallback(async () => {
    const requestId = ++inboxRequestRef.current;
    try {
      const res = await getAdminAlerts();
      if (requestId !== inboxRequestRef.current) return;
      const rows = pickData(res) || [];
      const unread = Number(res?.unread ?? rows.filter((a) => !a.read).length);
      const badges = res?.badges || {};
      setInboxAlerts(rows);
      setAdminBadges((prev) => ({
        ...prev,
        ...badges,
        unreadAlerts: unread,
        franchisePendingPins: badges.franchisePendingPins ?? prev.franchisePendingPins
      }));
      if (badges.franchisePendingPins != null) {
        setPendingPinCount(Number(badges.franchisePendingPins) || 0);
      }
      if (inboxPrimedRef.current && unread > unreadAlertsRef.current) {
        playNotificationChime();
      }
      inboxPrimedRef.current = true;
      unreadAlertsRef.current = unread;
    } catch {
      /* ignore poll errors */
    }
  }, []);

  useEffect(() => {
    const cleanup = ensureAudioUnlockedOnGesture();
    loadAdminInbox();
    const t = setInterval(loadAdminInbox, 20000);
    return () => {
      cleanup();
      clearInterval(t);
    };
  }, [loadAdminInbox]);

  // getCategoryTree returns nested mains with `.subcategories`
  const mainCategories = useMemo(() => categoryTree || [], [categoryTree]);
  const subForMain = useMemo(() => {
    const main = mainCategories.find((c) => String(c._id) === String(prodCatId));
    return main?.subcategories || [];
  }, [mainCategories, prodCatId]);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      if (tab === 'dashboard') {
        const [r, citiesRes] = await Promise.all([getAdminDashboard(), getAdminCities()]);
        setDashboard(pickData(r));
        const rows = pickData(citiesRes) || [];
        setCities(rows);
        setPendingPinCount(
          Number(
            citiesRes?.pendingFranchisePins ??
            rows.filter((c) => c.franchiseId && c.pinCodeStatus === 'pending').length
          )
        );
      } else if (tab === 'customers') {
        const r = await getAdminCustomers();
        setCustomers(pickData(r) || []);
        setCustomerDetail(null);
      } else if (tab === 'sellers') {
        const r = await getAdminSellers(sellerFilter ? { status: sellerFilter } : {});
        setSellers(pickData(r) || []);
        // Keep open seller detail in sync via loadSeller — do not wipe it here
      } else if (tab === 'delivery') {
        const r = await getAdminDeliveryPartners();
        const rows = pickData(r) || [];
        setRiders(rows);
        setRiderDetail((prev) => {
          if (!prev?._id) return null;
          return rows.find((x) => String(x._id) === String(prev._id)) || prev;
        });
      } else if (tab === 'franchises' || tab === 'franchises_pins' || tab === 'franchises_create') {
        const [r, citiesRes] = await Promise.all([getAdminFranchises(), getAdminCities()]);
        const rows = pickData(r) || [];
        setFranchises(rows);
        if (tab !== 'franchises') {
          setFranchiseDetail(null);
        } else {
          setFranchiseDetail((prev) => {
            if (!prev?._id) return prev;
            const next = rows.find((x) => String(x._id) === String(prev._id));
            return next || prev;
          });
        }
        setCities(pickData(citiesRes) || []);
        setPendingPinCount(
          Number(
            citiesRes?.pendingFranchisePins ??
            (pickData(citiesRes) || []).filter(
              (c) => c.franchiseId && c.pinCodeStatus === 'pending'
            ).length
          )
        );
      } else if (tab === 'products' || tab === 'products_pending' || tab === 'products_create') {
        const params = {};
        if (productFilter.q) params.q = productFilter.q;
        if (productFilter.approvalStatus) params.approvalStatus = productFilter.approvalStatus;
        if (productFilter.isActive) params.isActive = productFilter.isActive;
        if (productFilter.sellerId) params.sellerId = productFilter.sellerId;
        const [all, pending, tree, sellerRows] = await Promise.all([
          getAdminProducts(params),
          getPendingProducts(),
          getCategoryTree(true),
          getAdminSellers({})
        ]);
        setProducts(pickData(all) || []);
        setPendingProducts(pickData(pending) || []);
        setCategoryTree(pickData(tree) || []);
        setSellers(pickData(sellerRows) || []);
      } else if (tab === 'orders') {
        const r = await getAdminOrders(orderFilter);
        setOrders(pickData(r) || []);
        setOrderDetail(null);
      } else if (tab === 'payments') {
        const r = await getAdminPayments(paymentFilter);
        setPayments(pickData(r) || []);
      } else if (tab === 'commission') {
        const r = await getAdminCommission();
        const d = pickData(r);
        setCommission(d);
        setCommissionPct(String(d?.config?.sellerCommissionPct ?? ''));
        setFranchiseCommissionPct(String(d?.config?.franchiseDeliveryCommissionPct ?? ''));
        setSellerRegistrationFee(String(d?.config?.sellerRegistrationFee ?? ''));
        setFranchiseRegistrationFee(String(d?.config?.franchiseRegistrationFee ?? ''));
        setFranchiseFeeMin(String(d?.config?.franchiseFeeMin ?? ''));
        setFranchiseFeeMax(String(d?.config?.franchiseFeeMax ?? ''));
      } else if (tab === 'reports') {
        const r = await getAdminReports({ type: reports.type, range: reports.range });
        const d = pickData(r);
        setReports((prev) => ({ ...prev, rows: d?.rows || [], cod: d?.cod || null }));
      } else if (tab === 'complaints') {
        const r = await getAdminComplaints(complaintFilter);
        setComplaints(pickData(r) || []);
      } else if (tab === 'settings') {
        const r = await getAdminSettings();
        setSettings(pickData(r));
      } else if (isEmailTab(tab)) {
        const [cfg, q] = await Promise.all([getAdminEmailSettings(), getAdminEmailQueue()]);
        const d = pickData(cfg);
        setEmailSettings(d);
        setEmailQueueStats(cfg?.queue || null);
        setEmailForm({
          smtpProvider:
            d?.smtpProvider ||
            (d?.smtpHost === 'smtp.gmail.com' ? 'gmail' : 'custom'),
          adminEmail: d?.adminEmail || 'admin@japto.in',
          smtpHost: d?.smtpHost || 'mail.japto.in',
          smtpPort: d?.smtpPort ?? 465,
          smtpUser: d?.smtpUser || 'admin@japto.in',
          smtpPass: '',
          smtpFrom: d?.smtpFrom || 'Japto.in <admin@japto.in>',
          smtpSecure: d?.smtpSecure !== undefined ? !!d.smtpSecure : true,
          testTo: '',
          testSending: false,
          testResult: null,
          applicantSubject: d?.templates?.franchiseApplicant?.subject || '',
          applicantHtml: d?.templates?.franchiseApplicant?.html || '',
          adminSubject: d?.templates?.franchiseAdmin?.subject || '',
          adminHtml: d?.templates?.franchiseAdmin?.html || ''
        });
        setEmailQueueRows(pickData(q) || []);
      } else if (tab === 'coupons') {
        const r = await getAdminCoupons();
        setCoupons(pickData(r) || []);
      } else if (tab === 'reviews') {
        const r = await getAdminProductReviews(
          reviewFilter ? { status: reviewFilter } : {}
        );
        setProductReviews(pickData(r) || []);
      } else if (tab === 'banners') {
        const r = await getAdminBanners();
        setBanners(pickData(r) || []);
      } else if (tab === 'notifications') {
        const r = await getAdminNotifications();
        setNotifications(pickData(r) || []);
      } else if (tab === 'cities') {
        const citiesRes = await getAdminCities();
        const rows = pickData(citiesRes) || [];
        setCities(rows);
        setPendingPinCount(
          Number(
            citiesRes?.pendingFranchisePins ??
            rows.filter((c) => c.franchiseId && c.pinCodeStatus === 'pending').length
          )
        );
      } else if (tab === 'delivery_charges') {
        const r = await getAdminDeliveryCharges();
        setDeliveryRules(pickData(r) || []);
      } else if (tab === 'tax') {
        const r = await getAdminTax();
        setTaxInfo(pickData(r));
      } else if (tab === 'categories_ops') {
        const r = await getCategoryTree(true);
        setCategoryTree(pickData(r) || []);
      }
    } catch (err) {
      notify(err.message || 'Load failed');
    } finally {
      setLoading(false);
    }
  }, [
    tab,
    sellerFilter,
    orderFilter,
    paymentFilter,
    complaintFilter,
    reviewFilter,
    reports.type,
    reports.range
  ]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (tab !== 'orders') return undefined;
    joinAdminsRoom();
    const reload = () => {
      getAdminOrders(orderFilter)
        .then((r) => setOrders(pickData(r) || []))
        .catch(() => { });
    };
    const timer = setInterval(reload, 20000);
    const socket = getSocket();
    socket.on('connect', reload);
    socket.on('order:status', reload);
    socket.on('delivery:assigned', reload);
    socket.on('delivery:revoked', reload);
    socket.on('delivery:status', reload);
    socket.on('delivery:completed', reload);
    return () => {
      clearInterval(timer);
      socket.off('connect', reload);
      socket.off('order:status', reload);
      socket.off('delivery:assigned', reload);
      socket.off('delivery:revoked', reload);
      socket.off('delivery:status', reload);
      socket.off('delivery:completed', reload);
    };
  }, [tab, orderFilter]);

  /** AJAX product search — debounced; does not remount whole Admin tab */
  const fetchProductsAjax = useCallback(async (filters = {}) => {
    const seq = ++productSearchSeq.current;
    setProductSearching(true);
    try {
      const params = {};
      const q = String(filters.q ?? '').trim();
      if (q.length >= 2) params.q = q;
      if (filters.approvalStatus) params.approvalStatus = filters.approvalStatus;
      if (filters.isActive) params.isActive = filters.isActive;
      if (filters.sellerId) params.sellerId = filters.sellerId;
      const r = await getAdminProducts(params);
      if (seq !== productSearchSeq.current) return;
      setProducts(pickData(r) || []);
    } catch (err) {
      if (seq !== productSearchSeq.current) return;
      notify(err.message || 'Search failed');
    } finally {
      if (seq === productSearchSeq.current) setProductSearching(false);
    }
  }, []);

  useEffect(() => {
    if (tab !== 'products') {
      productsSearchReady.current = false;
      return undefined;
    }
    // First paint on this tab: list already loaded by refresh()
    if (!productsSearchReady.current) {
      productsSearchReady.current = true;
      return undefined;
    }
    const handle = setTimeout(() => {
      const q = productSearchInput.trim();
      setProductFilter((prev) => (prev.q === q ? prev : { ...prev, q }));
      fetchProductsAjax({
        q,
        approvalStatus: productFilter.approvalStatus,
        isActive: productFilter.isActive,
        sellerId: productFilter.sellerId
      });
    }, 400);
    return () => clearTimeout(handle);
  }, [
    productSearchInput,
    tab,
    fetchProductsAjax,
    productFilter.approvalStatus,
    productFilter.isActive,
    productFilter.sellerId
  ]);

  const loadCustomer = async (id) => {
    try {
      const r = await getAdminCustomer(id);
      setCustomerDetail(pickData(r));
    } catch (err) {
      notify(err.message);
    }
  };

  const loadSeller = async (id) => {
    try {
      const r = await getAdminSeller(id);
      setSellerDetail(pickData(r));
    } catch (err) {
      notify(err.message);
    }
  };

  const pendingFranchisePinRows = cities.filter(
    (c) => c.franchiseId && c.pinCodeStatus === 'pending'
  );

  const decideFranchisePin = async (row, pinCodeStatus, reason = '') => {
    try {
      await patchAdminCity(row._id, {
        pinCodeStatus,
        isActive: pinCodeStatus === 'approved',
        ...(reason ? { decisionNote: reason } : {})
      });
      notify(
        pinCodeStatus === 'approved'
          ? `PIN ${row.pincode} approved`
          : `PIN ${row.pincode} rejected${reason ? `: ${reason}` : ''}`
      );
      refresh();
    } catch (err) {
      notify(err.message);
    }
  };

  const PendingFranchisePinsBox = () => (
    <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-3 space-y-2">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div>
          <h3 className="font-black text-sm text-amber-950">Franchise PIN approval</h3>
          <p className="text-[11px] font-semibold text-amber-800">
            Franchise panel से आने वाली PIN requests — सिर्फ यहीं Approve / Reject
          </p>
        </div>
        <span className="text-[11px] font-black px-2 py-1 rounded-full bg-amber-200 text-amber-950">
          {pendingFranchisePinRows.length} pending
        </span>
      </div>
      {pendingFranchisePinRows.length === 0 ? (
        <p className="text-xs font-semibold text-amber-800/80">No pending PIN requests right now.</p>
      ) : (
        <PanelTable
          cols={[
            {
              key: 'franchise',
              label: 'Franchise',
              render: (r) =>
                r.franchiseId?.name ||
                r.franchiseId?.ownerName ||
                r.franchiseId?.applicationId ||
                String(r.franchiseId?._id || r.franchiseId || '—')
            },
            { key: 'phone', label: 'Phone', render: (r) => r.franchiseId?.phone || '—' },
            { key: 'city', label: 'City' },
            { key: 'pincode', label: 'PIN' },
            { key: 'area', label: 'Area', render: (r) => r.area || '—' },
            {
              key: 'createdAt',
              label: 'Requested',
              render: (r) => (r.createdAt ? new Date(r.createdAt).toLocaleString() : '—')
            },
            {
              key: 'actions',
              label: 'Decision',
              render: (r) => (
                <ApproveRejectControls
                  status="pending"
                  entityName={`PIN ${r.pincode}`}
                  stopPropagation
                  onApprove={async () => decideFranchisePin(r, 'approved')}
                  onReject={async (reason) => decideFranchisePin(r, 'rejected', reason)}
                />
              )
            }
          ]}
          rows={pendingFranchisePinRows}
        />
      )}
    </div>
  );

  const kpis = dashboard
    ? [
      ['Customers', dashboard.customers],
      ['Sellers', dashboard.sellers],
      ['Delivery partners', dashboard.deliveryPartners],
      ['Franchises', dashboard.franchises],
      ['Products', dashboard.products],
      ['Orders', dashboard.orders],
      ['Pending orders', dashboard.pendingOrders],
      ['Completed', dashboard.completedOrders],
      ['Cancelled', dashboard.cancelledOrders],
      ['Total sales', money(dashboard.totalSales)],
      ['Commission', money(dashboard.totalCommission)]
    ]
    : [];

  const renderCouponsTab = () => (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <h3 className="font-black text-slate-900 text-sm">Coupon &amp; discount codes</h3>
        <p className="text-[11px] font-semibold text-slate-500 mt-1">
          Create percent or fixed ₹ coupons. Min order + validity optional.
          {loading ? ' Loading list…' : ` · ${Array.isArray(coupons) ? coupons.length : 0} saved`}
        </p>
      </div>
      <form
        className="grid sm:grid-cols-3 gap-3 p-4 rounded-xl border border-slate-200 bg-white"
        onSubmit={async (e) => {
          e.preventDefault();
          const fd = new FormData(e.target);
          try {
            await createAdminCoupon({
              code: fd.get('code'),
              discountType: fd.get('discountType'),
              discountValue: Number(fd.get('discountValue')),
              minOrderValue: Number(fd.get('minOrderValue')) || 0,
              validFrom: fd.get('validFrom') || undefined,
              validTo: fd.get('validTo') || undefined,
              isActive: true
            });
            notify('Coupon created');
            e.target.reset();
            refresh();
          } catch (err) {
            notify(err.message);
          }
        }}
      >
        <label className="block space-y-1">
          <span className="text-[10px] font-black uppercase text-slate-500">Coupon code *</span>
          <input name="code" className={inputCls} required placeholder="SAVE50" />
        </label>
        <label className="block space-y-1">
          <span className="text-[10px] font-black uppercase text-slate-500">Discount type</span>
          <select name="discountType" className={inputCls} defaultValue="percent">
            <option value="percent">Percent (%)</option>
            <option value="fixed">Fixed ₹</option>
          </select>
        </label>
        <label className="block space-y-1">
          <span className="text-[10px] font-black uppercase text-slate-500">Discount value *</span>
          <input name="discountValue" type="number" min={0} step="any" className={inputCls} required />
        </label>
        <label className="block space-y-1">
          <span className="text-[10px] font-black uppercase text-slate-500">Min order (₹)</span>
          <input name="minOrderValue" type="number" min={0} className={inputCls} />
        </label>
        <label className="block space-y-1">
          <span className="text-[10px] font-black uppercase text-slate-500">Valid from</span>
          <input name="validFrom" type="date" className={inputCls} />
        </label>
        <label className="block space-y-1">
          <span className="text-[10px] font-black uppercase text-slate-500">Valid to</span>
          <input name="validTo" type="date" className={inputCls} />
        </label>
        <div className="flex items-end sm:col-span-3">
          <Btn type="submit" variant="primary">
            Add coupon
          </Btn>
        </div>
      </form>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 border-b">
            <tr>
              <th className="px-3 py-2 font-black text-slate-700">Code</th>
              <th className="px-3 py-2 font-black text-slate-700">Type</th>
              <th className="px-3 py-2 font-black text-slate-700">Value</th>
              <th className="px-3 py-2 font-black text-slate-700">Min</th>
              <th className="px-3 py-2 font-black text-slate-700">Used</th>
              <th className="px-3 py-2 font-black text-slate-700">Active</th>
              <th className="px-3 py-2 font-black text-slate-700" />
            </tr>
          </thead>
          <tbody>
            {!Array.isArray(coupons) || !coupons.length ? (
              <tr>
                <td colSpan={7} className="px-3 py-8 text-center text-slate-400 font-bold">
                  No coupons yet — add one above
                </td>
              </tr>
            ) : (
              coupons.map((r) => (
                <tr key={r._id || r.code} className="border-b border-slate-100">
                  <td className="px-3 py-2 font-black text-slate-900">{r.code}</td>
                  <td className="px-3 py-2 font-semibold text-slate-700">
                    {r.discountType === 'fixed' ? 'Fixed ₹' : 'Percent'}
                  </td>
                  <td className="px-3 py-2 font-semibold text-slate-700">
                    {r.discountType === 'fixed' ? money(r.discountValue) : `${Number(r.discountValue || 0)}%`}
                  </td>
                  <td className="px-3 py-2 font-semibold text-slate-700">{money(r.minOrderValue)}</td>
                  <td className="px-3 py-2 font-semibold text-slate-700">{r.usageCount ?? 0}</td>
                  <td className="px-3 py-2">
                    <OnOffSwitch
                      checked={!!r.isActive}
                      onChange={(next) => patchAdminCoupon(r._id, { isActive: next }).then(refresh)}
                    />
                  </td>
                  <td className="px-3 py-2">
                    <Btn
                      variant="danger"
                      onClick={async () => {
                        const ok = await askConfirm(
                          `Delete coupon "${r.code || 'this coupon'}"?`,
                          'Delete coupon'
                        );
                        if (!ok) return;
                        try {
                          await deleteAdminCoupon(r._id);
                          notify('Coupon deleted');
                          refresh();
                        } catch (err) {
                          notify(err.message);
                        }
                      }}
                    >
                      Delete
                    </Btn>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );

  const clearBannerImage = () => {
    setBannerImageUrl('');
    setBannerPreview('');
    setBannerDragOver(false);
    if (bannerFileRef.current) bannerFileRef.current.value = '';
  };

  const uploadBannerImage = async (file) => {
    if (!file) return;
    if (!String(file.type || '').startsWith('image/')) {
      notify('Please drop an image file');
      return;
    }
    const localPreview = URL.createObjectURL(file);
    setBannerPreview(localPreview);
    setBannerUploading(true);
    try {
      const ready = await prepareUploadFile(file);
      const res = await uploadPublicFile(ready, { folder: 'banners' });
      setBannerImageUrl(res.url);
      setBannerPreview(res.url);
      notify('Banner image uploaded');
    } catch (err) {
      setBannerImageUrl('');
      setBannerPreview('');
      notify(err.message || 'Upload failed');
    } finally {
      setBannerUploading(false);
      URL.revokeObjectURL(localPreview);
    }
  };

  const renderBannersTab = () => (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <h3 className="font-black text-slate-900 text-sm">Banners</h3>
        <p className="text-[11px] font-semibold text-slate-500 mt-1">
          Choose the user type. The banner shows under that panel header, like the storefront banner.
          {loading ? ' Loading list…' : ` · ${Array.isArray(banners) ? banners.length : 0} saved`}
        </p>
      </div>
      <form
        className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3 p-4 rounded-xl border border-slate-200 bg-white"
        onSubmit={async (e) => {
          e.preventDefault();
          const fd = new FormData(e.target);
          try {
            const imageUrl = bannerImageUrl;
            const audience = String(fd.get('audience') || '').trim();
            if (!imageUrl) {
              notify('Banner image required');
              return;
            }
            if (!audience) {
              notify('User type is required');
              return;
            }
            if (!fd.get('startDate') || !fd.get('endDate')) {
              notify('Start date and end date are required');
              return;
            }
            if (fd.get('sendEmail') === '1' && !String(fd.get('emailSubject') || '').trim()) {
              notify('Email subject is required');
              return;
            }
            const created = await createAdminBanner({
              imageUrl,
              title: fd.get('title'),
              linkUrl: fd.get('linkUrl'),
              width: fd.get('width'),
              height: fd.get('height'),
              textPosition: fd.get('textPosition') || 'center',
              imageFit: fd.get('imageFit') || 'contain',
              textColor: fd.get('textColor') || '#ffffff',
              textBackground: fd.get('textBackground') || '#0f172a',
              textBackgroundOn: fd.get('textBackgroundOn') === '1',
              fontSize: fd.get('fontSize') || 20,
              fontStyle: fd.get('fontStyle') || 'normal',
              fontFamily: fd.get('fontFamily') || 'arial',
              fontWeight: fd.get('fontWeight') || '800',
              borderRadius: fd.get('borderRadius') || 24,
              borderWidth: fd.get('borderWidth') || 1,
              borderColor: fd.get('borderColor') || '#e2e8f0',
              city: fd.get('city') || '',
              audience,
              sendEmail: fd.get('sendEmail') === '1',
              emailSubject: fd.get('emailSubject') || '',
              emailContent: fd.get('emailContent') || '',
              startDate: fd.get('startDate') || null,
              endDate: fd.get('endDate') || null,
              isActive: true
            });
            notify(created?.message || 'Banner added');
            e.target.reset();
            clearBannerImage();
            refresh();
          } catch (err) {
            notify(err.message);
          }
        }}
      >
        <div className="sm:col-span-2 xl:col-span-3 space-y-1">
          <span className="text-[10px] font-black uppercase text-slate-500">Banner image *</span>
          <div
            role="button"
            tabIndex={0}
            onClick={() => {
              if (bannerPreview) bannerFileRef.current?.click();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                bannerFileRef.current?.click();
              }
            }}
            onDragEnter={(e) => {
              e.preventDefault();
              setBannerDragOver(true);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setBannerDragOver(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              setBannerDragOver(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setBannerDragOver(false);
              uploadBannerImage(e.dataTransfer?.files?.[0]);
            }}
            className={`rounded-2xl border-2 border-dashed px-4 py-5 text-center cursor-pointer transition ${bannerDragOver ? 'border-indigo-500 bg-indigo-50' : 'border-slate-300 bg-slate-50'
              }`}
          >
            <div className="image-upload-row justify-center">
              {bannerPreview ? (
                <img
                  src={bannerPreview}
                  alt="Banner preview"
                  className="max-h-52 w-full rounded-xl object-contain bg-white"
                />
              ) : null}
              <ImageUploadTile
                label="Add Images"
                disabled={bannerUploading}
                onFiles={(files) => uploadBannerImage(files[0])}
              />
            </div>
            {bannerUploading ? (
              <p className="mt-2 text-[11px] font-bold text-indigo-700">Uploading…</p>
            ) : null}
            <input
              ref={bannerFileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                uploadBannerImage(file);
              }}
            />
          </div>
          <p className="mt-1 text-[10px] font-semibold text-slate-500">
            Max upload limit: 500 KB · Full width banner: 1920 X 480 px.
          </p>
          {bannerPreview ? (
            <button
              type="button"
              onClick={clearBannerImage}
              className="text-[11px] font-black text-rose-600"
            >
              Remove image
            </button>
          ) : null}
        </div>
        <div className="sm:col-span-2 xl:col-span-3 grid grid-cols-1 xl:grid-cols-3 gap-3">
        <section className="rounded-2xl border border-slate-200 bg-slate-50 p-3 space-y-2">
          <h4 className="text-[11px] font-black uppercase tracking-wide text-slate-700">Text settings</h4>
        <label className="block space-y-1">
          <span className="text-[10px] font-black uppercase text-slate-500">Banner text</span>
          <input name="title" className={inputCls} placeholder="Shown on the image" />
        </label>
        <label className="block space-y-1">
          <span className="text-[10px] font-black uppercase text-slate-500">Text position</span>
          <select name="textPosition" className={inputCls} defaultValue="center">
            <option value="top-left">Top left</option>
            <option value="top">Top</option>
            <option value="top-right">Top right</option>
            <option value="left">Left</option>
            <option value="center">Center</option>
            <option value="right">Right</option>
            <option value="bottom-left">Bottom left</option>
            <option value="bottom">Bottom</option>
            <option value="bottom-right">Bottom right</option>
          </select>
        </label>
        <label className="block space-y-1">
          <span className="text-[10px] font-black uppercase text-slate-500">Text color</span>
          <input name="textColor" type="color" defaultValue="#ffffff" className="h-10 w-full rounded-xl border bg-white p-1" />
        </label>
        <label className="block space-y-1">
          <span className="text-[10px] font-black uppercase text-slate-500">Text background</span>
          <input name="textBackground" type="color" defaultValue="#0f172a" className="h-10 w-full rounded-xl border bg-white p-1" />
        </label>
        <label className="flex items-center gap-2 text-xs font-bold text-slate-600">
          <input type="checkbox" name="textBackgroundOn" value="1" defaultChecked />
          Show text background
        </label>
        <label className="block space-y-1">
          <span className="text-[10px] font-black uppercase text-slate-500">Font size (px)</span>
          <input name="fontSize" type="number" min="12" max="72" defaultValue="20" className={inputCls} />
        </label>
        <label className="block space-y-1">
          <span className="text-[10px] font-black uppercase text-slate-500">Font style</span>
          <select name="fontStyle" className={inputCls} defaultValue="normal">
            <option value="normal">Normal</option>
            <option value="italic">Italic</option>
          </select>
        </label>
        <label className="block space-y-1">
          <span className="text-[10px] font-black uppercase text-slate-500">Font family</span>
          <select name="fontFamily" className={inputCls} defaultValue="arial">
            <option value="arial">Arial</option>
            <option value="georgia">Georgia</option>
            <option value="times">Times New Roman</option>
            <option value="verdana">Verdana</option>
            <option value="trebuchet">Trebuchet MS</option>
            <option value="courier">Courier New</option>
          </select>
        </label>
        <label className="block space-y-1">
          <span className="text-[10px] font-black uppercase text-slate-500">Font weight</span>
          <select name="fontWeight" className={inputCls} defaultValue="800">
            <option value="400">Regular 400</option>
            <option value="500">Medium 500</option>
            <option value="600">Semibold 600</option>
            <option value="700">Bold 700</option>
            <option value="800">Extra bold 800</option>
            <option value="900">Black 900</option>
          </select>
        </label>
        </section>
        <section className="rounded-2xl border border-slate-200 bg-slate-50 p-3 space-y-2">
          <h4 className="text-[11px] font-black uppercase tracking-wide text-slate-700">Email</h4>
          <label className="flex items-center gap-2 text-xs font-bold text-slate-600">
            <input type="checkbox" name="sendEmail" value="1" />
            Also send this banner by email
          </label>
          <label className="block space-y-1">
            <span className="text-[10px] font-black uppercase text-slate-500">Email subject</span>
            <input name="emailSubject" className={inputCls} placeholder="Subject shown in the inbox" />
          </label>
          <label className="block space-y-1">
            <span className="text-[10px] font-black uppercase text-slate-500">Email content</span>
            <textarea name="emailContent" rows={8} className={inputCls} placeholder="Message shown under the banner in the email" />
          </label>
        </section>
        <section className="rounded-2xl border border-slate-200 bg-slate-50 p-3 space-y-2">
          <h4 className="text-[11px] font-black uppercase tracking-wide text-slate-700">Banner settings</h4>
        <label className="block space-y-1">
          <span className="text-[10px] font-black uppercase text-slate-500">Image fit</span>
          <select name="imageFit" className={inputCls} defaultValue="contain">
            <option value="contain">Contain</option>
            <option value="cover">Cover</option>
          </select>
        </label>
        <label className="block space-y-1">
          <span className="text-[10px] font-black uppercase text-slate-500">Link URL</span>
          <input name="linkUrl" className={inputCls} placeholder="www.example.com or https://…" />
        </label>
        <label className="block space-y-1">
          <span className="text-[10px] font-black uppercase text-slate-500">Width (px, blank = full)</span>
          <input name="width" type="number" min="1" max="2400" className={inputCls} placeholder="Auto" />
        </label>
        <label className="block space-y-1">
          <span className="text-[10px] font-black uppercase text-slate-500">Height (px, blank = image size)</span>
          <input name="height" type="number" min="1" max="2400" className={inputCls} placeholder="Auto" />
        </label>
        <label className="block space-y-1">
          <span className="text-[10px] font-black uppercase text-slate-500">Border radius (px)</span>
          <input name="borderRadius" type="number" min="0" max="80" defaultValue="24" className={inputCls} />
        </label>
        <label className="block space-y-1">
          <span className="text-[10px] font-black uppercase text-slate-500">Border width (px)</span>
          <input name="borderWidth" type="number" min="0" max="20" defaultValue="1" className={inputCls} />
        </label>
        <label className="block space-y-1">
          <span className="text-[10px] font-black uppercase text-slate-500">Border color</span>
          <input name="borderColor" type="color" defaultValue="#e2e8f0" className="h-10 w-full rounded-xl border bg-white p-1" />
        </label>
        <label className="block space-y-1">
          <span className="text-[10px] font-black uppercase text-slate-500">User type *</span>
          <select name="audience" className={inputCls} defaultValue="" required>
            <option value="">Select user type</option>
            <option value="storefront">Storefront</option>
            <option value="customer">Customer account</option>
            <option value="seller">Seller</option>
            <option value="delivery">Delivery</option>
            <option value="franchise">Franchise</option>
            <option value="admin">Admin</option>
            <option value="all">All panels</option>
          </select>
        </label>
        <label className="block space-y-1">
          <span className="text-[10px] font-black uppercase text-slate-500">City (blank = all)</span>
          <input name="city" className={inputCls} />
        </label>
        <label className="block space-y-1">
          <span className="text-[10px] font-black uppercase text-slate-500">Start date *</span>
          <input name="startDate" type="date" className={inputCls} required />
        </label>
        <label className="block space-y-1">
          <span className="text-[10px] font-black uppercase text-slate-500">End date *</span>
          <input name="endDate" type="date" className={inputCls} required />
        </label>
        </section>
        </div>
        <div className="sm:col-span-2 xl:col-span-3 flex items-end gap-2">
          <Btn
            type="button"
            onClick={(e) => {
              const form = e.currentTarget.form;
              const fd = new FormData(form);
              if (!bannerImageUrl) {
                notify('Banner image required');
                return;
              }
              setBannerLook({
                imageUrl: bannerImageUrl,
                title: fd.get('title') || '',
                linkUrl: fd.get('linkUrl') || '',
                width: fd.get('width') || 0,
                height: fd.get('height') || 0,
                textPosition: fd.get('textPosition') || 'center',
                imageFit: fd.get('imageFit') || 'contain',
                textColor: fd.get('textColor') || '#ffffff',
                textBackground: fd.get('textBackground') || '#0f172a',
                textBackgroundOn: fd.get('textBackgroundOn') === '1',
                fontSize: fd.get('fontSize') || 20,
                fontStyle: fd.get('fontStyle') || 'normal',
                fontFamily: fd.get('fontFamily') || 'arial',
                fontWeight: fd.get('fontWeight') || '800',
                borderRadius: fd.get('borderRadius') || 24,
                borderWidth: fd.get('borderWidth') || 1,
                borderColor: fd.get('borderColor') || '#e2e8f0'
              });
            }}
          >
            Preview
          </Btn>
          <Btn type="submit" variant="primary">
            Add banner
          </Btn>
        </div>
      </form>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 border-b">
            <tr>
              <th className="px-3 py-2 font-black text-slate-700">Image</th>
              <th className="px-3 py-2 font-black text-slate-700">Text</th>
              <th className="px-3 py-2 font-black text-slate-700">User type</th>
              <th className="px-3 py-2 font-black text-slate-700">City</th>
              <th className="px-3 py-2 font-black text-slate-700">Schedule</th>
              <th className="px-3 py-2 font-black text-slate-700">Active</th>
              <th className="px-3 py-2 font-black text-slate-700" />
            </tr>
          </thead>
          <tbody>
            {!Array.isArray(banners) || !banners.length ? (
              <tr>
                <td colSpan={7} className="px-3 py-8 text-center text-slate-400 font-bold">
                  No banners yet — add one above
                </td>
              </tr>
            ) : (
              banners.map((r) => (
                <tr key={r._id} className="border-b border-slate-100">
                  <td className="px-3 py-2">
                    {r.imageUrl ? (
                      <img
                        src={r.imageUrl}
                        alt=""
                        className="h-10 w-16 rounded object-cover border bg-slate-50"
                      />
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="px-3 py-2 font-semibold text-slate-800">{r.title || r.text || '—'}</td>
                  <td className="px-3 py-2 font-semibold text-slate-700">{r.audience || 'storefront'}</td>
                  <td className="px-3 py-2 font-semibold text-slate-700">{r.city || 'All'}</td>
                  <td className="px-3 py-2 font-semibold text-slate-700">
                    {r.startDate ? new Date(r.startDate).toLocaleDateString('en-IN') : '—'} →{' '}
                    {r.endDate ? new Date(r.endDate).toLocaleDateString('en-IN') : '—'}
                  </td>
                  <td className="px-3 py-2">
                    <OnOffSwitch
                      checked={!!r.isActive}
                      onChange={(next) => patchAdminBanner(r._id, { isActive: next }).then(refresh)}
                    />
                  </td>
                  <td className="px-3 py-2">
                    <span className="flex flex-wrap gap-1">
                      <Btn
                        onClick={() =>
                          setBannerLook({
                            imageUrl: r.imageUrl,
                            title: r.title || r.text || '',
                            linkUrl: r.linkUrl || '',
                            width: r.width || 0,
                            height: r.height || 0,
                            textPosition: r.textPosition || 'center',
                            imageFit: r.imageFit || 'contain',
                            textColor: r.textColor || '#ffffff',
                            textBackground: r.textBackground || '#0f172a',
                            textBackgroundOn: r.textBackgroundOn !== false,
                            fontSize: r.fontSize || 20,
                            fontStyle: r.fontStyle || 'normal',
                            fontFamily: r.fontFamily || 'arial',
                            fontWeight: r.fontWeight || '800',
                            borderRadius: r.borderRadius ?? 24,
                            borderWidth: r.borderWidth ?? 1,
                            borderColor: r.borderColor || '#e2e8f0'
                          })
                        }
                      >
                        Preview
                      </Btn>
                      <Btn
                        variant="danger"
                        onClick={async () => {
                          const ok = await askConfirm(
                            `Delete banner "${r.title || 'this banner'}"?`,
                            'Delete banner'
                          );
                          if (!ok) return;
                          try {
                            await deleteAdminBanner(r._id);
                            notify('Banner deleted');
                            refresh();
                          } catch (err) {
                            notify(err.message);
                          }
                        }}
                      >
                        Delete
                      </Btn>
                    </span>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {bannerLook ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-3xl rounded-3xl bg-slate-100 p-4 shadow-xl">
            <div className="mb-3 flex items-center justify-between gap-2">
              <p className="text-sm font-black text-slate-900">Banner preview</p>
              <button
                type="button"
                onClick={() => setBannerLook(null)}
                className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-black"
              >
                Close
              </button>
            </div>
            <BannerFrame
              imageUrl={bannerLook.imageUrl}
              title={bannerLook.title}
              linkUrl={bannerLook.linkUrl}
              width={bannerLook.width}
              height={bannerLook.height}
              textPosition={bannerLook.textPosition}
              imageFit={bannerLook.imageFit}
              textColor={bannerLook.textColor}
              textBackground={bannerLook.textBackground}
              textBackgroundOn={bannerLook.textBackgroundOn}
              fontSize={bannerLook.fontSize}
              fontStyle={bannerLook.fontStyle}
              fontFamily={bannerLook.fontFamily}
              fontWeight={bannerLook.fontWeight}
              borderRadius={bannerLook.borderRadius}
              borderWidth={bannerLook.borderWidth}
              borderColor={bannerLook.borderColor}
            />
            <p className="text-[11px] font-semibold text-slate-600">
              Opens: {bannerLook.linkUrl ? externalUrl(bannerLook.linkUrl) : 'No link'}
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );

  const renderMain = () => {
    // Coupons / Banners first — never buried behind other tab branches
    if (tab === 'coupons') return renderCouponsTab();
    if (tab === 'banners') return renderBannersTab();
    if (tab === 'appearance') {
      return (
        <div className="admin-look">
          <h3>Look &amp; feel</h3>
          <p>Button color, font size, and light or dark theme for the admin panel.</p>
          <label className="form-field">
            <span className="form-field-label">Theme</span>
            <select
              value={adminTheme}
              onChange={(e) => {
                setAdminTheme(e.target.value);
                saveAdminLook({ theme: e.target.value });
              }}
            >
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
          </label>
          <label>
            Button color
            <input
              type="color"
              value={adminAccent}
              onChange={(e) => {
                setAdminAccent(e.target.value);
                saveAdminLook({ accent: e.target.value });
              }}
            />
          </label>
          <label className="form-field">
            <span className="form-field-label">Font size</span>
            <select
              value={adminFont}
              onChange={(e) => {
                setAdminFont(e.target.value);
                saveAdminLook({ font: e.target.value });
              }}
            >
              <option value="small">Small</option>
              <option value="medium">Medium</option>
              <option value="large">Large</option>
            </select>
          </label>
          <button
            type="button"
            className="admin-btn-primary"
            onClick={() => {
              setAdminTheme('light');
              setAdminAccent('#6d4aff');
              setAdminFont('medium');
              saveAdminLook({ theme: 'light', accent: '#6d4aff', font: 'medium' });
            }}
          >
            Reset look
          </button>
          <button type="button" className="admin-btn-primary">Sample button</button>
        </div>
      );
    }

    // Keep form tabs visible while data loads — avoid a blank main pane
    const formTabsKeepVisible = new Set([
      'notifications',
      'products_create',
      'franchises_create'
    ]);
    if (loading && !formTabsKeepVisible.has(tab)) {
      return <p className="text-sm font-bold text-slate-500 py-12 text-center">Loading…</p>;
    }

    if (tab === 'dashboard') {
      return (
        <AdminDashboardView
          dashboard={dashboard}
          badges={adminBadges}
          userName={user?.name}
          onOpen={goTo}
        />
      );
    }

    if (tab === 'customers') {
      if (customerDetail) {
        const { customer, orders: custOrders, complaints: custComplaints } = customerDetail;
        return (
          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <Btn onClick={() => setCustomerDetail(null)}>← Back</Btn>
              <h2 className="font-black text-slate-900">{customer?.name}</h2>
              <OnOffSwitch
                checked={customer.isActive !== false}
                title={customer.isActive === false ? 'Activate customer' : 'Suspend customer'}
                onChange={(next) =>
                  patchAdminCustomer(customer._id, { isActive: next }).then(() => {
                    notify(next ? 'Activated' : 'Suspended');
                    loadCustomer(customer._id);
                  })
                }
              />
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
              <p className="text-[10px] font-black uppercase tracking-wide text-emerald-700">
                Application ID
              </p>
              <p className="mt-1 font-mono text-base sm:text-lg font-black text-emerald-950 break-all">
                {customer?._id ? String(customer._id) : '—'}
              </p>
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 rounded-xl border border-slate-200 bg-white p-4 text-xs font-semibold text-slate-800">
              <div>
                <p className="text-[10px] font-black uppercase tracking-wide text-slate-400">Name</p>
                <p className="mt-0.5">{customer?.name || '—'}</p>
              </div>
              <div>
                <p className="text-[10px] font-black uppercase tracking-wide text-slate-400">Phone</p>
                <p className="mt-0.5">{customer?.phone || '—'}</p>
              </div>
              <div>
                <p className="text-[10px] font-black uppercase tracking-wide text-slate-400">Email</p>
                <p className="mt-0.5">{customer?.email || '—'}</p>
              </div>
            </div>
            <PanelTable
              cols={[
                { key: 'orderNumber', label: 'Order #' },
                { key: 'status', label: 'Status' },
                { key: 'grandTotal', label: 'Total', render: (r) => money(r.grandTotal) },
                { key: 'createdAt', label: 'Date', render: (r) => new Date(r.createdAt).toLocaleString() }
              ]}
              rows={custOrders}
            />
            <PanelTable
              cols={[
                { key: 'subject', label: 'Complaint' },
                { key: 'status', label: 'Status' },
                { key: 'message', label: 'Message' }
              ]}
              rows={custComplaints}
            />
          </div>
        );
      }
      return (
        <PanelTable
          cols={[
            {
              key: 'applicationId',
              label: 'Application ID',
              render: (r) => (
                <span
                  className="font-mono text-[10px] font-bold text-slate-700 max-w-[120px] truncate block"
                  title={r._id ? String(r._id) : ''}
                >
                  {r._id ? String(r._id) : '—'}
                </span>
              )
            },
            { key: 'name', label: 'Name' },
            { key: 'phone', label: 'Phone' },
            { key: 'email', label: 'Email' },
            { key: 'fullAddress', label: 'Address' },
            { key: 'totalOrders', label: 'Orders' },
            { key: 'status', label: 'Status' },
            { key: 'complaintCount', label: 'Complaints' },
            {
              key: 'active',
              label: 'Active',
              render: (r) => (
                <OnOffSwitch
                  checked={r.isActive !== false}
                  title={r.isActive === false ? 'Activate' : 'Suspend'}
                  onChange={(next) => patchAdminCustomer(r._id, { isActive: next }).then(refresh)}
                />
              )
            }
          ]}
          rows={customers}
          onRowClick={(r) => loadCustomer(r._id)}
        />
      );
    }

    if (tab === 'sellers') {
      if (sellerDetail) {
        const { store, products: sProds, orders: sOrders, complaints: sComplaints } = sellerDetail;
        const coords = Array.isArray(store?.location?.coordinates) ? store.location.coordinates : [];
        const kycDocs = [
          ['PAN', store?.panNumber, store?.panDocUrl],
          ['GST', store?.gstNumber || store?.gstin, store?.gstDocUrl],
          ['Enrollment', store?.enrollmentNumber, store?.enrollmentDocUrl],
          ['Bank proof', store?.bankAccount, store?.bankProofUrl],
          ['FSSAI', store?.fssai, store?.fssaiDocUrl]
        ];
        const paymentProofUrl = String(store?.registrationFeeProofUrl || '').trim();
        const detailRow = (label, value) => (
          <div key={label} className="min-w-0">
            <p className="text-[10px] font-black uppercase tracking-wide text-slate-400">{label}</p>
            <p className="text-xs font-semibold text-slate-800 break-words mt-0.5">{value || '—'}</p>
          </div>
        );
        return (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Btn onClick={() => setSellerDetail(null)}>← Back to sellers</Btn>
              <Btn
                onClick={() =>
                  openEarnings({ partyType: 'seller', partyId: store?._id, partyName: store?.name })
                }
              >
                Earnings payout
              </Btn>
              <h2 className="font-black text-slate-900">{store?.name}</h2>
              <span
                className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${store?.status === 'approved'
                  ? 'bg-emerald-100 text-emerald-800'
                  : store?.status === 'rejected'
                    ? 'bg-rose-100 text-rose-800'
                    : 'bg-amber-100 text-amber-800'
                  }`}
              >
                {store?.status || '—'}
              </span>
              <span
                className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${store?.isOnline ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'
                  }`}
              >
                {store?.isOnline ? 'Online' : 'Offline'}
              </span>
              <span className="text-[10px] font-bold text-slate-500">
                Active: {store?.isActive ? 'Yes' : 'No'}
              </span>
            </div>

            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
              <p className="text-[10px] font-black uppercase tracking-wide text-emerald-700">
                Application ID
              </p>
              <p className="mt-1 font-mono text-base sm:text-lg font-black text-emerald-950 break-all">
                {store?._id ? String(store._id) : '—'}
              </p>
            </div>

            <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <h3 className="text-sm font-black text-slate-900">Store & contact</h3>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {detailRow('Application ID', store?._id ? String(store._id) : '—')}
                {detailRow('Store name', store?.name)}
                {detailRow('Owner name', store?.ownerName || store?.ownerId?.name)}
                {detailRow('Store phone', store?.phone)}
                {detailRow('Owner phone', store?.ownerId?.phone)}
                {detailRow('Email', store?.ownerId?.email || store?.email)}
                {detailRow('Opening hours', store?.openingTime)}
                <div className="min-w-0 sm:col-span-2 lg:col-span-1">
                  <p className="text-[10px] font-black uppercase tracking-wide text-slate-400">
                    Registration fee
                  </p>
                  <p className="text-xs font-semibold text-slate-800 break-words mt-0.5">
                    {store?.registrationFeePaid
                      ? `Paid ₹${store?.registrationFeeAmount ?? '—'}`
                      : 'Not paid'}
                  </p>
                  {paymentProofUrl ? (
                    <button
                      type="button"
                      onClick={() =>
                        setAttachmentPreview({
                          url: resolveAttachmentUrl(paymentProofUrl),
                          title: 'Transaction ID / Payment proof'
                        })
                      }
                      className="inline-flex mt-1.5 text-[11px] font-black text-indigo-700 underline underline-offset-2 hover:text-indigo-900"
                    >
                      Transaction ID → view attachment
                    </button>
                  ) : store?.registrationFeePaid ? (
                    <p className="mt-1 text-[10px] font-semibold text-amber-700">
                      Payment proof missing
                    </p>
                  ) : null}
                </div>
                {detailRow('Phone verified', store?.phoneVerified ? 'Yes' : 'No')}
                {detailRow(
                  'Promoter 1',
                  store?.promoters?.[0]
                    ? `${store.promoters[0].name || '—'} · ${store.promoters[0].phone || '—'}`
                    : '—'
                )}
                {detailRow(
                  'Promoter 2',
                  store?.promoters?.[1]
                    ? `${store.promoters[1].name || '—'} · ${store.promoters[1].phone || '—'}`
                    : '—'
                )}
              </div>
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <h3 className="text-sm font-black text-slate-900">Address</h3>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {detailRow('Full address', store?.address || store?.fullAddress)}
                {detailRow('City', store?.city)}
                {detailRow('Pincode', store?.pincode)}
                {detailRow('Latitude', coords[1] ?? store?.lat)}
                {detailRow('Longitude', coords[0] ?? store?.lng)}
                {detailRow('Decision note', store?.decisionNote)}
              </div>
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <h3 className="text-sm font-black text-slate-900">KYC & bank</h3>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {detailRow('PAN number', store?.panNumber)}
                {detailRow('GST / GSTIN', store?.gstNumber || store?.gstin)}
                {detailRow('Enrollment no.', store?.enrollmentNumber)}
                {detailRow('Bank account', store?.bankAccount)}
                {detailRow('IFSC', store?.ifsc)}
                {detailRow('FSSAI', store?.fssai)}
                {detailRow('Deals in food', store?.dealsInFood ? 'Yes' : 'No')}
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                {paymentProofUrl ? (
                  <button
                    type="button"
                    onClick={() =>
                      setAttachmentPreview({
                        url: resolveAttachmentUrl(paymentProofUrl),
                        title: 'Transaction ID / Payment proof'
                      })
                    }
                    className="px-2.5 py-1 rounded-lg border border-indigo-200 bg-indigo-50 text-[11px] font-bold text-indigo-800 hover:bg-indigo-100"
                  >
                    View Transaction ID
                  </button>
                ) : (
                  <span className="px-2.5 py-1 rounded-lg border border-dashed border-slate-200 text-[11px] font-bold text-slate-400">
                    Transaction ID: missing
                  </span>
                )}
                {kycDocs.map(([label, , url]) =>
                  url ? (
                    <button
                      key={label}
                      type="button"
                      onClick={() =>
                        setAttachmentPreview({ url: resolveAttachmentUrl(url), title: label })
                      }
                      className="px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-800 hover:bg-slate-100"
                    >
                      View {label}
                    </button>
                  ) : (
                    <span
                      key={label}
                      className="px-2.5 py-1 rounded-lg border border-dashed border-slate-200 text-[11px] font-bold text-slate-400"
                    >
                      {label}: missing
                    </span>
                  )
                )}
              </div>
            </section>

            <form
              className="rounded-xl border border-slate-200 bg-white p-4 space-y-2 max-w-xl"
              onSubmit={async (e) => {
                e.preventDefault();
                const fd = new FormData(e.target);
                try {
                  await patchAdminSeller(store._id, {
                    address: fd.get('address'),
                    pincode: fd.get('pincode'),
                    city: fd.get('city'),
                    lat: fd.get('lat'),
                    lng: fd.get('lng')
                  });
                  notify('Seller store address updated by Admin');
                  loadSeller(store._id);
                } catch (err) {
                  notify(err.message);
                }
              }}
            >
              <p className="text-xs font-black text-slate-800">Edit store address</p>
              <p className="text-[10px] font-semibold text-slate-500">
                Direct Admin update. Seller address Support Requests under Complaints also apply on
                Approve.
              </p>
              <FormField label="Address">
                <input
                  name="address"
                  className={inputCls}
                  defaultValue={store?.address || store?.fullAddress || ''}
                  required
                />
              </FormField>
              <div className="grid grid-cols-2 gap-2">
                <FormField label="Pincode">
                  <input
                    name="pincode"
                    className={inputCls}
                    defaultValue={store?.pincode || ''}
                    required
                    maxLength={6}
                  />
                </FormField>
                <FormField label="City">
                  <input name="city" className={inputCls} defaultValue={store?.city || ''} required />
                </FormField>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <FormField label="Latitude (optional)">
                  <input name="lat" className={inputCls} defaultValue={coords[1] ?? ''} />
                </FormField>
                <FormField label="Longitude (optional)">
                  <input name="lng" className={inputCls} defaultValue={coords[0] ?? ''} />
                </FormField>
              </div>
              <Btn type="submit" variant="primary">
                Save address
              </Btn>
            </form>

            <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
              <h3 className="text-sm font-black text-slate-900">Actions</h3>
              <div className="flex flex-wrap items-center gap-2">
                <ApproveRejectControls
                  status={store?.status}
                  entityName={`seller “${store?.name || 'store'}”`}
                  onApprove={async () => {
                    await patchAdminSeller(store._id, {
                      status: 'approved',
                      decisionNote: 'Approved by admin'
                    });
                    notify('Seller approved');
                    loadSeller(store._id);
                  }}
                  onReject={async (decisionNote) => {
                    await patchAdminSeller(store._id, { status: 'rejected', decisionNote });
                    notify('Seller rejected');
                    loadSeller(store._id);
                  }}
                />
                <OnOffSwitch
                  checked={!!store?.isActive}
                  title={store?.isActive ? 'Deactivate store' : 'Activate store'}
                  onChange={(next) =>
                    patchAdminSeller(store._id, { isActive: next }).then(() => {
                      notify(next ? 'Store activated' : 'Store deactivated');
                      loadSeller(store._id);
                    })
                  }
                />
                <span className="text-[11px] font-bold text-slate-500">
                  {store?.isActive ? 'Active' : 'Inactive'}
                </span>
              </div>
            </section>

            <h3 className="font-black text-sm">Products ({sProds?.length || 0})</h3>
            <PanelTable
              cols={[
                { key: 'name', label: 'Product' },
                { key: 'approvalStatus', label: 'Approval' },
                {
                  key: 'isActive',
                  label: 'Active',
                  render: (r) => (
                    <OnOffSwitch
                      checked={!!r.isActive}
                      onChange={(next) =>
                        updateProduct(r._id, { isActive: next }).then(() => loadSeller(store._id))
                      }
                    />
                  )
                }
              ]}
              rows={sProds}
            />
            <h3 className="font-black text-sm">Orders ({sOrders?.length || 0})</h3>
            <PanelTable
              cols={[
                { key: 'orderNumber', label: 'Order' },
                { key: 'status', label: 'Status' },
                { key: 'grandTotal', label: 'Total', render: (r) => money(r.grandTotal) }
              ]}
              rows={sOrders}
            />
            <h3 className="font-black text-sm">Complaints ({sComplaints?.length || 0})</h3>
            <PanelTable
              cols={[
                { key: 'subject', label: 'Subject' },
                { key: 'status', label: 'Status' },
                { key: 'message', label: 'Message' }
              ]}
              rows={sComplaints || []}
            />
          </div>
        );
      }
      return (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-black text-slate-900 text-sm">All sellers</h2>
            <select
              className={inputCls + ' max-w-xs'}
              value={sellerFilter}
              onChange={(e) => setSellerFilter(e.target.value)}
            >
              <option value="">All statuses</option>
              <option value="pending">Pending</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
            </select>
          </div>
          <PanelTable
            cols={[
              {
                key: 'applicationId',
                label: 'Application ID',
                render: (r) => (
                  <span
                    className="font-mono text-[10px] font-bold text-slate-700 max-w-[120px] truncate block"
                    title={r._id ? String(r._id) : ''}
                  >
                    {r._id ? String(r._id) : '—'}
                  </span>
                )
              },
              {
                key: 'name',
                label: 'Store',
                render: (r) => (
                  <span className="font-black text-slate-900">{r.name || '—'}</span>
                )
              },
              {
                key: 'phone',
                label: 'Store phone',
                render: (r) => r.phone || r.ownerId?.phone || '—'
              },
              {
                key: 'address',
                label: 'Address',
                render: (r) => {
                  const line = [r.address || r.fullAddress, r.city, r.pincode]
                    .filter(Boolean)
                    .join(', ');
                  return (
                    <span className="max-w-[220px] truncate block" title={line || ''}>
                      {line || '—'}
                    </span>
                  );
                }
              },
              {
                key: 'status',
                label: 'Status',
                render: (r) => (
                  <span
                    className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${r.status === 'approved'
                      ? 'bg-emerald-100 text-emerald-800'
                      : r.status === 'rejected'
                        ? 'bg-rose-100 text-rose-800'
                        : 'bg-amber-100 text-amber-800'
                      }`}
                  >
                    {r.status || '—'}
                  </span>
                )
              },
              {
                key: 'docs',
                label: 'KYC',
                render: (r) => {
                  const docs = [
                    ['Txn', r.registrationFeeProofUrl],
                    ['PAN', r.panDocUrl],
                    ['GST', r.gstDocUrl],
                    ['Bank', r.bankProofUrl],
                    ['FSSAI', r.fssaiDocUrl]
                  ].filter(([, u]) => u);
                  if (!docs.length) {
                    return <span className="text-rose-600 font-bold">Missing</span>;
                  }
                  return (
                    <span className="flex flex-wrap gap-1">
                      {docs.map(([label, url]) => (
                        <button
                          key={label}
                          type="button"
                          className="underline text-slate-800 font-bold"
                          onClick={(e) => {
                            e.stopPropagation();
                            setAttachmentPreview({
                              url: resolveAttachmentUrl(url),
                              title: label === 'Txn' ? 'Transaction ID / Payment proof' : label
                            });
                          }}
                        >
                          {label}
                        </button>
                      ))}
                    </span>
                  );
                }
              },
              {
                key: 'actions',
                label: 'Edit',
                render: (r) => (
                  <span onClick={(e) => e.stopPropagation()}>
                    <Btn variant="primary" onClick={() => loadSeller(r._id)}>
                      Edit
                    </Btn>
                  </span>
                )
              }
            ]}
            rows={sellers}
          />
        </div>
      );
    }

    if (tab === 'delivery') {
      if (riderDetail) {
        const d = riderDetail;
        const docs = d.docs || {};
        return (
          <div className="space-y-4">
            <div className="flex items-center gap-2 flex-wrap">
              <Btn onClick={() => setRiderDetail(null)}>← Back</Btn>
              <Btn
                onClick={() => openEarnings({ partyType: 'rider', partyId: d._id, partyName: d.name })}
              >
                Earnings payout
              </Btn>
              <h2 className="font-black text-slate-900">{d.name}</h2>
              <span className="text-xs font-bold text-slate-500">{d.status}</span>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
              <p className="text-[10px] font-black uppercase tracking-wide text-emerald-700">
                Application ID
              </p>
              <p className="mt-1 font-mono text-base sm:text-lg font-black text-emerald-950 break-all">
                {d._id ? String(d._id) : '—'}
              </p>
            </div>
            <div className="grid sm:grid-cols-2 gap-3 text-xs font-semibold text-slate-700">
              <p>Phone: {d.phone}</p>
              <p>Email: {d.email || '—'}</p>
              <p className="sm:col-span-2">Address: {d.fullAddress || d.city || '—'}</p>
              <p>Vehicle: {d.vehicleType || '—'} {d.vehicleModel || ''}</p>
              <p>Plate: {d.plateNumber || '—'}</p>
              <p>License: {d.licenseNo || '—'}</p>
              <p>Aadhaar: {docs.aadhaarNo || d.aadhaarNo || '—'}</p>
              <p>Successful: {d.successfulDeliveries}</p>
              <p>Failed: {d.failedDeliveries}</p>
              <p>COD orders: {d.codOrders}</p>
              <p>Complaints: {d.complaintCount || 0}</p>
              <p className="sm:col-span-2">Status reason: {d.statusReason || '—'}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {Object.entries({
                idProofUrl: 'ID proof',
                rcDocUrl: 'RC',
                licenseDocUrl: 'Licence',
                insuranceDocUrl: 'Insurance',
                bikePhotoUrl: 'Bike photo',
                bankProofUrl: 'Bank proof'
              }).map(([k, label]) =>
                docs[k] || d[k] ? (
                  <a
                    key={k}
                    href={docs[k] || d[k]}
                    target="_blank"
                    rel="noreferrer"
                    className="px-2 py-1 rounded-lg border text-[10px] font-bold text-emerald-700 bg-white"
                  >
                    {label}
                  </a>
                ) : (
                  <span key={k} className="px-2 py-1 rounded-lg border text-[10px] font-bold text-slate-400">
                    {label}: —
                  </span>
                )
              )}
            </div>
            <div className="flex flex-wrap gap-2 items-center">
              <ApproveRejectControls
                status={d.status}
                entityName={`delivery partner “${d.name || d.phone || 'rider'}”`}
                onApprove={async () => {
                  const res = await patchAdminDeliveryPartner(d._id, {
                    status: 'approved',
                    statusReason: 'Approved by admin'
                  });
                  setRiderDetail(pickData(res) || { ...d, status: 'approved' });
                  notify('Rider approved');
                  refresh();
                }}
                onReject={async (statusReason) => {
                  const res = await patchAdminDeliveryPartner(d._id, {
                    status: 'rejected',
                    statusReason
                  });
                  setRiderDetail(pickData(res) || { ...d, status: 'rejected' });
                  notify('Rider rejected');
                  refresh();
                }}
              />
              <div className="flex items-center gap-2 px-2">
                <span className="text-[10px] font-black text-slate-500 uppercase">Active</span>
                <OnOffSwitch
                  checked={d.isActive !== false && d.status !== 'inactive'}
                  title={d.isActive === false || d.status === 'inactive' ? 'Reactivate' : 'Set inactive'}
                  onChange={(next) => {
                    if (!next) {
                      const reason = prompt('Inactive reason') || 'Deactivated by admin';
                      return patchAdminDeliveryPartner(d._id, {
                        status: 'inactive',
                        isActive: false,
                        statusReason: reason
                      }).then(refresh);
                    }
                    return patchAdminDeliveryPartner(d._id, {
                      status: 'approved',
                      isActive: true,
                      statusReason: 'Reactivated'
                    }).then(refresh);
                  }}
                />
              </div>
            </div>
          </div>
        );
      }
      return (
        <PanelTable
          cols={[
            {
              key: 'applicationId',
              label: 'Application ID',
              render: (r) => (
                <span
                  className="font-mono text-[10px] font-bold text-slate-700 max-w-[120px] truncate block"
                  title={r._id ? String(r._id) : ''}
                >
                  {r._id ? String(r._id) : '—'}
                </span>
              )
            },
            { key: 'name', label: 'Name' },
            { key: 'phone', label: 'Phone' },
            { key: 'fullAddress', label: 'Address', render: (r) => r.fullAddress || r.city || '—' },
            { key: 'status', label: 'Status' },
            { key: 'successfulDeliveries', label: 'OK' },
            { key: 'failedDeliveries', label: 'Failed' },
            { key: 'codOrders', label: 'COD' },
            { key: 'complaintCount', label: 'Complaints' },
            {
              key: 'actions',
              label: 'Actions',
              render: (r) => (
                <span className="flex gap-1 flex-wrap items-center" onClick={(e) => e.stopPropagation()}>
                  <Btn onClick={() => setRiderDetail(r)}>Details / docs</Btn>
                  <ApproveRejectControls
                    status={r.status}
                    entityName={`delivery partner “${r.name || r.phone || 'rider'}”`}
                    stopPropagation
                    onApprove={async () => {
                      await patchAdminDeliveryPartner(r._id, {
                        status: 'approved',
                        statusReason: 'Approved by admin'
                      });
                      notify('Rider approved');
                      refresh();
                    }}
                    onReject={async (statusReason) => {
                      await patchAdminDeliveryPartner(r._id, {
                        status: 'rejected',
                        statusReason
                      });
                      notify('Rider rejected');
                      refresh();
                    }}
                  />
                  <OnOffSwitch
                    checked={r.isActive !== false}
                    title={r.isActive === false ? 'Activate rider' : 'Deactivate rider'}
                    onChange={(next) =>
                      patchAdminDeliveryPartner(r._id, {
                        isActive: next,
                        status: next ? 'approved' : 'inactive'
                      }).then(refresh)
                    }
                  />
                </span>
              )
            }
          ]}
          rows={riders}
          onRowClick={(r) => setRiderDetail(r)}
        />
      );
    }

    if (tab === 'franchises_pins') {
      return (
        <div className="space-y-4 max-w-5xl">
          <PendingFranchisePinsBox />
        </div>
      );
    }

    if (tab === 'franchises_create') {
      return (
        <AdminCreateFranchiseForm
          notify={notify}
          goTo={goTo}
          createAdminFranchise={createAdminFranchise}
        />
      );
    }

    if (tab === 'franchises') {
      if (franchiseDetail) {
        const f = franchiseDetail;
        return (
          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <Btn onClick={() => setFranchiseDetail(null)}>← Back</Btn>
              <h2 className="font-black text-slate-900">{f.name}</h2>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
              <p className="text-[10px] font-black uppercase tracking-wide text-emerald-700">
                Application ID
              </p>
              <p className="mt-1 font-mono text-base sm:text-lg font-black text-emerald-950 break-all">
                {f.applicationId || (f._id ? String(f._id) : '—')}
              </p>
            </div>
            <div className="grid sm:grid-cols-2 gap-2 text-xs font-semibold text-slate-700">
              <p>Applied: {f.createdAt ? new Date(f.createdAt).toLocaleString() : '—'}</p>
              <p>Owner: {f.ownerName || '—'}</p>
              <p>Phone: {f.phone}</p>
              <p>Email: {f.email || '—'}</p>
              <p>City: {f.city}</p>
              <p className="sm:col-span-2">Address: {f.address || '—'}</p>
              <p>Experience: {f.businessExperience || '—'}</p>
              <p>Message: {f.message || '—'}</p>
              <p className="sm:col-span-2">
                Promoters:{' '}
                {(f.promoters || [])
                  .map((p) => `${p.name || '—'} (${p.phone || '—'})`)
                  .join(' · ') || '—'}
              </p>
              <p className="flex items-center gap-2">
                Status: {f.status} · Active:{' '}
                <OnOffSwitch
                  checked={!!f.isActive}
                  onChange={(next) =>
                    patchAdminFranchise(f._id, { isActive: next }).then(() => {
                      notify(next ? 'Franchise activated' : 'Franchise deactivated');
                      refresh();
                    })
                  }
                />
              </p>
              <p>Fee: {money(f.franchiseFee)} · GST: {money(f.gstAmount)}</p>
              <p>Delivery commission: {f.deliveryCommissionPct ?? 0}%</p>
              <p>
                Bank: {f.bankAccountHolder || '—'} / {f.bankAccountNumber || '—'} / {f.bankIfsc || '—'}
              </p>
              <p>
                Bank change: {f.pendingBankChange?.status || 'none'}
                {f.pendingBankChange?.status === 'pending'
                  ? ` → ${f.pendingBankChange.accountHolder} ${f.pendingBankChange.accountNumber}`
                  : ''}
              </p>
              <p className="sm:col-span-2">PINs: {(f.pinCodes || []).join(', ') || '—'}</p>
              <p className="sm:col-span-2">
                Agreement:{' '}
                {f.agreementUrl ? (
                  <a href={f.agreementUrl} target="_blank" rel="noreferrer" className="text-emerald-700 font-black">
                    Open
                  </a>
                ) : (
                  '—'
                )}
              </p>
            </div>
            <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
              <h3 className="text-sm font-black text-slate-900">1. Application decision</h3>
              <p className="text-[11px] font-semibold text-slate-500">
                Franchise registration approve / reject
              </p>
              <ApproveRejectControls
                status={f.status}
                approveLabel="Approve application"
                rejectLabel="Reject application"
                entityName={`franchise “${f.name || f.ownerName || f.applicationId || 'application'}”`}
                onApprove={async () => {
                  const res = await patchAdminFranchise(f._id, { status: 'approved' });
                  const updated = pickData(res) || { ...f, status: 'approved', isActive: true };
                  setFranchiseDetail(updated);
                  notify('Franchise approved');
                  refresh();
                  loadAdminInbox();
                }}
                onReject={async (decisionNote) => {
                  const res = await patchAdminFranchise(f._id, {
                    status: 'rejected',
                    decisionNote
                  });
                  const updated = pickData(res) || { ...f, status: 'rejected', isActive: false };
                  setFranchiseDetail(updated);
                  notify('Franchise rejected');
                  refresh();
                  loadAdminInbox();
                }}
              />
            </section>

            <section
              className={`rounded-xl border p-4 space-y-2 ${f.pendingBankChange?.status === 'pending'
                ? 'border-amber-300 bg-amber-50'
                : 'border-slate-200 bg-white'
                }`}
            >
              <h3 className="text-sm font-black text-slate-900">2. Bank change decision</h3>
              {f.pendingBankChange?.status === 'pending' ? (
                <>
                  <p className="text-[11px] font-semibold text-amber-900">
                    Pending request → {f.pendingBankChange.accountHolder || '—'} ·{' '}
                    {f.pendingBankChange.accountNumber || '—'} · {f.pendingBankChange.ifsc || '—'}
                  </p>
                  <ApproveRejectControls
                    status="pending"
                    approveLabel="Approve bank change"
                    rejectLabel="Reject bank change"
                    entityName="this bank change request"
                    onApprove={async () => {
                      const res = await patchAdminFranchise(f._id, { bankDecision: 'approved' });
                      setFranchiseDetail(pickData(res) || f);
                      notify('Bank change approved');
                      refresh();
                      loadAdminInbox();
                    }}
                    onReject={async (decisionNote) => {
                      const res = await patchAdminFranchise(f._id, {
                        bankDecision: 'rejected',
                        decisionNote
                      });
                      setFranchiseDetail(pickData(res) || f);
                      notify('Bank change rejected');
                      refresh();
                      loadAdminInbox();
                    }}
                  />
                </>
              ) : (
                <p className="text-[11px] font-semibold text-slate-500">
                  No pending bank change
                  {f.pendingBankChange?.status && f.pendingBankChange.status !== 'none'
                    ? ` (last: ${f.pendingBankChange.status})`
                    : ''}
                  .
                </p>
              )}
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
              <h3 className="text-sm font-black text-slate-900">3. Other actions</h3>
              <div className="flex flex-wrap gap-2">
                <Btn
                  onClick={() => {
                    const pct = prompt(
                      'Delivery commission %',
                      String(f.deliveryCommissionPct ?? 0)
                    );
                    if (pct == null) return;
                    patchAdminFranchise(f._id, { deliveryCommissionPct: Number(pct) }).then(() => {
                      notify('Commission updated');
                      refresh();
                    });
                  }}
                >
                  Set commission %
                </Btn>
                <Btn
                  onClick={() => {
                    const url = prompt('Agreement URL / file link', f.agreementUrl || '');
                    if (url == null) return;
                    patchAdminFranchise(f._id, { agreementUrl: url }).then(() => {
                      notify('Agreement saved');
                      refresh();
                    });
                  }}
                >
                  Set agreement
                </Btn>
                <Btn
                  onClick={() =>
                    openEarnings({ partyType: 'franchise', partyId: f._id, partyName: f.name })
                  }
                >
                  Earnings payout
                </Btn>
              </div>
            </section>
            <h3 className="font-black text-sm">Earlier fee payments</h3>
            <p className="text-[11px] font-semibold text-slate-500">
              New franchise earnings are paid from Earnings payouts, separate from COD deposits.
            </p>
            <PanelTable
              cols={[
                { key: 'paidAt', label: 'Date', render: (r) => (r.paidAt ? new Date(r.paidAt).toLocaleString() : '—') },
                { key: 'amount', label: 'Amount', render: (r) => money(r.amount) },
                { key: 'note', label: 'Note' }
              ]}
              rows={f.paymentHistory || []}
            />
          </div>
        );
      }
      return (
        <div className="space-y-4">
          {Number(adminBadges.franchisePendingBank || 0) > 0 ? (
            <div className="w-full rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-950">
              {adminBadges.franchisePendingBank} bank change request
              {adminBadges.franchisePendingBank === 1 ? '' : 's'} waiting — open franchise Details to Approve /
              Reject
            </div>
          ) : null}
          {pendingPinCount > 0 ? (
            <button
              type="button"
              onClick={() => goTo('franchises_pins')}
              className="w-full text-left rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900 hover:bg-amber-100"
            >
              {pendingPinCount} PIN approval request{pendingPinCount === 1 ? '' : 's'} waiting → open PIN approvals
            </button>
          ) : null}
          <PanelTable
            cols={[
              {
                key: 'applicationId',
                label: 'Application ID',
                render: (r) => (
                  <span
                    className="font-mono text-[10px] font-bold text-slate-700 max-w-[140px] truncate block"
                    title={r.applicationId || (r._id ? String(r._id) : '')}
                  >
                    {r.applicationId || (r._id ? String(r._id) : '—')}
                  </span>
                )
              },
              { key: 'name', label: 'Name' },
              { key: 'ownerName', label: 'Applicant' },
              { key: 'phone', label: 'Phone' },
              { key: 'city', label: 'City' },
              { key: 'status', label: 'Status' },
              { key: 'franchiseFee', label: 'Fee', render: (r) => money(r.franchiseFee) },
              { key: 'gstAmount', label: 'GST', render: (r) => money(r.gstAmount) },
              {
                key: 'comm',
                label: 'Del %',
                render: (r) => `${r.deliveryCommissionPct ?? 0}%`
              },
              {
                key: 'pins',
                label: 'PINs',
                render: (r) => (r.pinCodes || []).slice(0, 3).join(', ') + ((r.pinCodes?.length || 0) > 3 ? '…' : '')
              },
              {
                key: 'actions',
                label: 'Actions',
                render: (r) => (
                  <span className="flex gap-1 flex-wrap" onClick={(e) => e.stopPropagation()}>
                    <Btn onClick={() => setFranchiseDetail(r)}>Details</Btn>
                    <Btn
                      onClick={() =>
                        openEarnings({ partyType: 'franchise', partyId: r._id, partyName: r.name })
                      }
                    >
                      Earnings payout
                    </Btn>
                    <OnOffSwitch
                      checked={!!r.isActive}
                      title={r.isActive ? 'Deactivate franchise' : 'Activate franchise'}
                      onChange={(next) => patchAdminFranchise(r._id, { isActive: next }).then(refresh)}
                    />
                  </span>
                )
              }
            ]}
            rows={franchises}
            onRowClick={(r) => setFranchiseDetail(r)}
          />
        </div>
      );
    }

    if (tab === 'products_pending') {
      const Detail = ({ label, value, emphasize }) => (
        <div className="min-w-0">
          <p className="text-[10px] font-black uppercase tracking-wide text-slate-400">{label}</p>
          <p
            className={`text-[12px] font-semibold mt-0.5 break-words ${emphasize ? 'text-emerald-700 font-black text-sm' : 'text-slate-800'
              }`}
          >
            {value ?? '—'}
          </p>
        </div>
      );

      return (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10px] font-extrabold px-2 py-1 rounded-full bg-amber-100 text-amber-800">
              {pendingProducts.length} pending
            </span>
          </div>
          {pendingProducts.length === 0 ? (
            <div className="rounded-xl border bg-white p-8 text-center text-xs font-bold text-slate-400">
              No products awaiting approval
            </div>
          ) : (
            <div className="space-y-4">
              {pendingProducts.map((r) => {
                const sell =
                  r.sellingPrice ??
                  r.listings?.[0]?.price ??
                  (Array.isArray(r.listings)
                    ? r.listings.map((x) => Number(x.price)).find((n) => n > 0)
                    : null);
                const stockQty = r.stockQuantity ?? r.stock ?? r.listings?.[0]?.stockQuantity;
                const discount =
                  r.discountPercent != null
                    ? r.discountPercent
                    : sell != null && Number(r.mrp) > Number(sell)
                      ? Math.round(((Number(r.mrp) - Number(sell)) / Number(r.mrp)) * 100)
                      : 0;
                const photos = [
                  r.photoUrl,
                  ...(Array.isArray(r.photos) ? r.photos : [])
                ].filter(Boolean);
                const uniquePhotos = [...new Set(photos)];

                return (
                  <div
                    key={r._id}
                    className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-sm"
                  >
                    <div className="grid lg:grid-cols-[200px_1fr] gap-0">
                      <div className="bg-slate-50 border-b lg:border-b-0 lg:border-r border-slate-100 p-3 space-y-2">
                        <button
                          type="button"
                          className="block w-full group relative"
                          title="Click to zoom"
                          onClick={() =>
                            uniquePhotos[0] &&
                            setAttachmentPreview({
                              url: resolveAttachmentUrl(uniquePhotos[0]),
                              title: r.name || 'Product photo'
                            })
                          }
                        >
                          <img
                            src={uniquePhotos[0] || ''}
                            alt={r.name || 'Product'}
                            className="w-full aspect-square max-h-52 object-contain rounded-xl border border-slate-200 bg-white cursor-zoom-in"
                            onError={(e) => {
                              e.currentTarget.style.visibility = 'hidden';
                            }}
                          />
                          <span className="absolute bottom-2 left-1/2 -translate-x-1/2 text-[10px] font-bold bg-slate-900/70 text-white px-2 py-0.5 rounded-lg opacity-0 group-hover:opacity-100">
                            Zoom
                          </span>
                        </button>
                        {uniquePhotos.length > 1 ? (
                          <div className="flex gap-1.5 overflow-x-auto">
                            {uniquePhotos.slice(1, 5).map((url) => (
                              <button
                                key={url}
                                type="button"
                                title="Click to zoom"
                                onClick={() =>
                                  setAttachmentPreview({
                                    url: resolveAttachmentUrl(url),
                                    title: r.name || 'Product photo'
                                  })
                                }
                                className="shrink-0"
                              >
                                <img
                                  src={url}
                                  alt=""
                                  className="w-12 h-12 rounded-lg object-cover border border-slate-200 bg-white cursor-zoom-in"
                                />
                              </button>
                            ))}
                          </div>
                        ) : null}
                      </div>

                      <div className="p-4 space-y-4 min-w-0">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-[10px] font-black uppercase tracking-wide text-amber-700">
                              Awaiting approval
                            </p>
                            <h3 className="font-black text-lg text-slate-900 leading-tight mt-0.5">
                              {r.name || 'Untitled product'}
                            </h3>
                            <p className="text-[11px] font-semibold text-slate-500 mt-1">
                              Submitted{' '}
                              {r.createdAt
                                ? new Date(r.createdAt).toLocaleString('en-IN')
                                : '—'}
                            </p>
                          </div>
                          <ApproveRejectControls
                            className="flex-col items-stretch sm:items-end shrink-0"
                            status={r.approvalStatus || 'pending'}
                            entityName={`product “${r.name || 'item'}”`}
                            onApprove={async () => {
                              await patchProductApproval(r._id, 'approved');
                              notify(
                                `Approved “${r.name}” for ${r.storeName || r.sellerName || 'seller'}`
                              );
                              refresh();
                            }}
                            onReject={async (reason) => {
                              await patchProductApproval(r._id, 'rejected', reason);
                              notify(`Rejected “${r.name}”: ${reason}`);
                              refresh();
                            }}
                          />
                        </div>

                        <div className="rounded-xl border border-slate-100 bg-slate-50/80 p-3">
                          <p className="text-[10px] font-black uppercase tracking-wide text-slate-500 mb-2">
                            Product details
                          </p>
                          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                            <Detail label="Brand" value={r.brand || '—'} />
                            <Detail label="Unit / pack size" value={r.unit || '—'} />
                            <Detail label="SKU" value={r.sku || '—'} />
                            <Detail label="Category" value={r.categoryId?.name || '—'} />
                            <Detail label="Subcategory" value={r.subcategoryId?.name || '—'} />
                            <Detail label="MRP" value={money(r.mrp)} />
                            <Detail
                              label="Selling price"
                              value={sell != null ? money(sell) : 'Not set'}
                              emphasize
                            />
                            <Detail
                              label="Discount"
                              value={discount > 0 ? `${discount}% off` : '—'}
                            />
                            <Detail
                              label="Stock quantity"
                              value={stockQty != null ? String(stockQty) : '—'}
                            />
                            <Detail
                              label="Availability"
                              value={
                                r.listings?.[0]?.isAvailable === false
                                  ? 'Out of stock / hidden'
                                  : 'Listed as available'
                              }
                            />
                          </div>
                        </div>

                        <ProductReturnSettingsEditor
                          key={r._id}
                          product={r}
                          allowLock
                          onSaved={() => {
                            notify('Return settings saved');
                            refresh();
                          }}
                          onError={notify}
                        />
                        <div>
                          <p className="text-[10px] font-black uppercase tracking-wide text-slate-500 mb-1">
                            Description
                          </p>
                          <p className="text-[12px] font-semibold text-slate-700 whitespace-pre-wrap rounded-xl border border-slate-100 bg-white px-3 py-2.5">
                            {r.description?.trim() || 'No description provided'}
                          </p>
                        </div>

                        <div className="rounded-xl border border-indigo-100 bg-indigo-50/60 p-3">
                          <p className="text-[10px] font-black uppercase tracking-wide text-indigo-600 mb-2">
                            Seller & store
                          </p>
                          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                            <Detail
                              label="Seller name"
                              value={r.sellerName || r.submittedBy?.name || 'Unknown'}
                            />
                            <Detail
                              label="Seller phone"
                              value={r.sellerPhone || r.submittedBy?.phone || '—'}
                            />
                            <Detail
                              label="Seller email"
                              value={r.submittedBy?.email || '—'}
                            />
                            <Detail
                              label="Store name"
                              value={r.storeName || r.sellerStore?.name || '—'}
                            />
                            <Detail
                              label="Store city / PIN"
                              value={
                                [
                                  r.storeCity || r.sellerStore?.city,
                                  r.storePincode || r.sellerStore?.pincode
                                ]
                                  .filter(Boolean)
                                  .join(' · ') || '—'
                              }
                            />
                            <Detail
                              label="Store phone"
                              value={r.storePhone || r.sellerStore?.phone || '—'}
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      );
    }

    if (tab === 'products_create') {
      return (
        <div className="space-y-4 max-w-3xl">
          <form
            className="grid sm:grid-cols-2 gap-2 p-4 rounded-xl border border-slate-200 bg-white"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!prodCatId || !prodSubId || !prodPhotos.length) {
                notify('Category, subcategory & at least one photo required');
                return;
              }
              const fd = new FormData(e.target);
              const unit = String(fd.get('unit') || '').trim();
              if (!unit) {
                notify('Enter quantity and select unit type');
                return;
              }
              const mrpRaw = fd.get('mrp');
              const mrp =
                mrpRaw !== '' && mrpRaw != null && Number(mrpRaw) > 0 ? Number(mrpRaw) : null;
              if (mrp == null) {
                notify('MRP required for master catalogue product');
                return;
              }
              const returns = returnSettingsPayload(returnDraft, { includeLock: true });
              if (!returns.ok) {
                notify(returns.message);
                return;
              }
              try {
                await createProduct({
                  name: fd.get('name'),
                  brand: fd.get('brand') || '',
                  sku: fd.get('sku') || '',
                  unit,
                  mrp,
                  description: fd.get('description') || '',
                  photoUrl: prodPhotos[0],
                  photos: prodPhotos,
                  categoryId: prodCatId,
                  subcategoryId: prodSubId,
                  approvalStatus: 'approved',
                  isActive: true,
                  ...returns.payload
                });
                notify('Master product created');
                e.target.reset();
                setReturnDraft(emptyReturnDraft());
                setProdPhotos([]);
                goTo('products');
              } catch (err) {
                notify(err.message);
              }
            }}
          >
            <h3 className="sm:col-span-2 font-black text-sm text-slate-800">Create master product</h3>
            <p className="sm:col-span-2 text-[11px] font-semibold text-slate-500">
              Status: Approved &amp; active. Selling price / stock sellers set when they list from
              Master Catalogue. Pack size = 1 kg / 500 ml (not clothing S/M/L).
            </p>
            <FormField label="Product name *">
              <input name="name" className={inputCls} required />
            </FormField>
            <FormField label="Brand (optional)">
              <input name="brand" className={inputCls} />
            </FormField>
            <FormField label="SKU (optional)">
              <input name="sku" className={inputCls} placeholder="e.g. RICE-1KG-001" />
            </FormField>
            <FormField label="MRP (₹) *">
              <input name="mrp" type="number" min={1} className={inputCls} required />
            </FormField>
            <div className="sm:col-span-2">
              <p className="text-[10px] font-black uppercase tracking-wide text-slate-500 mb-1">
                Unit / pack size *
              </p>
              <UnitPackFields
                required
                defaultUnit="1 pc"
                inputClassName={inputCls}
                labelClassName="text-[10px] font-black uppercase tracking-wide text-slate-500 block mb-1"
              />
            </div>
            <FormField label="Main category *">
              <SearchableSelect
                options={mainCategories.map((c) => ({ value: c._id, label: c.name }))}
                value={prodCatId}
                onChange={(v) => {
                  setProdCatId(v);
                  setProdSubId('');
                }}
                placeholder="Search category…"
                required
              />
            </FormField>
            <FormField label="Subcategory *">
              <SearchableSelect
                options={subForMain.map((c) => ({ value: c._id, label: c.name }))}
                value={prodSubId}
                onChange={setProdSubId}
                placeholder="Search subcategory…"
                required
              />
            </FormField>
            <ReturnSettingsFields
              value={returnDraft}
              onChange={setReturnDraft}
              showLock
              inputClassName={inputCls}
            />
            <div className="sm:col-span-2 space-y-2">
              <p className="text-sm font-medium text-slate-700">Product images *</p>
              <div className="image-upload-row">
                {prodPhotos.map((url, idx) => (
                  <div key={`${url}-${idx}`} className="relative w-24 h-24">
                    <img
                      src={url}
                      alt=""
                      className="w-24 h-24 rounded-lg object-cover border"
                    />
                    {idx === 0 ? (
                      <span className="absolute left-1 top-1 text-[8px] font-black bg-indigo-600 text-white px-1 rounded">
                        Main
                      </span>
                    ) : null}
                    <button
                      type="button"
                      className="absolute -right-1 -top-1 w-5 h-5 rounded-full bg-rose-600 text-white text-[10px] font-black"
                      onClick={() => setProdPhotos((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      ×
                    </button>
                  </div>
                ))}
                <ImageUploadTile
                  label="Add Images"
                  multiple
                  disabled={prodPhotosUploading}
                  onFiles={async (files) => {
                    const images = files.filter((f) => f?.type?.startsWith('image/'));
                    if (!images.length) return;
                    setProdPhotosUploading(true);
                    try {
                      const uploaded = [];
                      for (const file of images) {
                        const ready = await prepareUploadFile(file);
                        const res = await uploadPublicFile(ready, { folder: 'product-photos' });
                        if (res?.url) uploaded.push(res.url);
                      }
                      if (uploaded.length) {
                        setProdPhotos((prev) => [...prev, ...uploaded]);
                        notify(`${uploaded.length} image(s) added`);
                      }
                    } catch (err) {
                      notify(err.message || 'Upload failed — max 500 KB each');
                    } finally {
                      setProdPhotosUploading(false);
                    }
                  }}
                />
              </div>
              <UploadLimitHint />
            </div>
            <FormField label="Description" className="sm:col-span-2">
              <textarea name="description" className={inputCls} rows={2} />
            </FormField>
            <div className="sm:col-span-2 flex gap-2">
              <Btn type="submit" variant="primary" disabled={prodPhotosUploading || !prodPhotos.length}>
                Create
              </Btn>
              <Btn type="button" onClick={() => goTo('products')}>
                Cancel
              </Btn>
            </div>
          </form>
        </div>
      );
    }

    if (tab === 'products') {
      const sellerOptions = [
        { value: '', label: 'All sellers' },
        ...sellers
          .map((s) => {
            const ownerId = s.ownerId?._id || s.ownerId;
            if (!ownerId) return null;
            const ownerName = s.ownerId?.name || s.ownerName || '';
            const phone = s.ownerId?.phone || s.phone || '';
            return {
              value: String(ownerId),
              label: `${s.name || 'Store'}${ownerName ? ` · ${ownerName}` : ''}${phone ? ` · ${phone}` : ''}`,
              keywords: `${s.name || ''} ${ownerName} ${phone} ${s.city || ''}`
            };
          })
          .filter(Boolean)
      ].filter((o, i, arr) => arr.findIndex((x) => String(x.value) === String(o.value)) === i);

      return (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2 items-end">
            <FormField label="Search name / brand" className="max-w-[220px]">
              <input
                className={inputCls}
                value={productSearchInput}
                onChange={(e) => setProductSearchInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  const q = productSearchInput.trim();
                  setProductFilter((p) => ({ ...p, q }));
                  fetchProductsAjax({
                    q,
                    approvalStatus: productFilter.approvalStatus,
                    isActive: productFilter.isActive,
                    sellerId: productFilter.sellerId
                  });
                }}
              />
            </FormField>
            <FormField label="Seller / store" className="min-w-[200px] max-w-[260px]">
              <SearchableSelect
                options={sellerOptions}
                value={productFilter.sellerId}
                onChange={(sellerId) => {
                  setProductFilter((p) => ({ ...p, sellerId }));
                  fetchProductsAjax({
                    q: productSearchInput.trim(),
                    approvalStatus: productFilter.approvalStatus,
                    isActive: productFilter.isActive,
                    sellerId
                  });
                }}
                placeholder="Filter by seller…"
              />
            </FormField>
            <FormField label="Approval" className="max-w-[140px]">
              <select
                className={inputCls}
                value={productFilter.approvalStatus}
                onChange={(e) => {
                  const approvalStatus = e.target.value;
                  setProductFilter((p) => ({ ...p, approvalStatus }));
                  fetchProductsAjax({
                    q: productSearchInput.trim(),
                    approvalStatus,
                    isActive: productFilter.isActive,
                    sellerId: productFilter.sellerId
                  });
                }}
              >
                <option value="">All</option>
                <option value="approved">Approved</option>
                <option value="pending">Pending</option>
                <option value="rejected">Rejected</option>
              </select>
            </FormField>
            <Btn
              onClick={() => {
                const q = productSearchInput.trim();
                setProductFilter((p) => ({ ...p, q }));
                fetchProductsAjax({
                  q,
                  approvalStatus: productFilter.approvalStatus,
                  isActive: productFilter.isActive,
                  sellerId: productFilter.sellerId
                });
              }}
            >
              Apply filter
            </Btn>
            {productSearching ? (
              <span className="text-[10px] font-bold text-slate-500">Searching…</span>
            ) : productSearchInput.trim().length === 1 ? (
              <span className="text-[10px] font-bold text-amber-700">Type at least 2 characters</span>
            ) : null}
            {pendingProducts.length > 0 ? (
              <Btn onClick={() => goTo('products_pending')}>{pendingProducts.length} pending →</Btn>
            ) : null}
            <Btn variant="primary" onClick={() => goTo('products_create')}>
              Add product
            </Btn>
          </div>
          <PanelTable
            cols={[
              {
                key: 'photo',
                label: 'Photo',
                render: (r) => (
                  <button
                    type="button"
                    title="Zoom photo"
                    onClick={(e) => {
                      e.stopPropagation();
                      const url = r.photoUrl || r.photos?.[0];
                      if (!url) return;
                      setAttachmentPreview({
                        url: resolveAttachmentUrl(url),
                        title: r.name || 'Product photo'
                      });
                    }}
                  >
                    <img
                      src={r.photoUrl || r.photos?.[0] || ''}
                      alt=""
                      className="w-10 h-10 rounded-lg object-cover border bg-slate-50 cursor-zoom-in"
                    />
                  </button>
                )
              },
              {
                key: 'name',
                label: 'Product',
                render: (r) => (
                  <span>
                    <span className="font-black text-slate-900 block">{r.name}</span>
                    <span className="text-[10px] font-semibold text-slate-500">
                      {r.brand || '—'} · {r.unit || '—'} ·{' '}
                      {r.categoryId?.name || '—'}/{r.subcategoryId?.name || '—'}
                    </span>
                  </span>
                )
              },
              {
                key: 'seller',
                label: 'Seller / Store',
                render: (r) => (
                  <span className="text-[11px] font-semibold text-slate-700">
                    <span className="block font-black text-slate-900">
                      {r.sellerName || r.submittedBy?.name || 'Admin / Master'}
                    </span>
                    <span className="block text-slate-500">
                      {r.storeName || r.sellerStore?.name || '—'}
                      {r.storeCity || r.sellerStore?.city
                        ? ` · ${r.storeCity || r.sellerStore?.city}`
                        : ''}
                    </span>
                    <span className="block text-slate-400">
                      {r.sellerPhone || r.submittedBy?.phone || ''}
                    </span>
                  </span>
                )
              },
              { key: 'mrp', label: 'MRP', render: (r) => money(r.mrp ?? r.price) },
              {
                key: 'sellingPrice',
                label: 'Selling',
                render: (r) =>
                  r.sellingPrice != null || r.listings?.[0]?.price != null
                    ? money(r.sellingPrice ?? r.listings?.[0]?.price)
                    : '—'
              },
              { key: 'stock', label: 'Stock', render: (r) => r.stock ?? r.inventory ?? '—' },
              { key: 'approvalStatus', label: 'Approval' },
              {
                key: 'isActive',
                label: 'Active',
                render: (r) => (
                  <OnOffSwitch
                    checked={!!r.isActive}
                    title={r.isActive ? 'Turn off' : 'Turn on'}
                    onChange={(next) => updateProduct(r._id, { isActive: next }).then(refresh)}
                  />
                )
              },
              {
                key: 'actions',
                label: 'Actions',
                render: (r) => (
                  <span className="flex gap-1 flex-wrap items-center">
                    <Btn
                      variant="primary"
                      onClick={(e) => {
                        e?.stopPropagation?.();
                        setProductDetail(r);
                      }}
                    >
                      Details
                    </Btn>
                    <ApproveRejectControls
                      status={r.approvalStatus || 'pending'}
                      entityName={`product “${r.name || 'item'}”`}
                      stopPropagation
                      onApprove={async () => {
                        await patchProductApproval(r._id, 'approved');
                        notify(`Approved “${r.name}”`);
                        refresh();
                      }}
                      onReject={async (reason) => {
                        await patchProductApproval(r._id, 'rejected', reason);
                        notify(`Rejected “${r.name}”: ${reason}`);
                        refresh();
                      }}
                    />
                    <Btn
                      onClick={() => {
                        const name = prompt('Product name', r.name || '');
                        if (name == null) return;
                        const mrp = prompt('MRP / price', String(r.mrp ?? r.price ?? ''));
                        if (mrp == null) return;
                        const description = prompt('Description', r.description || '');
                        updateProduct(r._id, {
                          name,
                          mrp: Number(mrp),
                          description: description ?? r.description
                        }).then(() => {
                          notify('Product updated');
                          refresh();
                        });
                      }}
                    >
                      Edit
                    </Btn>
                    <Btn
                      variant="danger"
                      onClick={async () => {
                        const ok = await askConfirm(
                          `Delete product "${r.name || 'this item'}"? This cannot be undone.`,
                          'Delete product'
                        );
                        if (!ok) return;
                        try {
                          await deleteProduct(r._id);
                          notify('Product deleted');
                          refresh();
                        } catch (err) {
                          notify(err.message);
                        }
                      }}
                    >
                      Delete
                    </Btn>
                  </span>
                )
              }
            ]}
            rows={products}
            onRowClick={(r) => setProductDetail(r)}
          />
        </div>
      );
    }

    if (tab === 'orders') {
      if (orderDetail) {
        const o = orderDetail;
        const cancel = o.cancellationRequest || {};
        return (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Btn onClick={() => setOrderDetail(null)}>← Back</Btn>
              <h2 className="font-black text-slate-900">{o.orderNumber}</h2>
              <span className="text-xs font-bold text-slate-500">{o.status}</span>
            </div>
            <div className="grid sm:grid-cols-2 gap-2 text-xs font-semibold text-slate-700">
              <p>Customer: {o.customerName} · {o.customerPhone}</p>
              <p>Store: {o.storeId?.name || '—'}</p>
              <p className="sm:col-span-2">Address: {o.deliveryAddress}</p>
              <p>Pay: {o.paymentMode} / {o.paymentStatus}</p>
              <p>Txn: {o.paymentTxnId || '—'}</p>
              <p>Items: {money(o.itemsTotal)} · Delivery: {money(o.deliveryFee)}</p>
              <p>
                GST: {money(o.gstAmount)} ({o.gstPct || 0}%) · Seller fee: {money(o.platformFee)} · Delivery:{' '}
                {money(o.deliveryFee)}
              </p>
              <p>
                Franchise commission: {money(o.franchiseCommission)}
                {o.franchiseCommissionPct ? ` (${o.franchiseCommissionPct}%)` : ''}
                {o.franchiseCommissionPosted ? ' · posted' : o.franchiseCommission ? ' · pending complete' : ''}
              </p>
              <p>Discount: {money(o.discountAmount)} · Wallet: {money(o.walletUsed)}</p>
              <p className="font-black">Grand total: {money(o.grandTotal)}</p>
              <p>OTP on file: {o.otpCode ? '••••' : '—'}</p>
            </div>
            <PanelTable
              cols={[
                { key: 'productName', label: 'Item' },
                { key: 'quantity', label: 'Qty' },
                { key: 'unitPrice', label: 'Unit', render: (r) => money(r.unitPrice) },
                { key: 'totalPrice', label: 'Total', render: (r) => money(r.totalPrice) }
              ]}
              rows={o.items || []}
            />
            {cancel.requested || cancel.status === 'pending' || cancel.status === 'approved' || cancel.status === 'rejected' ? (
              <div className="p-3 rounded-xl border border-amber-200 bg-amber-50 space-y-2">
                <p className="text-xs font-black text-amber-900">Cancellation request</p>
                <p className="text-xs font-semibold text-amber-800">{cancel.reason || '—'}</p>
                <ApproveRejectControls
                  status={cancel.status || 'pending'}
                  approveLabel="Approve cancel"
                  rejectLabel="Reject cancel"
                  entityName="this cancellation request"
                  onApprove={async () => {
                    await patchAdminOrder(o._id, {
                      cancellationDecision: 'approved',
                      adminNote: 'Approved by admin'
                    });
                    notify('Cancellation approved');
                    refresh();
                  }}
                  onReject={async (adminNote) => {
                    await patchAdminOrder(o._id, {
                      cancellationDecision: 'rejected',
                      adminNote
                    });
                    notify('Cancellation rejected');
                    refresh();
                  }}
                />
              </div>
            ) : null}
            <div className="flex flex-wrap gap-2 items-center">
              <span className="text-[10px] font-black text-slate-500 uppercase">Update status</span>
              <select
                className={inputCls + ' max-w-[180px]'}
                defaultValue={o.status}
                onChange={(e) =>
                  patchAdminOrder(o._id, { status: e.target.value }).then(() => {
                    notify('Status updated');
                    refresh();
                  })
                }
              >
                {ORDER_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </div>
        );
      }
      return (
        <div className="space-y-3">
          <select
            className={inputCls + ' max-w-xs'}
            value={orderFilter.status}
            onChange={(e) => setOrderFilter((p) => ({ ...p, status: e.target.value }))}
          >
            <option value="">All statuses</option>
            {ORDER_STATUSES.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <PanelTable
            cols={[
              { key: 'orderNumber', label: 'Order #' },
              { key: 'customerName', label: 'Customer' },
              { key: 'status', label: 'Status' },
              {
                key: 'cancel',
                label: 'Cancel req',
                render: (r) =>
                  r.cancellationRequest?.status && r.cancellationRequest.status !== 'none'
                    ? r.cancellationRequest.status
                    : '—'
              },
              { key: 'paymentMode', label: 'Pay mode' },
              { key: 'paymentStatus', label: 'Pay status' },
              { key: 'grandTotal', label: 'Total', render: (r) => money(r.grandTotal) },
              {
                key: 'statusUpd',
                label: 'Update',
                render: (r) => (
                  <select
                    className="border rounded px-1 py-0.5 text-[10px]"
                    defaultValue={r.status}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => patchAdminOrder(r._id, { status: e.target.value }).then(refresh)}
                  >
                    {ORDER_STATUSES.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                )
              }
            ]}
            rows={orders}
            onRowClick={(r) => setOrderDetail(r)}
          />
        </div>
      );
    }

    if (tab === 'payments') {
      return (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <select
              className={inputCls + ' max-w-xs'}
              value={paymentFilter.paymentMode}
              onChange={(e) => setPaymentFilter((p) => ({ ...p, paymentMode: e.target.value }))}
            >
              <option value="">All modes</option>
              <option value="COD">COD</option>
              <option value="UPI">UPI</option>
              <option value="CARD">CARD</option>
            </select>
            <select
              className={inputCls + ' max-w-xs'}
              value={paymentFilter.paymentStatus}
              onChange={(e) => setPaymentFilter((p) => ({ ...p, paymentStatus: e.target.value }))}
            >
              <option value="">All pay status</option>
              <option value="pending">Pending</option>
              <option value="paid">Paid / success</option>
              <option value="failed">Failed</option>
              <option value="refunded">Refunded</option>
            </select>
          </div>
          <PanelTable
            cols={[
              { key: 'orderNumber', label: 'Order' },
              { key: 'paymentMode', label: 'Mode' },
              { key: 'paymentStatus', label: 'Status' },
              {
                key: 'txn',
                label: 'Txn ID',
                render: (r) => r.paymentTxnId || r.transactionId || r.razorpayPaymentId || '—'
              },
              { key: 'storeId', label: 'Seller', render: (r) => r.storeId?.name || '—' },
              { key: 'grandTotal', label: 'Amount', render: (r) => money(r.grandTotal) },
              { key: 'refundStatus', label: 'Refund' },
              {
                key: 'refund',
                label: 'Set refund',
                render: (r) => (
                  <select
                    className="border rounded px-1 text-[10px]"
                    defaultValue={r.refundStatus || 'none'}
                    onChange={(e) => patchAdminOrder(r._id, { refundStatus: e.target.value }).then(refresh)}
                  >
                    <option value="none">none</option>
                    <option value="requested">requested</option>
                    <option value="processed">processed</option>
                    <option value="rejected">rejected</option>
                  </select>
                )
              }
            ]}
            rows={payments}
          />
        </div>
      );
    }

    if (tab === 'commission') {
      const cfg = commission?.config;
      const ordRows = commission?.orders || [];
      return (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-2 p-3 rounded-xl border border-slate-200 bg-white">
            <div>
              <p className="text-[10px] font-black text-slate-500 uppercase">Seller commission %</p>
              <input className={inputCls + ' w-24'} value={commissionPct} onChange={(e) => setCommissionPct(e.target.value)} />
            </div>
            <div>
              <p className="text-[10px] font-black text-slate-500 uppercase">Franchise delivery %</p>
              <input
                className={inputCls + ' w-24'}
                value={franchiseCommissionPct}
                onChange={(e) => setFranchiseCommissionPct(e.target.value)}
              />
            </div>
            <div>
              <p className="text-[10px] font-black text-slate-500 uppercase">Seller registration fee ₹</p>
              <input
                className={inputCls + ' w-28'}
                type="number"
                min="0"
                step="1"
                value={sellerRegistrationFee}
                onChange={(e) => setSellerRegistrationFee(e.target.value)}
              />
            </div>
            <div>
              <p className="text-[10px] font-black text-slate-500 uppercase">Franchise registration fee ₹</p>
              <input
                className={inputCls + ' w-28'}
                type="number"
                min="0"
                step="1"
                value={franchiseRegistrationFee}
                onChange={(e) => setFranchiseRegistrationFee(e.target.value)}
              />
            </div>
            <div>
              <p className="text-[10px] font-black text-slate-500 uppercase">Franchise fee min ₹</p>
              <input
                className={inputCls + ' w-32'}
                type="number"
                min="0"
                step="1"
                value={franchiseFeeMin}
                onChange={(e) => setFranchiseFeeMin(e.target.value)}
              />
            </div>
            <div>
              <p className="text-[10px] font-black text-slate-500 uppercase">Franchise fee max ₹</p>
              <input
                className={inputCls + ' w-32'}
                type="number"
                min="0"
                step="1"
                value={franchiseFeeMax}
                onChange={(e) => setFranchiseFeeMax(e.target.value)}
              />
            </div>
            <Btn
              variant="primary"
              onClick={() =>
                patchAdminCommissionConfig({
                  sellerCommissionPct: Number(commissionPct),
                  franchiseDeliveryCommissionPct: Number(franchiseCommissionPct),
                  sellerRegistrationFee: Number(sellerRegistrationFee),
                  franchiseRegistrationFee: Number(franchiseRegistrationFee),
                  franchiseFeeMin: Number(franchiseFeeMin),
                  franchiseFeeMax: Number(franchiseFeeMax)
                }).then(() => {
                  notify('Config saved');
                  refresh();
                })
              }
            >
              Save config
            </Btn>
            <Btn
              onClick={() =>
                downloadAdminReportCsv({ type: 'commission', range: 'monthly' }).then(() =>
                  notify('Commission CSV downloaded')
                )
              }
            >
              Download report
            </Btn>
            <p className="text-xs font-bold text-slate-600">
              Seller pending: {money(commission?.pendingCommission)} · Paid: {money(commission?.paidCommission)}
            </p>
            <p className="text-xs font-bold text-slate-600">
              Franchise delivery earned: {money(commission?.franchiseCommissionEarned)} · Posted to ledger:{' '}
              {money(commission?.franchiseCommissionPosted)}
            </p>
          </div>
          <p className="text-[11px] font-semibold text-slate-500">
            Franchise commission = delivery fee × franchise % (per-franchise or default). Credits to franchise ledger when
            order is completed.
          </p>
          <PanelTable
            cols={[
              { key: 'orderNumber', label: 'Order' },
              { key: 'storeId', label: 'Store', render: (r) => r.storeId?.name || '—' },
              { key: 'platformFee', label: 'Seller fee', render: (r) => money(r.platformFee) },
              {
                key: 'franchise',
                label: 'Franchise',
                render: (r) => r.franchiseId?.name || '—'
              },
              {
                key: 'franchiseCommission',
                label: 'Franchise ₹',
                render: (r) =>
                  r.franchiseCommission
                    ? `${money(r.franchiseCommission)}${r.franchiseCommissionPosted ? '' : ' (pending)'}`
                    : '—'
              },
              { key: 'commissionPaid', label: 'Seller paid', render: (r) => (r.commissionPaid ? 'Yes' : 'No') },
              {
                key: 'mark',
                label: 'Mark paid',
                render: (r) =>
                  !r.commissionPaid ? (
                    <Btn variant="ok" onClick={() => markCommissionPaid([r._id]).then(refresh)}>
                      Mark paid
                    </Btn>
                  ) : (
                    '—'
                  )
              }
            ]}
            rows={ordRows}
          />
        </div>
      );
    }

    if (tab === 'reports') {
      return (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <select
              className={inputCls + ' max-w-[160px]'}
              value={reports.type}
              onChange={(e) => setReports((p) => ({ ...p, type: e.target.value }))}
            >
              {REPORT_TYPES.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
            <select
              className={inputCls + ' max-w-[120px]'}
              value={reports.range}
              onChange={(e) => setReports((p) => ({ ...p, range: e.target.value }))}
            >
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
              <option value="yearly">Yearly</option>
            </select>
            <Btn onClick={refresh}>Run report</Btn>
            <Btn
              variant="primary"
              onClick={() =>
                downloadAdminReportCsv({ type: reports.type, range: reports.range }).then(() =>
                  notify('Excel/CSV downloaded')
                )
              }
            >
              Download Excel/CSV
            </Btn>
            <Btn
              onClick={() => {
                const w = window.open('', '_blank');
                if (!w) return;
                const keys = Object.keys(reports.rows[0] || {});
                const head = keys.map((k) => `<th>${k}</th>`).join('');
                const body = reports.rows
                  .map(
                    (r) =>
                      `<tr>${keys.map((k) => `<td>${r[k] != null ? String(r[k]).replace(/</g, '') : ''}</td>`).join('')}</tr>`
                  )
                  .join('');
                w.document.write(
                  `<html><head><title>Japto ${reports.type} report</title><style>body{font-family:sans-serif;padding:16px}table{border-collapse:collapse;width:100%;font-size:12px}th,td{border:1px solid #ccc;padding:6px;text-align:left}th{background:#f1f5f9}</style></head><body><h2>Japto ${reports.type} · ${reports.range}</h2><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table><script>window.print()</script></body></html>`
                );
                w.document.close();
              }}
            >
              Print / PDF
            </Btn>
          </div>
          {reports.cod ? (
            <div className="space-y-3">
              <div>
                <p className="text-[10px] font-black uppercase tracking-wide text-slate-400">This period</p>
                <div className="grid sm:grid-cols-4 gap-3 text-xs font-semibold text-slate-700 mt-1">
                  <p>Pending COD: {money(reports.cod.pendingCod)}</p>
                  <p>Collected COD: {money(reports.cod.collectedCod)}</p>
                  <p>Verified deposits: {money(reports.cod.verifiedDeposits)}</p>
                  <p>Period outstanding: {money(reports.cod.outstandingCod)}</p>
                </div>
                <p className="text-[11px] font-semibold text-slate-500 mt-1">
                  Period outstanding is collected COD minus verified deposits in this period only. Pending and rejected deposits are not included. Unpaid COD stays in Pending.
                </p>
              </div>
              <div>
                <p className="text-[10px] font-black uppercase tracking-wide text-slate-400">Outstanding across periods</p>
                <div className="grid sm:grid-cols-2 gap-3 text-xs font-semibold text-slate-700 mt-1">
                  <p>Opening outstanding: {money(reports.cod.openingOutstanding)}</p>
                  <p>Closing outstanding: {money(reports.cod.closingOutstanding)}</p>
                </div>
                <p className="text-[11px] font-semibold text-slate-500 mt-1">
                  Closing outstanding = opening outstanding + collected COD − verified deposits.
                </p>
              </div>
              <p className="text-xs font-black text-slate-900">Rider collected cash</p>
              <PanelTable
                cols={[
                  { key: 'name', label: 'Rider' },
                  { key: 'phone', label: 'Phone' },
                  { key: 'openingOutstanding', label: 'Opening', render: (r) => money(r.openingOutstanding) },
                  { key: 'collectedCash', label: 'Collected this period', render: (r) => money(r.collectedCash) },
                  { key: 'verifiedDeposits', label: 'Verified deposits', render: (r) => money(r.verifiedDeposits) },
                  { key: 'closingOutstanding', label: 'Closing', render: (r) => money(r.closingOutstanding) }
                ]}
                rows={reports.cod.riders}
              />
              <p className="text-xs font-black text-slate-900">Store collected cash</p>
              <PanelTable
                cols={[
                  { key: 'storeName', label: 'Store' },
                  { key: 'openingOutstanding', label: 'Opening', render: (r) => money(r.openingOutstanding) },
                  { key: 'collectedCash', label: 'Collected this period', render: (r) => money(r.collectedCash) },
                  { key: 'verifiedDeposits', label: 'Verified deposits', render: (r) => money(r.verifiedDeposits) },
                  { key: 'closingOutstanding', label: 'Closing', render: (r) => money(r.closingOutstanding) }
                ]}
                rows={reports.cod.stores}
              />
            </div>
          ) : null}
          <PanelTable
            cols={Object.keys(reports.rows[0] || { period: '—' }).map((k) => ({ key: k, label: k }))}
            rows={reports.rows}
          />
        </div>
      );
    }

    if (tab === 'complaints') {
      return (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <select
              className={inputCls + ' max-w-xs'}
              value={complaintFilter.source}
              onChange={(e) => setComplaintFilter((p) => ({ ...p, source: e.target.value }))}
            >
              <option value="">All sources</option>
              <option value="customer">Customer</option>
              <option value="seller">Seller</option>
              <option value="delivery">Delivery</option>
              <option value="franchise">Franchise</option>
            </select>
            <select
              className={inputCls + ' max-w-xs'}
              value={complaintFilter.status}
              onChange={(e) => setComplaintFilter((p) => ({ ...p, status: e.target.value }))}
            >
              <option value="">All status</option>
              <option value="open">Open</option>
              <option value="in_progress">In progress</option>
              <option value="resolved">Resolved</option>
              <option value="closed">Closed</option>
            </select>
          </div>
          <PanelTable
            cols={[
              { key: 'source', label: 'Source' },
              {
                key: 'raisedByName',
                label: 'From',
                render: (r) => (
                  <span className="text-[11px] font-semibold">
                    <span className="block font-black text-slate-900">{r.raisedByName || '—'}</span>
                    <span className="block text-slate-500">{r.raisedByPhone || ''}</span>
                    {r.storeName ? (
                      <span className="block text-slate-500">Store: {r.storeName}</span>
                    ) : null}
                  </span>
                )
              },
              {
                key: 'subject',
                label: 'Subject / request',
                render: (r) => (
                  <span className="text-[11px] font-black text-slate-900">{r.subject}</span>
                )
              },
              {
                key: 'history',
                label: 'Replies',
                render: (r) =>
                  (r.replies || []).length
                    ? (r.replies || []).map((x) => x.message).join(' · ')
                    : '—'
              },
              {
                key: 'reply',
                label: 'Actions',
                render: (r) => (
                  <Btn
                    onClick={() => {
                      setComplaintNote('');
                      setComplaintDetail(r);
                    }}
                  >
                    Open
                  </Btn>
                )
              },
              {
                key: 'decision',
                label: 'Status',
                render: (r) => {
                  const label =
                    r.status === 'resolved' ? 'Approved' : r.status === 'closed' ? 'Cancel' : 'Pending';
                  const tone =
                    label === 'Approved'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : label === 'Cancel'
                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200';
                  return (
                    <span className={`inline-block rounded-full border px-2 py-0.5 text-[10px] font-black ${tone}`}>
                      {label}
                    </span>
                  );
                }
              }
            ]}
            rows={complaints}
          />

          {complaintDetail && !supportReview ? (
            <div className="fixed inset-0 z-40 flex items-end sm:items-center justify-center bg-slate-900/40 p-3">
              <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-3xl bg-white border border-slate-200 shadow-xl">
                <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-slate-100 bg-white px-5 py-4">
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-wide text-slate-400">
                      {complaintDetail.source || 'request'} · {complaintDetail.status}
                    </p>
                    <p className="text-base font-black text-slate-900">{complaintDetail.subject}</p>
                    <p className="text-[11px] font-semibold text-slate-500">
                      {complaintDetail.raisedByName || '—'}
                      {complaintDetail.raisedByPhone ? ` · ${complaintDetail.raisedByPhone}` : ''}
                      {complaintDetail.storeName ? ` · ${complaintDetail.storeName}` : ''}
                    </p>
                  </div>
                  <Btn type="button" onClick={() => setComplaintDetail(null)}>
                    Close
                  </Btn>
                </div>

                <div className="px-5 py-4 space-y-3 text-xs">
                  <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
                    <p className="font-black text-slate-800 mb-1">Message</p>
                    <p className="font-semibold text-slate-700 whitespace-pre-wrap leading-relaxed">
                      {String(complaintDetail.message || '—').split('\nRequested')[0].trim() || '—'}
                    </p>
                  </div>

                  {complaintDetail.requestedChanges ? (
                    <div className="rounded-2xl border border-indigo-100 bg-indigo-50 p-4 space-y-1 font-semibold text-indigo-950">
                      <p className="font-black">Requested details</p>
                      {complaintDetail.supportType === 'profile' ? (
                        <>
                          <p>Store: {complaintDetail.requestedChanges.name || '—'}</p>
                          <p>Owner: {complaintDetail.requestedChanges.ownerName || '—'}</p>
                        </>
                      ) : null}
                      {complaintDetail.supportType === 'contact' ? (
                        <>
                          <p>Mobile: {complaintDetail.requestedChanges.phone || '—'}</p>
                          <p>Email: {complaintDetail.requestedChanges.email || '—'}</p>
                        </>
                      ) : null}
                      {complaintDetail.supportType === 'bank' ? (
                        <>
                          <p>
                            Account: {complaintDetail.requestedChanges.bankAccount || '—'} · IFSC:{' '}
                            {complaintDetail.requestedChanges.ifsc || '—'}
                          </p>
                          {complaintDetail.requestedChanges.bankProofUrl ||
                            complaintDetail.attachments?.[0] ? (
                            <a
                              href={resolveAttachmentUrl(
                                complaintDetail.requestedChanges.bankProofUrl ||
                                complaintDetail.attachments[0]
                              )}
                              target="_blank"
                              rel="noreferrer"
                              className="underline text-indigo-700"
                            >
                              Open bank proof
                            </a>
                          ) : (
                            <p>No bank proof attached</p>
                          )}
                        </>
                      ) : null}
                      {complaintDetail.supportType === 'address' ? (
                        <>
                          <p>{complaintDetail.requestedChanges.address || '—'}</p>
                          <p>
                            {complaintDetail.requestedChanges.city || '—'} ·{' '}
                            {complaintDetail.requestedChanges.pincode || '—'}
                          </p>
                        </>
                      ) : null}
                      {complaintDetail.supportType === 'promoters' ? (
                        <>
                          <p>
                            Promoter 1:{' '}
                            {complaintDetail.requestedChanges.promoter1Name ||
                              complaintDetail.requestedChanges.promoters?.[0]?.name ||
                              '—'}{' '}
                            ·{' '}
                            {complaintDetail.requestedChanges.promoter1Phone ||
                              complaintDetail.requestedChanges.promoters?.[0]?.phone ||
                              '—'}
                          </p>
                          <p>
                            Promoter 2:{' '}
                            {complaintDetail.requestedChanges.promoter2Name ||
                              complaintDetail.requestedChanges.promoters?.[1]?.name ||
                              '—'}{' '}
                            ·{' '}
                            {complaintDetail.requestedChanges.promoter2Phone ||
                              complaintDetail.requestedChanges.promoters?.[1]?.phone ||
                              '—'}
                          </p>
                        </>
                      ) : null}
                      {complaintDetail.supportType === 'document' ? (
                        <>
                          <p>
                            Document:{' '}
                            {complaintDetail.requestedChanges.documentLabel ||
                              complaintDetail.requestedChanges.documentField ||
                              '—'}
                          </p>
                          {complaintDetail.requestedChanges.documentUrl ||
                            complaintDetail.attachments?.[0] ? (
                            <a
                              href={resolveAttachmentUrl(
                                complaintDetail.requestedChanges.documentUrl ||
                                complaintDetail.attachments[0]
                              )}
                              target="_blank"
                              rel="noreferrer"
                              className="underline text-indigo-700"
                            >
                              Open document
                            </a>
                          ) : (
                            <p>No document attached</p>
                          )}
                        </>
                      ) : null}
                      {complaintDetail.supportType === 'it_listing' ? (
                        <>
                          <p>
                            {complaintDetail.requestedChanges.packageLabel || 'Package'}
                            {complaintDetail.requestedChanges.amount != null
                              ? ` · ₹${Number(complaintDetail.requestedChanges.amount).toLocaleString('en-IN')}`
                              : ''}
                          </p>
                          {complaintDetail.requestedChanges.paymentProofUrl ||
                            complaintDetail.attachments?.[0] ? (
                            <a
                              href={resolveAttachmentUrl(
                                complaintDetail.requestedChanges.paymentProofUrl ||
                                complaintDetail.attachments[0]
                              )}
                              target="_blank"
                              rel="noreferrer"
                              className="underline text-indigo-700"
                            >
                              Open payment proof
                            </a>
                          ) : (
                            <p>No payment proof</p>
                          )}
                        </>
                      ) : null}
                    </div>
                  ) : null}

                  {(complaintDetail.replies || []).length ? (
                    <div className="rounded-2xl border border-slate-100 p-4">
                      <p className="font-black text-slate-800 mb-1">Admin reply</p>
                      <p className="font-semibold text-slate-600">
                        {(complaintDetail.replies || []).map((x) => x.message).join(' · ')}
                      </p>
                    </div>
                  ) : null}
                </div>

                <div className="sticky bottom-0 space-y-3 border-t border-slate-100 bg-white px-5 py-4">
                  {(() => {
                    const locked =
                      complaintDetail.isSupportRequest && complaintDetail.status !== 'open';
                    const statusLabel =
                      complaintDetail.status === 'resolved'
                        ? 'Approved'
                        : complaintDetail.status === 'closed'
                          ? 'Cancel'
                          : 'Pending';
                    const finish = async (mode) => {
                      const note = complaintNote.trim();
                      if (!note) {
                        notify(mode === 'cancel' ? 'Cancel message is required' : 'Approval message is required');
                        return;
                      }
                      const ok = await askConfirm(
                        mode === 'cancel'
                          ? 'Cancel this request? The seller details will stay unchanged, and this decision cannot be changed later.'
                          : 'Approve this request and update the seller? This decision cannot be changed later.',
                        mode === 'cancel' ? 'Cancel request?' : 'Approve request?',
                        {
                          confirmLabel: 'Yes',
                          cancelLabel: 'No',
                          danger: mode === 'cancel'
                        }
                      );
                      if (!ok) return;
                      setComplaintBusy(true);
                      try {
                        await replyAdminComplaint(complaintDetail._id, {
                          message: note,
                          status: mode === 'cancel' ? 'closed' : 'resolved',
                          isSupportRequest: Boolean(complaintDetail.isSupportRequest)
                        });
                        notify(mode === 'cancel' ? 'Request cancelled' : 'Request approved');
                        setComplaintDetail(null);
                        setComplaintNote('');
                        refresh();
                      } catch (err) {
                        notify(err.message);
                      } finally {
                        setComplaintBusy(false);
                      }
                    };
                    return (
                      <>
                        <label className="block text-[11px] font-black text-slate-700">
                          Message to seller *
                          <textarea
                            className={`${inputCls} mt-1`}
                            rows={3}
                            value={locked ? complaintDetail.replies?.[0]?.message || '' : complaintNote}
                            disabled={locked || complaintBusy}
                            onChange={(e) => setComplaintNote(e.target.value)}
                            placeholder="Write the message the seller will see…"
                          />
                        </label>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] font-black text-slate-500">Status: {statusLabel}</span>
                          <div className="flex flex-wrap gap-2">
                            {complaintDetail.isSupportRequest ? (
                              <Btn
                                variant="danger"
                                disabled={locked || complaintBusy}
                                onClick={() => finish('cancel')}
                              >
                                {locked && complaintDetail.status !== 'resolved' ? 'Cancelled' : 'Cancel'}
                              </Btn>
                            ) : null}
                            <Btn
                              variant="ok"
                              disabled={locked || complaintBusy}
                              onClick={() => finish('approve')}
                            >
                              {locked
                                ? complaintDetail.status === 'resolved'
                                  ? 'Approved'
                                  : 'Approve'
                                : 'Approve'}
                            </Btn>
                          </div>
                        </div>
                      </>
                    );
                  })()}
                </div>
              </div>
            </div>
          ) : null}

          {supportReview ? (
            <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-3">
              <div className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-xl p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-black text-slate-900">
                      {supportReview.mode === 'approve' ? 'Approve request' : 'Reject request'}
                    </p>
                    <p className="text-[11px] font-semibold text-slate-500">
                      {supportReview.row.subject} · {supportReview.row.raisedByName || 'Seller'}
                      {supportReview.row.storeName ? ` · ${supportReview.row.storeName}` : ''}
                    </p>
                  </div>
                  <Btn type="button" onClick={() => setSupportReview(null)}>
                    Close
                  </Btn>
                </div>

                {supportReview.row.supportType === 'address' ? (
                  <div className="rounded-xl border border-slate-100 bg-slate-50 p-3 text-[11px] space-y-1">
                    <p className="font-black text-slate-800">How address update works</p>
                    <p className="font-semibold text-slate-600">
                      Seller sent a new address via Support Request. On <strong>Approve</strong>, that
                      address is written to the seller&apos;s store automatically (no separate screen
                      required). You can edit the fields below before approving. On{' '}
                      <strong>Reject</strong>, store address stays unchanged.
                    </p>
                    {supportReview.row.currentAddress ? (
                      <p className="font-semibold text-slate-500">
                        Current store: {supportReview.row.currentAddress.address || '—'},{' '}
                        {supportReview.row.currentAddress.city || '—'}{' '}
                        {supportReview.row.currentAddress.pincode || ''}
                      </p>
                    ) : null}
                  </div>
                ) : null}

                {supportReview.row.supportType === 'promoters' ? (
                  <div className="rounded-xl border border-slate-100 bg-slate-50 p-3 text-[11px] space-y-1">
                    <p className="font-black text-slate-800">How promoter update works</p>
                    <p className="font-semibold text-slate-600">
                      Seller requested Promoter 1 / Promoter 2 changes. On <strong>Approve</strong>,
                      those details are written to the store. You can edit fields below before
                      approving. On <strong>Reject</strong>, store promoters stay unchanged.
                    </p>
                    {(supportReview.row.currentPromoters || []).length ? (
                      <p className="font-semibold text-slate-500">
                        Current:{' '}
                        {(supportReview.row.currentPromoters || [])
                          .map(
                            (p, i) =>
                              `P${i + 1} ${p.name || '—'} (${p.phone || '—'})`
                          )
                          .join(' · ')}
                      </p>
                    ) : null}
                  </div>
                ) : null}

                {supportReview.mode === 'approve' &&
                  supportReview.row.supportType === 'address' &&
                  supportReview.address ? (
                  <div className="space-y-2">
                    <FormField label="Address to apply *">
                      <textarea
                        className={inputCls}
                        rows={2}
                        value={supportReview.address.address}
                        onChange={(e) =>
                          setSupportReview((p) => ({
                            ...p,
                            address: { ...p.address, address: e.target.value }
                          }))
                        }
                        required
                      />
                    </FormField>
                    <div className="grid grid-cols-2 gap-2">
                      <FormField label="Pincode *">
                        <input
                          className={inputCls}
                          maxLength={6}
                          value={supportReview.address.pincode}
                          onChange={(e) =>
                            setSupportReview((p) => ({
                              ...p,
                              address: { ...p.address, pincode: e.target.value }
                            }))
                          }
                        />
                      </FormField>
                      <FormField label="City *">
                        <input
                          className={inputCls}
                          value={supportReview.address.city}
                          onChange={(e) =>
                            setSupportReview((p) => ({
                              ...p,
                              address: { ...p.address, city: e.target.value }
                            }))
                          }
                        />
                      </FormField>
                    </div>
                  </div>
                ) : null}

                {supportReview.mode === 'approve' &&
                  supportReview.row.supportType === 'promoters' &&
                  supportReview.promoters ? (
                  <div className="space-y-2">
                    <div className="grid grid-cols-2 gap-2">
                      <FormField label="Promoter 1 name">
                        <input
                          className={inputCls}
                          value={supportReview.promoters.promoter1Name}
                          onChange={(e) =>
                            setSupportReview((p) => ({
                              ...p,
                              promoters: { ...p.promoters, promoter1Name: e.target.value }
                            }))
                          }
                        />
                      </FormField>
                      <FormField label="Promoter 1 mobile">
                        <MobileInput
                          value={supportReview.promoters.promoter1Phone}
                          onChange={(v) =>
                            setSupportReview((p) => ({
                              ...p,
                              promoters: {
                                ...p.promoters,
                                promoter1Phone: v
                              }
                            }))
                          }
                        />
                      </FormField>
                      <FormField label="Promoter 2 name">
                        <input
                          className={inputCls}
                          value={supportReview.promoters.promoter2Name}
                          onChange={(e) =>
                            setSupportReview((p) => ({
                              ...p,
                              promoters: { ...p.promoters, promoter2Name: e.target.value }
                            }))
                          }
                        />
                      </FormField>
                      <FormField label="Promoter 2 mobile">
                        <MobileInput
                          value={supportReview.promoters.promoter2Phone}
                          onChange={(v) =>
                            setSupportReview((p) => ({
                              ...p,
                              promoters: {
                                ...p.promoters,
                                promoter2Phone: v
                              }
                            }))
                          }
                        />
                      </FormField>
                    </div>
                  </div>
                ) : null}

                {supportReview.mode === 'approve' &&
                  supportReview.row.supportType === 'profile' &&
                  supportReview.profile ? (
                  <div className="space-y-2">
                    <p className="text-[11px] font-semibold text-slate-500">
                      Current: {supportReview.row.currentProfile?.name || '—'} ·{' '}
                      {supportReview.row.currentProfile?.ownerName || '—'}
                    </p>
                    <FormField label="Store name *">
                      <input
                        className={inputCls}
                        value={supportReview.profile.name}
                        onChange={(e) =>
                          setSupportReview((p) => ({
                            ...p,
                            profile: { ...p.profile, name: e.target.value }
                          }))
                        }
                      />
                    </FormField>
                    <FormField label="Owner name *">
                      <input
                        className={inputCls}
                        value={supportReview.profile.ownerName}
                        onChange={(e) =>
                          setSupportReview((p) => ({
                            ...p,
                            profile: { ...p.profile, ownerName: e.target.value }
                          }))
                        }
                      />
                    </FormField>
                  </div>
                ) : null}

                {supportReview.mode === 'approve' &&
                  supportReview.row.supportType === 'contact' &&
                  supportReview.contact ? (
                  <div className="space-y-2">
                    <p className="text-[11px] font-semibold text-slate-500">
                      Current: {supportReview.row.currentContact?.phone || '—'}
                      {supportReview.row.currentContact?.email
                        ? ` · ${supportReview.row.currentContact.email}`
                        : ''}
                    </p>
                    <FormField label="Mobile *">
                      <MobileInput
                        value={supportReview.contact.phone}
                        onChange={(v) =>
                          setSupportReview((p) => ({
                            ...p,
                            contact: { ...p.contact, phone: v }
                          }))
                        }
                      />
                    </FormField>
                    <FormField label="Email">
                      <input
                        className={inputCls}
                        type="email"
                        value={supportReview.contact.email}
                        onChange={(e) =>
                          setSupportReview((p) => ({
                            ...p,
                            contact: { ...p.contact, email: e.target.value }
                          }))
                        }
                      />
                    </FormField>
                  </div>
                ) : null}

                {supportReview.mode === 'approve' &&
                  supportReview.row.supportType === 'bank' &&
                  supportReview.bank ? (
                  <div className="space-y-2">
                    <p className="text-[11px] font-semibold text-slate-500">
                      Current: {supportReview.row.currentBank?.bankAccount || '—'} /{' '}
                      {supportReview.row.currentBank?.ifsc || '—'}
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <FormField label="Account number *">
                        <input
                          className={inputCls}
                          value={supportReview.bank.bankAccount}
                          onChange={(e) =>
                            setSupportReview((p) => ({
                              ...p,
                              bank: {
                                ...p.bank,
                                bankAccount: sanitizeBankAccount(e.target.value)
                              }
                            }))
                          }
                        />
                      </FormField>
                      <FormField label="IFSC *">
                        <input
                          className={inputCls}
                          value={supportReview.bank.ifsc}
                          onChange={(e) =>
                            setSupportReview((p) => ({
                              ...p,
                              bank: { ...p.bank, ifsc: sanitizeIfsc(e.target.value) }
                            }))
                          }
                        />
                      </FormField>
                    </div>
                    {supportReview.bank.bankProofUrl ? (
                      <a
                        href={resolveAttachmentUrl(supportReview.bank.bankProofUrl)}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[11px] font-bold text-indigo-700 underline"
                      >
                        Open new bank proof
                      </a>
                    ) : (
                      <p className="text-[11px] font-semibold text-rose-600">No bank proof attached</p>
                    )}
                  </div>
                ) : null}

                <FormField
                  label={
                    supportReview.mode === 'approve'
                      ? 'Approval message *'
                      : 'Rejection message *'
                  }
                >
                  <textarea
                    className={inputCls}
                    rows={3}
                    value={supportReview.note}
                    onChange={(e) => setSupportReview((p) => ({ ...p, note: e.target.value }))}
                    placeholder={
                      supportReview.mode === 'approve'
                        ? 'Message shown on the request after approval…'
                        : 'Tell the seller why this request is rejected…'
                    }
                  />
                </FormField>

                <div className="flex flex-wrap gap-2 justify-end">
                  <Btn type="button" onClick={() => setSupportReview(null)}>
                    Cancel
                  </Btn>
                  {supportReview.mode === 'reject' ? (
                    <Btn
                      type="button"
                      variant="danger"
                      onClick={async () => {
                        const note = String(supportReview.note || '').trim();
                        if (!note) {
                          notify('Rejection message is required');
                          return;
                        }
                        const ok = await askConfirm(
                          'Reject this request? Store details will stay as they are, and this decision cannot be changed later.',
                          'Reject request?',
                          { confirmLabel: 'Yes', cancelLabel: 'No', danger: true }
                        );
                        if (!ok) return;
                        try {
                          await replyAdminComplaint(supportReview.row._id, {
                            message: note,
                            status: 'closed',
                            isSupportRequest: true
                          });
                          notify('Request rejected with message');
                          setSupportReview(null);
                          setComplaintDetail(null);
                          refresh();
                        } catch (err) {
                          notify(err.message);
                        }
                      }}
                    >
                      Reject with message
                    </Btn>
                  ) : (
                    <Btn
                      type="button"
                      variant="ok"
                      onClick={async () => {
                        const note = String(supportReview.note || '').trim();
                        if (!note) {
                          notify('Approval message is required');
                          return;
                        }
                        const payload = {
                          message: note,
                          status: 'resolved',
                          isSupportRequest: supportReview.row.isSupportRequest
                        };
                        if (
                          supportReview.row.supportType === 'address' &&
                          supportReview.address
                        ) {
                          const a = supportReview.address;
                          if (!a.address?.trim() || !a.pincode?.trim() || !a.city?.trim()) {
                            notify('Address, pincode and city are required to approve');
                            return;
                          }
                          payload.requestedChanges = {
                            address: a.address.trim(),
                            pincode: a.pincode.trim(),
                            city: a.city.trim(),
                            lat: a.lat !== '' ? Number(a.lat) : undefined,
                            lng: a.lng !== '' ? Number(a.lng) : undefined
                          };
                        }
                        if (
                          supportReview.row.supportType === 'promoters' &&
                          supportReview.promoters
                        ) {
                          const p = supportReview.promoters;
                          if (
                            !p.promoter1Name?.trim() &&
                            !p.promoter1Phone?.trim() &&
                            !p.promoter2Name?.trim() &&
                            !p.promoter2Phone?.trim()
                          ) {
                            notify('At least one promoter name or mobile is required');
                            return;
                          }
                          payload.requestedChanges = {
                            promoter1Name: p.promoter1Name.trim(),
                            promoter1Phone: p.promoter1Phone.trim(),
                            promoter2Name: p.promoter2Name.trim(),
                            promoter2Phone: p.promoter2Phone.trim()
                          };
                        }
                        if (supportReview.row.supportType === 'profile' && supportReview.profile) {
                          const profile = supportReview.profile;
                          if (profile.name.trim().length < 2 || profile.ownerName.trim().length < 2) {
                            notify('Store name and owner name are required');
                            return;
                          }
                          payload.requestedChanges = {
                            name: profile.name.trim(),
                            ownerName: profile.ownerName.trim()
                          };
                        }
                        if (supportReview.row.supportType === 'contact' && supportReview.contact) {
                          const contact = supportReview.contact;
                          if (!/^[6-9]\d{9}$/.test(String(contact.phone || '').trim())) {
                            notify('Valid 10-digit mobile is required');
                            return;
                          }
                          payload.requestedChanges = {
                            phone: String(contact.phone || '').trim(),
                            email: String(contact.email || '').trim()
                          };
                        }
                        if (supportReview.row.supportType === 'bank' && supportReview.bank) {
                          const bank = supportReview.bank;
                          if (!bank.bankAccount?.trim() || !bank.ifsc?.trim() || !bank.bankProofUrl) {
                            notify('Account number, IFSC and bank proof are required');
                            return;
                          }
                          payload.requestedChanges = {
                            bankAccount: bank.bankAccount.trim(),
                            ifsc: bank.ifsc.trim(),
                            bankProofUrl: bank.bankProofUrl
                          };
                        }
                        const ok = await askConfirm(
                          'Approve this request and update the seller store? This decision cannot be changed later.',
                          'Approve request?',
                          { confirmLabel: 'Yes', cancelLabel: 'No' }
                        );
                        if (!ok) return;
                        try {
                          await replyAdminComplaint(supportReview.row._id, payload);
                          notify(
                            supportReview.row.supportType === 'address'
                              ? 'Approved — seller store address updated'
                              : supportReview.row.supportType === 'promoters'
                                ? 'Approved — store promoters updated'
                                : supportReview.row.supportType === 'profile'
                                  ? 'Approved — store profile updated'
                                  : supportReview.row.supportType === 'contact'
                                    ? 'Approved — store contact updated'
                                    : supportReview.row.supportType === 'bank'
                                      ? 'Approved — bank details updated'
                                      : 'Request resolved'
                          );
                          setSupportReview(null);
                          setComplaintDetail(null);
                          refresh();
                        } catch (err) {
                          notify(err.message);
                        }
                      }}
                    >
                      {supportReview.row.supportType === 'address'
                        ? 'Approve & update store address'
                        : supportReview.row.supportType === 'promoters'
                          ? 'Approve & update promoters'
                          : supportReview.row.supportType === 'profile'
                            ? 'Approve & update profile'
                            : supportReview.row.supportType === 'contact'
                              ? 'Approve & update contact'
                              : supportReview.row.supportType === 'bank'
                                ? 'Approve & update bank'
                                : 'Approve / resolve'}
                    </Btn>
                  )}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      );
    }

    if (tab === 'settings' && settings) {
      return (
        <form
          className="grid sm:grid-cols-2 gap-2 max-w-3xl"
          onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.target);
            const payload = Object.fromEntries(fd.entries());
            try {
              await patchAdminSettings(payload);
              notify('Settings saved');
              refresh();
            } catch (err) {
              notify(err.message);
            }
          }}
        >
          {[
            ['siteName', 'Site name'],
            ['logoUrl', 'Logo URL'],
            ['bannerUrl', 'Banner URL'],
            ['homepageHeadline', 'Homepage headline'],
            ['homepageSubtext', 'Homepage subtext'],
            ['seoTitle', 'SEO title (Google)'],
            ['seoDescription', 'SEO description'],
            ['seoKeywords', 'SEO keywords'],
            ['googleSiteVerification', 'Google Search Console verification code'],
            ['googleAnalyticsId', 'Google Analytics ID (G-XXXXXXXX)'],
            ['contactPhone', 'Contact phone'],
            ['contactEmail', 'Contact email'],
            ['contactAddress', 'Contact address']
          ].map(([name, label]) => (
            <label key={name} className="block">
              <span className="text-[10px] font-black text-slate-500">{label}</span>
              <input
                name={name}
                defaultValue={
                  name === 'logoUrl'
                    ? settings.logoUrl || '/japto-logo.jpg'
                    : settings[name] || ''
                }
                className={inputCls}
              />
            </label>
          ))}
          <div className="sm:col-span-2 flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-3">
            <img
              src={resolveBrandLogo(settings.logoUrl)}
              alt="Japto.in logo"
              className="h-14 w-14 rounded-2xl object-contain border border-slate-200 bg-white"
            />
            <div>
              <p className="text-xs font-black text-slate-900">Japto.in™ trademark logo</p>
              <p className="text-[10px] text-slate-500 font-semibold">
                Default: /japto-logo.jpg — used in header, panels, invoices & emails
              </p>
            </div>
          </div>
          <label className="sm:col-span-2 block">
            <span className="text-[10px] font-black text-slate-500">Terms HTML</span>
            <textarea name="termsHtml" defaultValue={settings.termsHtml || ''} className={inputCls} rows={2} />
          </label>
          <label className="sm:col-span-2 block">
            <span className="text-[10px] font-black text-slate-500">Privacy HTML</span>
            <textarea name="privacyHtml" defaultValue={settings.privacyHtml || ''} className={inputCls} rows={2} />
          </label>
          <label className="sm:col-span-2 block">
            <span className="text-[10px] font-black text-slate-500">Shipping / returns</span>
            <textarea name="shippingReturnHtml" defaultValue={settings.shippingReturnHtml || ''} className={inputCls} rows={2} />
          </label>
          <div className="sm:col-span-2 space-y-1">
            <ImageUploadTile
              label="Add Images"
              onFiles={async (files) => {
                const f = files[0];
                if (!f) return;
                const url = await fileToDataUrl(f);
                await patchAdminSettings({ logoUrl: url });
                notify('Logo uploaded');
                refresh();
              }}
            />
            <UploadLimitHint />
          </div>

          <div className="sm:col-span-2 mt-2 rounded-xl border border-indigo-100 bg-indigo-50/40 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-black text-indigo-950">Razorpay (payments)</p>
              <span
                className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${settings.razorpayConfigured
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-amber-100 text-amber-900'
                  }`}
              >
                {settings.razorpayConfigured ? 'Configured' : 'Not configured'}
              </span>
            </div>
            <p className="text-[11px] font-semibold text-slate-600">
              Checkout, seller registration fee and franchise registration fee use these keys. Leave
              secret fields blank to keep the saved value.
            </p>
            <label className="block">
              <span className="text-[10px] font-black text-slate-500">Key Id (rzp_test_… / rzp_live_…)</span>
              <input
                name="razorpayKeyId"
                defaultValue={settings.razorpayKeyId || ''}
                className={inputCls}
                autoComplete="off"
                placeholder="rzp_test_xxxxxxxx"
              />
            </label>
            <label className="block">
              <span className="text-[10px] font-black text-slate-500">
                Key Secret {settings.razorpayKeySecretSet ? '(saved — enter new to replace)' : ''}
              </span>
              <input
                name="razorpayKeySecret"
                type="password"
                defaultValue=""
                className={inputCls}
                autoComplete="new-password"
                placeholder={settings.razorpayKeySecretSet ? '•••••••• (unchanged if blank)' : 'Key secret'}
              />
            </label>
            <label className="block">
              <span className="text-[10px] font-black text-slate-500">
                Webhook secret {settings.razorpayWebhookSecretSet ? '(saved — enter new to replace)' : '(optional)'}
              </span>
              <input
                name="razorpayWebhookSecret"
                type="password"
                defaultValue=""
                className={inputCls}
                autoComplete="new-password"
                placeholder={
                  settings.razorpayWebhookSecretSet ? '•••••••• (unchanged if blank)' : 'Optional'
                }
              />
            </label>
            <label className="block">
              <span className="text-[10px] font-black text-slate-500">Checkout company name</span>
              <input
                name="razorpayCompanyName"
                defaultValue={settings.razorpayCompanyName || 'Japto.in'}
                className={inputCls}
              />
            </label>
          </div>

          <Btn type="submit" variant="primary">Save settings</Btn>
        </form>
      );
    }

    if (isEmailTab(tab) && emailForm) {
      const setF = (key, val) => setEmailForm((p) => ({ ...p, [key]: val }));
      const smtpProvider =
        emailForm.smtpProvider ||
        (emailForm.smtpHost === 'smtp.gmail.com' ? 'gmail' : 'custom');
      const applySmtpProvider = (provider) => {
        const presets = {
          gmail: {
            smtpProvider: 'gmail',
            smtpHost: 'smtp.gmail.com',
            smtpPort: 587,
            smtpSecure: false,
            smtpUser: '',
            smtpFrom: 'Japto.in <your@gmail.com>',
            smtpPass: ''
          },
          custom: {
            smtpProvider: 'custom',
            // BigRock: mail.japto.in OR cPanel server host e.g. sh00010.bigrock.com
            smtpHost: 'mail.japto.in',
            smtpPort: 465,
            smtpSecure: true,
            adminEmail: 'admin@japto.in',
            smtpUser: 'admin@japto.in',
            smtpFrom: 'Japto.in <admin@japto.in>',
            smtpPass: ''
          }
        };
        setEmailForm((p) => ({
          ...p,
          ...(presets[provider] || presets.custom),
          // switching provider clears saved-password UX until they save new pass
          testResult: {
            ok: true,
            message:
              provider === 'gmail'
                ? 'Gmail format active — App Password डालकर Save करो'
                : 'BigRock Custom active — mail.japto.in:465। Gmail न आए तो host=sh00010.bigrock.com try करो'
          }
        }));
      };

      if (tab === 'email_smtp' || tab === 'email') {
        return (
          <div className="space-y-4 max-w-3xl">
            <div className="flex flex-wrap gap-2 text-xs font-bold text-slate-600">
              {emailSettings?.smtpPassSet ? (
                <span className="px-2 py-1 rounded-lg bg-slate-100 border border-slate-200">SMTP password saved</span>
              ) : (
                <span className="px-2 py-1 rounded-lg bg-rose-50 border border-rose-200">SMTP password missing</span>
              )}
              <button type="button" className="underline font-black text-slate-800" onClick={() => goTo('email_queue')}>
                Queue: {emailQueueStats?.queued ?? 0} →
              </button>
            </div>
            <section className="p-4 rounded-xl border bg-white space-y-3">
              <label className="block max-w-md">
                <span className="text-[10px] font-black text-slate-500">Email provider (active format)</span>
                <select
                  className={inputCls}
                  value={smtpProvider}
                  onChange={(e) => applySmtpProvider(e.target.value)}
                >
                  <option value="gmail">Gmail</option>
                  <option value="custom">Custom SMTP</option>
                </select>
              </label>
              <div className="grid sm:grid-cols-2 gap-2">
                <label className="block">
                  <span className="text-[10px] font-black text-slate-500">Head Office / Admin email</span>
                  <input
                    className={inputCls}
                    value={emailForm.adminEmail}
                    onChange={(e) => setF('adminEmail', e.target.value)}
                    placeholder="admin@japto.in"
                  />
                </label>
                <FormField label="From (display)" hint="Example: Japto.in <admin@japto.in>">
                  <input
                    className={inputCls}
                    value={emailForm.smtpFrom}
                    onChange={(e) => setF('smtpFrom', e.target.value)}
                  />
                </FormField>
                <label className="block">
                  <span className="text-[10px] font-black text-slate-500">SMTP host</span>
                  <input
                    className={inputCls}
                    value={emailForm.smtpHost}
                    onChange={(e) => {
                      setF('smtpHost', e.target.value);
                      setF('smtpProvider', 'custom');
                    }}
                    placeholder="mail.japto.in"
                  />
                </label>
                <label className="block">
                  <span className="text-[10px] font-black text-slate-500">SMTP port</span>
                  <input
                    className={inputCls}
                    type="number"
                    value={emailForm.smtpPort}
                    onChange={(e) => setF('smtpPort', Number(e.target.value))}
                  />
                </label>
                <label className="block">
                  <span className="text-[10px] font-black text-slate-500">SMTP username</span>
                  <input
                    className={inputCls}
                    value={emailForm.smtpUser}
                    onChange={(e) => setF('smtpUser', e.target.value)}
                    placeholder="admin@japto.in"
                  />
                </label>
                <FormField
                  label="SMTP password"
                  hint={
                    emailSettings?.smtpPassSet
                      ? 'Leave blank to keep the saved password'
                      : smtpProvider === 'gmail'
                        ? 'Gmail App Password (not your normal Gmail password)'
                        : 'Mailbox password from BigRock / your email host'
                  }
                >
                  <input
                    className={inputCls}
                    type="password"
                    value={emailForm.smtpPass}
                    onChange={(e) => setF('smtpPass', e.target.value)}
                    placeholder="••••••••"
                  />
                </FormField>
              </div>
              <label className="flex items-center gap-2 text-xs font-bold text-slate-600">
                <input
                  type="checkbox"
                  checked={emailForm.smtpSecure}
                  onChange={(e) => setF('smtpSecure', e.target.checked)}
                />
                Secure / SSL (usually ON for port 465)
              </label>
              <div className="flex flex-wrap gap-2">
                <Btn
                  variant="primary"
                  onClick={() =>
                    patchAdminEmailSettings({
                      smtpProvider: smtpProvider,
                      adminEmail: emailForm.adminEmail,
                      smtpHost: emailForm.smtpHost,
                      smtpPort: emailForm.smtpPort,
                      smtpUser: emailForm.smtpUser,
                      smtpFrom: emailForm.smtpFrom,
                      smtpSecure: emailForm.smtpSecure,
                      ...(emailForm.smtpPass ? { smtpPass: emailForm.smtpPass } : {})
                    }).then(() => {
                      notify(
                        smtpProvider === 'gmail'
                          ? 'Gmail SMTP saved'
                          : 'Custom SMTP saved'
                      );
                      refresh();
                    })
                  }
                >
                  Save SMTP settings
                </Btn>
              </div>
            </section>

            <section className="p-4 rounded-xl border border-indigo-100 bg-indigo-50/40 space-y-3">
              <p className="text-xs font-black text-indigo-950">Send test email</p>
              <label className="block max-w-md">
                <span className="text-[10px] font-black text-slate-500">Test email ID *</span>
                <input
                  className={inputCls}
                  type="email"
                  value={emailForm.testTo ?? ''}
                  onChange={(e) => setF('testTo', e.target.value)}
                  placeholder="e.g. yourname@gmail.com"
                />
              </label>
              {emailForm.testResult ? (
                <div
                  className={`rounded-xl border px-3 py-2 text-xs font-bold ${emailForm.testResult.ok
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : 'border-rose-200 bg-rose-50 text-rose-800'
                    }`}
                >
                  {emailForm.testResult.message}
                </div>
              ) : null}
              <Btn
                variant="primary"
                disabled={!!emailForm.testSending}
                onClick={() => {
                  const to = String(emailForm.testTo || '').trim();
                  if (!to || !to.includes('@')) {
                    setF('testResult', {
                      ok: false,
                      message: 'Test email ID डालो (जिसपर mail भेजनी है)'
                    });
                    notify('Test email ID required');
                    return;
                  }
                  setF('testSending', true);
                  setF('testResult', null);
                  sendAdminTestEmail({ to })
                    .then((r) => {
                      const msg = r?.message || `Test email sent to ${to}`;
                      setF('testResult', { ok: true, message: msg });
                      notify(msg);
                    })
                    .catch((err) => {
                      const msg = err.message || 'Test email failed';
                      setF('testResult', { ok: false, message: msg });
                      notify(msg);
                    })
                    .finally(() => setF('testSending', false));
                }}
              >
                {emailForm.testSending ? 'Sending…' : 'Send test email'}
              </Btn>
            </section>
          </div>
        );
      }

      if (tab === 'email_template_applicant') {
        return (
          <div className="space-y-4 max-w-3xl">
            <section className="p-4 rounded-xl border bg-white space-y-3">
              <div className="flex flex-wrap justify-between gap-2 items-center">
                <p className="text-xs font-semibold text-slate-600">
                  Franchise apply करने पर applicant को confirmation mail
                </p>
                <Btn
                  onClick={() =>
                    patchAdminEmailSettings({ resetApplicantTemplate: true }).then(() => {
                      notify('Applicant template reset to default');
                      refresh();
                    })
                  }
                >
                  Reset default
                </Btn>
              </div>
              <p className="text-[10px] font-semibold text-slate-500">
                Template variables:{' '}
                {
                  '{{applicationId}} {{ownerName}} {{phone}} {{email}} {{city}} {{pincode}} {{address}} {{businessExperience}} {{message}} {{promoters}} {{submittedAt}}'
                }
              </p>
              <FormField label="Email subject">
                <input
                  className={inputCls}
                  value={emailForm.applicantSubject}
                  onChange={(e) => setF('applicantSubject', e.target.value)}
                />
              </FormField>
              <FormField label="Email body (HTML)">
                <textarea
                  className={inputCls + ' font-mono text-[11px]'}
                  rows={14}
                  value={emailForm.applicantHtml}
                  onChange={(e) => setF('applicantHtml', e.target.value)}
                />
              </FormField>
              <Btn
                variant="primary"
                onClick={() =>
                  patchAdminEmailSettings({
                    templates: {
                      franchiseApplicant: {
                        subject: emailForm.applicantSubject,
                        html: emailForm.applicantHtml
                      }
                    }
                  }).then(() => {
                    notify('Applicant template saved');
                    refresh();
                  })
                }
              >
                Save applicant template
              </Btn>
            </section>
          </div>
        );
      }

      if (tab === 'email_template_admin') {
        return (
          <div className="space-y-4 max-w-3xl">
            <section className="p-4 rounded-xl border bg-white space-y-3">
              <div className="flex flex-wrap justify-between gap-2 items-center">
                <p className="text-xs font-semibold text-slate-600">
                  नई franchise application पर Head Office / Admin को alert
                </p>
                <Btn
                  onClick={() =>
                    patchAdminEmailSettings({ resetAdminTemplate: true }).then(() => {
                      notify('Admin template reset to default');
                      refresh();
                    })
                  }
                >
                  Reset default
                </Btn>
              </div>
              <FormField label="Email subject">
                <input
                  className={inputCls}
                  value={emailForm.adminSubject}
                  onChange={(e) => setF('adminSubject', e.target.value)}
                />
              </FormField>
              <FormField label="Email body (HTML)">
                <textarea
                  className={inputCls + ' font-mono text-[11px]'}
                  rows={14}
                  value={emailForm.adminHtml}
                  onChange={(e) => setF('adminHtml', e.target.value)}
                />
              </FormField>
              <Btn
                variant="primary"
                onClick={() =>
                  patchAdminEmailSettings({
                    templates: {
                      franchiseAdmin: {
                        subject: emailForm.adminSubject,
                        html: emailForm.adminHtml
                      }
                    }
                  }).then(() => {
                    notify('Admin template saved');
                    refresh();
                  })
                }
              >
                Save admin template
              </Btn>
            </section>
          </div>
        );
      }

      if (tab === 'email_queue') {
        return (
          <div className="space-y-4 max-w-5xl">
            <div className="flex flex-wrap gap-2 text-xs font-bold text-slate-600 items-center">
              <span className="px-2 py-1 rounded-lg bg-amber-50 border border-amber-200">
                Queued: {emailQueueStats?.queued ?? 0}
              </span>
              <span className="px-2 py-1 rounded-lg bg-emerald-50 border border-emerald-200">
                Sent: {emailQueueStats?.sent ?? 0}
              </span>
              <span className="px-2 py-1 rounded-lg bg-rose-50 border border-rose-200">
                Failed: {emailQueueStats?.failed ?? 0}
              </span>
              <Btn
                variant="ok"
                onClick={() =>
                  processAdminEmailQueue()
                    .then((r) => {
                      notify(r.message || `Sent ${r.data?.sent || 0}`);
                      refresh();
                    })
                    .catch((e) => notify(e.message))
                }
              >
                Send queued emails now
              </Btn>
            </div>
            <PanelTable
              cols={[
                { key: 'to', label: 'To' },
                { key: 'subject', label: 'Subject' },
                { key: 'template', label: 'Template' },
                { key: 'status', label: 'Status' },
                { key: 'attempts', label: 'Tries' },
                {
                  key: 'createdAt',
                  label: 'When',
                  render: (r) => (r.createdAt ? new Date(r.createdAt).toLocaleString() : '—')
                },
                {
                  key: 'err',
                  label: 'Error',
                  render: (r) => r.lastError || '—'
                }
              ]}
              rows={emailQueueRows}
            />
          </div>
        );
      }
    }

    if (tab === 'reviews') {
      const decide = async (id, approvalStatus) => {
        try {
          await patchAdminProductReview(id, { approvalStatus });
          notify(`Review ${approvalStatus}`);
          refresh();
        } catch (err) {
          notify(err.message);
        }
      };
      return (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-black text-sm text-slate-900">Product reviews</h3>
              <p className="text-[11px] font-semibold text-slate-500">
                Approve before public ★ show. Reject / hide inappropriate reviews.
              </p>
            </div>
            <select
              className={inputCls + ' max-w-[160px]'}
              value={reviewFilter}
              onChange={(e) => setReviewFilter(e.target.value)}
            >
              <option value="pending">Pending</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
              <option value="hidden">Hidden</option>
              <option value="">All</option>
            </select>
          </div>
          <PanelTable
            cols={[
              {
                key: 'product',
                label: 'Product',
                render: (r) => r.productId?.name || '—'
              },
              {
                key: 'customer',
                label: 'Customer',
                render: (r) =>
                  r.customerName || r.customerId?.name || r.customerId?.phone || '—'
              },
              {
                key: 'store',
                label: 'Store',
                render: (r) => r.storeId?.name || '—'
              },
              {
                key: 'rating',
                label: '★',
                render: (r) => String(r.rating ?? '—')
              },
              {
                key: 'comment',
                label: 'Review',
                render: (r) => (
                  <span className="max-w-[220px] truncate block" title={r.comment || ''}>
                    {r.comment || '—'}
                  </span>
                )
              },
              {
                key: 'image',
                label: 'Image',
                render: (r) =>
                  r.imageUrl ? (
                    <button
                      type="button"
                      className="underline font-bold"
                      onClick={(e) => {
                        e.stopPropagation();
                        setAttachmentPreview({
                          url: resolveAttachmentUrl(r.imageUrl),
                          title: 'Review image'
                        });
                      }}
                    >
                      View
                    </button>
                  ) : (
                    '—'
                  )
              },
              { key: 'approvalStatus', label: 'Status' },
              {
                key: 'actions',
                label: 'Actions',
                render: (r) => (
                  <span className="flex flex-wrap gap-1" onClick={(e) => e.stopPropagation()}>
                    {r.approvalStatus !== 'approved' ? (
                      <Btn variant="ok" onClick={() => decide(r._id, 'approved')}>
                        Approve
                      </Btn>
                    ) : null}
                    {r.approvalStatus !== 'rejected' ? (
                      <Btn variant="danger" onClick={() => decide(r._id, 'rejected')}>
                        Reject
                      </Btn>
                    ) : null}
                    {r.approvalStatus !== 'hidden' ? (
                      <Btn onClick={() => decide(r._id, 'hidden')}>Hide</Btn>
                    ) : null}
                  </span>
                )
              }
            ]}
            rows={productReviews}
          />
        </div>
      );
    }

    if (tab === 'notifications') {
      return (
        <div className="space-y-4">
          <form
            className="grid gap-2 max-w-lg p-3 rounded-xl border bg-white"
            onSubmit={async (e) => {
              e.preventDefault();
              const fd = new FormData(e.target);
              try {
                const sent = await sendAdminNotification({
                  title: fd.get('title'),
                  body: fd.get('body'),
                  audience: fd.get('audience') || 'all',
                  channels: { app: true, email: fd.get('email') === '1' },
                  attachments: noticeFiles.map((file) => ({
                    url: file.url,
                    name: file.name,
                    mime: file.mime
                  }))
                });
                notify(sent?.message || 'Notification sent');
                e.target.reset();
                setNoticeFiles([]);
                refresh();
              } catch (err) {
                notify(err.message);
              }
            }}
          >
            <FormField label="Title *">
              <input name="title" className={inputCls} required />
            </FormField>
            <FormField label="Message *">
              <textarea name="body" className={inputCls} rows={2} required />
            </FormField>
            <FormField label="Audience">
              <select name="audience" className={inputCls}>
                <option value="all">All</option>
                <option value="customers">Customers</option>
                <option value="sellers">Sellers</option>
                <option value="delivery">Delivery</option>
                <option value="franchise">Franchise</option>
              </select>
            </FormField>
            <div className="space-y-2">
              <p className="text-sm font-medium text-slate-700">Documents</p>
              <ImageUploadTile
                label="Add files"
                accept="image/*,.pdf,.xls,.xlsx,.csv,.doc,.docx"
                multiple
                disabled={noticeUploading}
                onFiles={async (picked) => {
                  if (noticeFiles.length + picked.length > 5) {
                    notify('You can attach up to 5 files');
                    return;
                  }
                  setNoticeUploading(true);
                  try {
                    const uploaded = [];
                    for (const file of picked) {
                      const ready = await prepareUploadFile(file);
                      const res = await uploadPublicFile(ready, { folder: 'notifications' });
                      uploaded.push({
                        url: res.url,
                        name: file.name,
                        mime: ready.type || file.type || ''
                      });
                    }
                    setNoticeFiles((prev) => [...prev, ...uploaded]);
                  } catch (err) {
                    notify(err.message);
                  } finally {
                    setNoticeUploading(false);
                  }
                }}
              />
              <UploadLimitHint />
              <p className="text-[10px] font-semibold text-slate-500">Image, PDF, Excel, CSV, or Word. Up to 5 files.</p>
              {noticeUploading ? <p className="text-[11px] font-bold text-indigo-700">Uploading…</p> : null}
              {noticeFiles.length ? (
                <ul className="space-y-1">
                  {noticeFiles.map((file) => (
                    <li key={file.url} className="flex items-center justify-between gap-2 text-[11px] font-bold text-slate-700">
                      <span className="truncate">{file.name}</span>
                      <button
                        type="button"
                        className="text-rose-600"
                        onClick={() => setNoticeFiles((prev) => prev.filter((item) => item.url !== file.url))}
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
            <label className="flex items-center gap-2 text-xs font-bold text-slate-600">
              <input type="checkbox" name="email" value="1" />
              Also send email
            </label>
            <Btn type="submit" variant="primary">
              Send
            </Btn>
          </form>
          <PanelTable
            cols={[
              { key: 'title', label: 'Title' },
              { key: 'audience', label: 'Audience' },
              { key: 'sentCount', label: 'Sent' },
              { key: 'createdAt', label: 'When', render: (r) => new Date(r.createdAt).toLocaleString() }
            ]}
            rows={notifications}
          />
        </div>
      );
    }

    if (tab === 'cities') {
      // Cities = live coverage only. Franchise pending/rejected PINs stay under PIN approvals — never here.
      const serviceAreas = cities.filter((c) => {
        if (!c.franchiseId) return true;
        return c.pinCodeStatus === 'approved';
      });
      return (
        <div className="space-y-4">
          <p className="text-xs font-semibold text-slate-600">
            Platform delivery coverage only. Franchise PIN approve:{' '}
            <button
              type="button"
              className="underline font-black text-slate-900"
              onClick={() => goTo('franchises_pins')}
            >
              Franchise → PIN approvals
            </button>
          </p>
          <form
            className="grid sm:grid-cols-3 gap-2 p-3 rounded-xl border bg-white"
            onSubmit={async (e) => {
              e.preventDefault();
              const fd = new FormData(e.target);
              try {
                await createAdminCity({
                  city: fd.get('city'),
                  pincode: fd.get('pincode'),
                  area: fd.get('area') || fd.get('city'),
                  state: fd.get('state') || 'UP',
                  lat: Number(fd.get('lat')) || 28.5,
                  lng: Number(fd.get('lng')) || 77.3,
                  isActive: true,
                  pinCodeStatus: 'approved'
                });
                notify('Service area added');
                e.target.reset();
                refresh();
              } catch (err) {
                notify(err.message);
              }
            }}
          >
            <FormField label="City *">
              <input name="city" className={inputCls} required />
            </FormField>
            <FormField label="Pincode *">
              <input name="pincode" className={inputCls} required />
            </FormField>
            <FormField label="Area">
              <input name="area" className={inputCls} />
            </FormField>
            <FormField label="State">
              <input name="state" className={inputCls} defaultValue="UP" />
            </FormField>
            <div className="flex items-end">
              <Btn type="submit" variant="primary">
                Add city
              </Btn>
            </div>
          </form>
          <PanelTable
            cols={[
              { key: 'city', label: 'City' },
              { key: 'pincode', label: 'PIN' },
              { key: 'area', label: 'Area' },
              {
                key: 'isActive',
                label: 'Active',
                render: (r) => (
                  <OnOffSwitch
                    checked={!!r.isActive}
                    onChange={(next) => patchAdminCity(r._id, { isActive: next }).then(refresh)}
                  />
                )
              }
            ]}
            rows={serviceAreas}
          />
        </div>
      );
    }

    if (tab === 'delivery_charges') {
      return (
        <div className="space-y-3">
          <Btn
            variant="primary"
            onClick={() =>
              setDeliveryRules((rules) => [
                ...rules,
                {
                  name: 'New rule',
                  city: '',
                  pincode: '',
                  charge: 0,
                  minOrderValue: 0,
                  freeDeliveryAbove: 0,
                  isActive: true
                }
              ])
            }
          >
            Add rule
          </Btn>
          {deliveryRules.map((rule, idx) => (
            <div key={idx} className="grid sm:grid-cols-4 lg:grid-cols-7 gap-2 p-2 rounded-lg border bg-white items-center">
              {[
                ['name', 'Name', (r) => r.name ?? r.label ?? ''],
                ['city', 'City', (r) => r.city ?? ''],
                ['pincode', 'PIN', (r) => r.pincode ?? ''],
                ['charge', 'Charge (₹)', (r) => r.charge ?? r.fee ?? 0],
                ['minOrderValue', 'Min order', (r) => r.minOrderValue ?? r.minOrder ?? 0],
                ['freeDeliveryAbove', 'Free above', (r) => r.freeDeliveryAbove ?? 0]
              ].map(([f, label, getVal]) => (
                <FormField key={f} label={label}>
                  <input
                    className={inputCls}
                    value={getVal(rule)}
                    onChange={(e) => {
                      const num = ['charge', 'minOrderValue', 'freeDeliveryAbove'].includes(f);
                      const v = num ? Number(e.target.value) : e.target.value;
                      setDeliveryRules((arr) =>
                        arr.map((r, i) => (i === idx ? { ...r, [f]: v } : r))
                      );
                    }}
                  />
                </FormField>
              ))}
              <div className="flex items-center gap-2">
                <OnOffSwitch
                  checked={rule.isActive !== false}
                  onChange={(next) =>
                    setDeliveryRules((arr) => arr.map((r, i) => (i === idx ? { ...r, isActive: next } : r)))
                  }
                />
                <span className="text-[10px] font-bold text-slate-600">Active</span>
              </div>
            </div>
          ))}
          <Btn
            variant="primary"
            onClick={() =>
              saveAdminDeliveryCharges({
                deliveryCharges: deliveryRules.map((r) => ({
                  name: r.name || r.label || 'Rule',
                  city: r.city || '',
                  pincode: r.pincode || '',
                  charge: Number(r.charge ?? r.fee ?? 0),
                  minOrderValue: Number(r.minOrderValue ?? r.minOrder ?? 0),
                  freeDeliveryAbove: Number(r.freeDeliveryAbove ?? r.maxOrder ?? 0),
                  isActive: r.isActive !== false
                }))
              }).then(() => notify('Delivery charges saved'))
            }
          >
            Save all rules
          </Btn>
        </div>
      );
    }

    if (tab === 'tax') {
      const catRows = taxInfo?.gstByCategory || [];
      return (
        <div className="space-y-4">
          <div className="max-w-lg space-y-3 p-4 rounded-xl border bg-white">
            <p className="text-xs font-bold text-slate-600">
              GST collected: {money(taxInfo?.collection?.gstCollected)} · Invoices:{' '}
              {taxInfo?.collection?.invoices || 0}
            </p>
            <label className="block">
              <span className="text-[10px] font-black text-slate-500">Default GST %</span>
              <input className={inputCls} defaultValue={taxInfo?.defaultGstPct ?? 5} id="gst-pct" />
            </label>
            <div className="flex flex-wrap gap-2">
              <Btn
                variant="primary"
                onClick={() => {
                  const el = document.getElementById('gst-pct');
                  patchAdminTax({ defaultGstPct: Number(el?.value) }).then(() => {
                    notify('Tax config saved');
                    refresh();
                  });
                }}
              >
                Save GST
              </Btn>
              <Btn
                onClick={() =>
                  downloadAdminReportCsv({ type: 'gst', range: 'yearly' }).then(() =>
                    notify('GST report downloaded')
                  )
                }
              >
                Download GST report
              </Btn>
            </div>
            <form
              className="grid sm:grid-cols-3 gap-2 pt-2 border-t"
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.target);
                const slug = String(fd.get('categorySlug') || '').trim();
                const gstPct = Number(fd.get('gstPct'));
                if (!slug) return;
                const next = [
                  ...(taxInfo?.gstByCategory || []).filter((x) => x.categorySlug !== slug),
                  { categorySlug: slug, gstPct }
                ];
                patchAdminTax({ gstByCategory: next }).then(() => {
                  notify('Category GST saved');
                  e.target.reset();
                  refresh();
                });
              }}
            >
              <FormField label="Category slug *">
                <input name="categorySlug" className={inputCls} required />
              </FormField>
              <FormField label="GST % *">
                <input name="gstPct" className={inputCls} required />
              </FormField>
              <div className="flex items-end">
                <Btn type="submit" variant="primary">
                  Add / update category GST
                </Btn>
              </div>
            </form>
          </div>
          <PanelTable
            cols={[
              { key: 'categorySlug', label: 'Category' },
              { key: 'gstPct', label: 'GST %' },
              {
                key: 'del',
                label: '',
                render: (r) => (
                  <Btn
                    variant="danger"
                    onClick={async () => {
                      const ok = await askConfirm(
                        `Remove GST rule for "${r.categorySlug}"?`,
                        'Remove GST rule'
                      );
                      if (!ok) return;
                      try {
                        await patchAdminTax({
                          gstByCategory: (taxInfo?.gstByCategory || []).filter(
                            (x) => x.categorySlug !== r.categorySlug
                          )
                        });
                        notify('GST rule removed');
                        refresh();
                      } catch (err) {
                        notify(err.message);
                      }
                    }}
                  >
                    Remove
                  </Btn>
                )
              }
            ]}
            rows={catRows}
          />
          <h3 className="font-black text-sm text-slate-800">GST invoices (recent)</h3>
          <PanelTable
            cols={[
              { key: 'orderNumber', label: 'Invoice / Order' },
              { key: 'customerName', label: 'Customer' },
              { key: 'gstPct', label: 'GST %' },
              { key: 'gstAmount', label: 'GST', render: (r) => money(r.gstAmount) },
              { key: 'grandTotal', label: 'Total', render: (r) => money(r.grandTotal) },
              {
                key: 'createdAt',
                label: 'Date',
                render: (r) => (r.createdAt ? new Date(r.createdAt).toLocaleString() : '—')
              }
            ]}
            rows={taxInfo?.invoices || []}
          />
        </div>
      );
    }

    if (tab === 'categories_ops') {
      return <AdminCategoryMaster onNotify={notify} askConfirm={askConfirm} />;
    }

    if (tab === 'cod_deposits') {
      return <AdminCodDeposits onNotify={notify} />;
    }

    if (tab === 'earning_payouts') {
      return <AdminEarningPayouts onNotify={notify} initialParty={payoutFocus} />;
    }

    if (tab === 'refunds') {
      return <AdminRefundJobs onNotify={notify} />;
    }

    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-sm font-bold text-amber-950">
        Unknown admin tab: <code className="font-mono">{String(tab || '—')}</code>
        <div className="mt-3">
          <Btn variant="primary" onClick={() => goTo('coupons')}>
            Open Coupons
          </Btn>{' '}
          <Btn onClick={() => goTo('banners')}>Open Banners</Btn>
        </div>
      </div>
    );
  };

  return (
    <div
      ref={shellRef}
      className={`admin-shell flex ${adminTheme === 'dark' ? 'admin-dark' : ''}`}
      style={{
        '--admin-accent': adminAccent,
        '--admin-font': adminFont === 'small' ? '13px' : adminFont === 'large' ? '16px' : '14px'
      }}
    >
      <button
        type="button"
        className={`admin-backdrop ${mobileNavOpen ? 'is-open' : ''}`}
        aria-label="Close menu"
        onClick={() => setMobileNavOpen(false)}
      />
      <aside className={`admin-sidebar ${sidebarCollapsed ? 'is-collapsed' : ''} ${mobileNavOpen ? 'is-open' : ''}`}>
        <div className="admin-sidebar-brand">
          <img src={JAPTO_LOGO_SRC} alt="Japto.in" />
          <div className="admin-sidebar-copy">
            <h1>Japto Admin</h1>
            <p>{user?.name || 'Super Admin'}</p>
          </div>
          <button
            type="button"
            className="admin-collapse-icon"
            aria-label={sidebarCollapsed ? 'Expand menu' : 'Collapse menu'}
            onClick={() => setSidebarCollapsed((v) => !v)}
          >
            <Menu size={18} />
          </button>
        </div>
        <div className="admin-side-notice" ref={noticeRef}>
          <button
            type="button"
            className="admin-notice-btn"
            onClick={() => {
              unlockAudio();
              setBellOpen((o) => !o);
              loadAdminInbox();
            }}
          >
            <span aria-hidden>🔔</span>
            <span className="admin-nav-label">Notifications</span>
            {Number(adminBadges.unreadAlerts || 0) > 0 ? (
              <span className="admin-badge">{adminBadges.unreadAlerts > 99 ? '99+' : adminBadges.unreadAlerts}</span>
            ) : null}
          </button>
          {bellOpen ? (
            <div className="admin-bell-panel">
              <div className="admin-bell-head">
                <p>Admin notifications</p>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await markAllAdminAlertsRead();
                      await loadAdminInbox();
                    } catch (err) {
                      notify(err.message);
                    }
                  }}
                >
                  Mark all read
                </button>
              </div>
              <div className="admin-bell-list">
                {inboxAlerts.length === 0 ? (
                  <p className="admin-bell-empty">No pending notifications</p>
                ) : (
                  inboxAlerts.map((a) => (
                    <button
                      key={a._id}
                      type="button"
                      className={a.read ? 'is-read' : ''}
                      onClick={async () => {
                        try {
                          if (!a.read) await markAdminAlertRead(a._id);
                          setBellOpen(false);
                          if (a.linkTab) goTo(a.linkTab);
                          if (a.entityType === 'franchise' && a.entityId) {
                            const list = await getAdminFranchises();
                            const rows = pickData(list) || [];
                            const hit = rows.find((x) => String(x._id) === String(a.entityId));
                            if (hit) setFranchiseDetail(hit);
                          }
                          await loadAdminInbox();
                        } catch (err) {
                          notify(err.message);
                        }
                      }}
                    >
                      <strong>{a.title}</strong>
                      <span>{a.body}</span>
                    </button>
                  ))
                )}
              </div>
            </div>
          ) : null}
        </div>
        <nav className="admin-nav">
          {NAV_GROUPS.map((group) => {
            const isOpen = !!openGroups[group.id];
            const hasActive = group.items.some((i) => i.id === tab);
            const groupBadge =
              group.id === 'franchise'
                ? Number(adminBadges.franchiseTotal || 0) ||
                pendingPinCount +
                Number(adminBadges.franchisePendingApps || 0) +
                Number(adminBadges.franchisePendingBank || 0)
                : group.id === 'users'
                  ? Number(adminBadges.pendingSellers || 0) + Number(adminBadges.pendingRiders || 0)
                  : group.id === 'catalog'
                    ? Number(adminBadges.pendingProducts || 0)
                    : group.id === 'commerce'
                      ? Number(adminBadges.pendingSupport || 0) +
                      Number(adminBadges.pendingCancels || 0)
                      : 0;
            const GroupIcon = {
              home: LayoutDashboard,
              users: Users,
              catalog: Package,
              commerce: ShoppingBag,
              franchise: Building2,
              marketing: Megaphone,
              email: Mail,
              platform: Settings
            }[group.id] || LayoutDashboard;
            return (
              <div key={group.id} className="admin-nav-group">
                <button
                  type="button"
                  onClick={() => {
                    if (sidebarCollapsed) setSidebarCollapsed(false);
                    if (group.items.length === 1) {
                      goTo(group.items[0].id);
                      return;
                    }
                    const willOpen = !openGroups[group.id];
                    toggleGroup(group.id);
                    // Opening Marketing/Email/etc. — jump to first page so main is never empty
                    if (willOpen && group.items[0] && !group.items.some((i) => i.id === tab)) {
                      goTo(group.items[0].id);
                    }
                  }}
                  className={`admin-nav-btn ${hasActive ? 'is-active' : ''}`}
                >
                  <span className="admin-nav-btn-main">
                    <GroupIcon size={16} />
                    <span className="admin-nav-label">{group.label}</span>
                  </span>
                  <span className="flex items-center gap-1.5">
                    {groupBadge > 0 ? (
                      <span className="min-w-[1.15rem] text-center rounded-full px-1 py-0.5 text-[10px] bg-amber-500 text-white">
                        {groupBadge}
                      </span>
                    ) : null}
                    {group.items.length > 1 ? (
                      <span className="admin-nav-caret text-[10px]">{isOpen ? '▾' : '▸'}</span>
                    ) : null}
                  </span>
                </button>
                {group.items.length > 1 && isOpen ? (
                  <div className="admin-nav-sub">
                    {group.items.map((item) => {
                      const active = tab === item.id;
                      const itemBadge =
                        item.badge === 'pins'
                          ? pendingPinCount || Number(adminBadges.franchisePendingPins || 0)
                          : item.badge === 'franchiseApps'
                            ? Number(adminBadges.franchisePendingApps || 0) +
                            Number(adminBadges.franchisePendingBank || 0)
                            : item.id === 'sellers'
                              ? Number(adminBadges.pendingSellers || 0)
                              : item.id === 'delivery'
                                ? Number(adminBadges.pendingRiders || 0)
                                : item.id === 'products_pending'
                                  ? Number(adminBadges.pendingProducts || 0)
                                  : item.id === 'orders'
                                    ? Number(adminBadges.pendingCancels || 0)
                                    : item.id === 'complaints'
                                      ? Number(adminBadges.pendingSupport || 0)
                                      : 0;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => goTo(item.id)}
                          className={`admin-nav-item ${active ? 'is-active' : ''}`}
                        >
                          <span className="flex items-center justify-between gap-2">
                            <span className="admin-nav-label">{item.label}</span>
                            {itemBadge > 0 ? (
                              <span
                                className="admin-badge"
                              >
                                {itemBadge}
                              </span>
                            ) : null}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })}
        </nav>
      </aside>

      <div className="admin-main">
        <header className="admin-topbar">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              className="admin-icon-btn admin-menu-btn"
              aria-label="Open menu"
              onClick={() => setMobileNavOpen(true)}
            >
              <Menu size={18} />
            </button>
            <div>
              <p>{activeNav?.groupLabel || 'Admin'}</p>
              <h2>{activeNav?.label || 'Dashboard'}</h2>
            </div>
          </div>
          <div className="admin-top-actions">
            <button
              type="button"
              className="admin-theme-btn"
              onClick={toggleAdminTheme}
              aria-label={adminTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {adminTheme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
            </button>
            <Btn className="admin-hide-sm" onClick={onNavigateCustomer}>Storefront</Btn>
            <Btn
              onClick={() => {
                refresh();
                loadAdminInbox();
              }}
            >
              Refresh
            </Btn>
            <Btn variant="primary" onClick={onLogout}>
              Logout
            </Btn>
          </div>
        </header>

        <main className="admin-content min-h-[50vh]">
          {tab === 'dashboard' ? <PanelBanner audience="admin" /> : null}
          {loading && tab !== 'coupons' && tab !== 'banners' && tab !== 'appearance' ? (
            <p className="text-xs font-bold text-slate-500 mb-3">Loading…</p>
          ) : null}
          {flash && (
            <div className="mb-4 px-4 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">
              {flash}
            </div>
          )}
          {(() => {
            try {
              return renderMain();
            } catch (err) {
              return (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm font-bold text-rose-900">
                  Admin page error ({tab}): {err?.message || String(err)}
                </div>
              );
            }
          })()}
        </main>
      </div>

      {productDetail ? (
        <div
          className="fixed inset-0 z-[115] flex items-center justify-center p-4 bg-slate-900/55"
          onClick={() => setProductDetail(null)}
          role="presentation"
        >
          <div
            className="w-full max-w-3xl max-h-[92vh] overflow-auto rounded-2xl bg-white border border-slate-200 shadow-xl"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            {(() => {
              const r = productDetail;
              const sell =
                r.sellingPrice ??
                r.listings?.[0]?.price ??
                (Array.isArray(r.listings)
                  ? r.listings.map((x) => Number(x.price)).find((n) => n > 0)
                  : null);
              const stockQty = r.stockQuantity ?? r.stock ?? r.listings?.[0]?.stockQuantity;
              const discount =
                r.discountPercent != null
                  ? r.discountPercent
                  : sell != null && Number(r.mrp) > Number(sell)
                    ? Math.round(((Number(r.mrp) - Number(sell)) / Number(r.mrp)) * 100)
                    : 0;
              const photos = [r.photoUrl, ...(Array.isArray(r.photos) ? r.photos : [])].filter(
                Boolean
              );
              const uniquePhotos = [...new Set(photos)];
              const Detail = ({ label, value, emphasize }) => (
                <div className="min-w-0">
                  <p className="text-[10px] font-black uppercase tracking-wide text-slate-400">
                    {label}
                  </p>
                  <p
                    className={`text-[12px] font-semibold mt-0.5 break-words ${emphasize ? 'text-emerald-700 font-black text-sm' : 'text-slate-800'
                      }`}
                  >
                    {value ?? '—'}
                  </p>
                </div>
              );
              return (
                <div className="grid lg:grid-cols-[220px_1fr]">
                  <div className="bg-slate-50 border-b lg:border-b-0 lg:border-r border-slate-100 p-3 space-y-2">
                    <button
                      type="button"
                      title="Zoom"
                      className="block w-full"
                      onClick={() =>
                        uniquePhotos[0] &&
                        setAttachmentPreview({
                          url: resolveAttachmentUrl(uniquePhotos[0]),
                          title: r.name || 'Product photo'
                        })
                      }
                    >
                      <img
                        src={uniquePhotos[0] || ''}
                        alt=""
                        className="w-full aspect-square max-h-56 object-contain rounded-xl border bg-white cursor-zoom-in"
                      />
                    </button>
                    {uniquePhotos.length > 1 ? (
                      <div className="flex gap-1.5 overflow-x-auto">
                        {uniquePhotos.slice(1, 6).map((url) => (
                          <button
                            key={url}
                            type="button"
                            onClick={() =>
                              setAttachmentPreview({
                                url: resolveAttachmentUrl(url),
                                title: r.name || 'Product photo'
                              })
                            }
                          >
                            <img
                              src={url}
                              alt=""
                              className="w-12 h-12 rounded-lg object-cover border cursor-zoom-in"
                            />
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                  <div className="p-4 space-y-3 min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-[10px] font-black uppercase tracking-wide text-slate-400">
                          {r.approvalStatus || 'approved'} · product details
                        </p>
                        <h3 className="font-black text-lg text-slate-900 leading-tight">
                          {r.name || 'Untitled'}
                        </h3>
                      </div>
                      <button
                        type="button"
                        onClick={() => setProductDetail(null)}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-bold shrink-0"
                      >
                        Close
                      </button>
                    </div>
                    <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 rounded-xl border border-slate-100 bg-slate-50/80 p-3">
                      <Detail label="Brand" value={r.brand || '—'} />
                      <Detail label="Unit / pack size" value={r.unit || '—'} />
                      <Detail label="SKU" value={r.sku || '—'} />
                      <Detail label="Category" value={r.categoryId?.name || '—'} />
                      <Detail label="Subcategory" value={r.subcategoryId?.name || '—'} />
                      <Detail label="MRP" value={money(r.mrp)} />
                      <Detail
                        label="Selling price"
                        value={sell != null ? money(sell) : 'Not set'}
                        emphasize
                      />
                      <Detail label="Discount" value={discount > 0 ? `${discount}% off` : '—'} />
                      <Detail
                        label="Stock quantity"
                        value={stockQty != null ? String(stockQty) : '—'}
                      />
                      <Detail label="Active" value={r.isActive ? 'Yes' : 'No'} />
                      <Detail
                        label="Submitted"
                        value={
                          r.createdAt ? new Date(r.createdAt).toLocaleString('en-IN') : '—'
                        }
                      />
                    </div>
                    <ProductReturnSettingsEditor
                      key={r._id}
                      product={r}
                      allowLock
                      onSaved={(saved) => {
                        setProductDetail((prev) => ({ ...prev, ...saved }));
                        notify('Return settings saved');
                        refresh();
                      }}
                      onError={notify}
                    />
                    <div>
                      <p className="text-[10px] font-black uppercase tracking-wide text-slate-400 mb-1">
                        Description
                      </p>
                      <p className="text-[12px] font-semibold text-slate-700 whitespace-pre-wrap rounded-xl border border-slate-100 px-3 py-2">
                        {r.description?.trim() || 'No description provided'}
                      </p>
                    </div>
                    <div className="rounded-xl border border-indigo-100 bg-indigo-50/60 p-3 grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      <Detail
                        label="Seller name"
                        value={r.sellerName || r.submittedBy?.name || 'Admin / Master'}
                      />
                      <Detail
                        label="Seller phone"
                        value={r.sellerPhone || r.submittedBy?.phone || '—'}
                      />
                      <Detail label="Seller email" value={r.submittedBy?.email || '—'} />
                      <Detail
                        label="Store name"
                        value={r.storeName || r.sellerStore?.name || '—'}
                      />
                      <Detail
                        label="Store city / PIN"
                        value={
                          [
                            r.storeCity || r.sellerStore?.city,
                            r.storePincode || r.sellerStore?.pincode
                          ]
                            .filter(Boolean)
                            .join(' · ') || '—'
                        }
                      />
                      <Detail
                        label="Store phone"
                        value={r.storePhone || r.sellerStore?.phone || '—'}
                      />
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      ) : null}

      {attachmentPreview?.url ? (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-slate-900/55"
          onClick={() => setAttachmentPreview(null)}
          role="presentation"
        >
          <div
            className="w-full max-w-3xl max-h-[90vh] overflow-auto rounded-2xl bg-white border border-slate-200 shadow-xl p-4"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <div className="flex items-center justify-between gap-3 mb-3">
              <h3 className="text-sm font-black text-slate-900">
                {attachmentPreview.title || 'Attachment'}
              </h3>
              <div className="flex items-center gap-2">
                <a
                  href={attachmentPreview.url}
                  target="_blank"
                  rel="noreferrer"
                  className="px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 text-xs font-bold text-indigo-800 hover:bg-indigo-100"
                >
                  Open in new tab
                </a>
                <button
                  type="button"
                  onClick={() => setAttachmentPreview(null)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50"
                >
                  Close
                </button>
              </div>
            </div>
            {isPdfAttachment(attachmentPreview.url) ? (
              <iframe
                title={attachmentPreview.title || 'PDF'}
                src={attachmentPreview.url}
                className="w-full h-[70vh] rounded-xl border border-slate-200 bg-slate-50"
              />
            ) : (
              <img
                src={attachmentPreview.url}
                alt={attachmentPreview.title || 'Attachment'}
                className="mx-auto max-w-full max-h-[75vh] rounded-xl border border-slate-200 object-contain bg-slate-50"
              />
            )}
          </div>
        </div>
      ) : null}

      <ConfirmModal
        open={!!confirmState}
        title={confirmState?.title}
        message={confirmState?.message}
        confirmLabel={confirmState?.confirmLabel}
        cancelLabel={confirmState?.cancelLabel}
        danger={confirmState?.danger}
        onYes={() => closeConfirm(true)}
        onNo={() => closeConfirm(false)}
      />
    </div>
  );
}
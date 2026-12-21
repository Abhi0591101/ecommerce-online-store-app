import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { JAPTO_LOGO_SRC } from '../brandAssets';
import { Bell, Bike, CircleCheck, CircleX, Clock, History, LayoutDashboard, LifeBuoy, LogOut, Menu, Moon, Package, RefreshCw, Store, Sun, Truck, User, Wallet } from 'lucide-react';
import '../panel-shell.css';
import usePanelLook from '../hooks/usePanelLook';
import useNotificationInbox from '../hooks/useNotificationInbox';
import FormField, { openPanelDatePicker } from '../components/FormField';
import ImageUploadTile from '../components/ImageUploadTile';
import NoticeAttachmentPreview from '../components/NoticeAttachmentPreview';
import PanelBanner from '../components/PanelBanner';
import usePanelConfirm from '../hooks/usePanelConfirm';
import CodRemittancePanel from '../components/CodRemittancePanel';
import PartyEarningStatement from '../components/PartyEarningStatement';
import UploadLimitHint from '../components/UploadLimitHint';
import SearchableSelect from '../components/SearchableSelect';
import MobileInput from '../components/MobileInput';
import { useAuth } from '../context/AuthContext';
import { getSocket, joinRidersRoom } from '../services/socket';
import {
  sanitizeBankAccount,
  sanitizeIfsc,
  sanitizeIndianMobile
} from '../utils/inputSanitize';
import {
  acceptDeliveryApi,
  confirmPickupApi,
  createRiderRequest,
  getAvailableDeliveries,
  getMyDeliveries,
  getRiderNotifications,
  getRiderEarnings,
  getRiderProfile,
  getRiderRequests,
  getRiderStats,
  markAllRiderNotificationsRead,
  markRiderNotificationRead,
  patchDeliveryStatusApi,
  rejectDeliveryApi,
  setRiderDutyApi,
  uploadPublicFile,
  verifyDeliveryOtpApi,
  collectOrderCod
} from '../services/api';
import { cashPayableAmount, isCashCollectionOrder } from '../utils/sellerFulfillmentConfirm';
import { prepareUploadFile } from '../utils/imageCompress';

const TAB_KEY = 'japto_rider_tab';

const TABS = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'orders', label: 'Orders', icon: Package },
  { id: 'active', label: 'Active run', icon: Bike },
  { id: 'history', label: 'History', icon: History },
  { id: 'earnings', label: 'Earnings', icon: Wallet },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'requests', label: 'Requests', icon: LifeBuoy },
  { id: 'profile', label: 'Profile', icon: User }
];

const ACTIVE_STATUSES = new Set([
  'accepted',
  'assigned',
  'reached_pickup',
  'picked_up',
  'on_the_way',
  'reached_customer',
  'arrived_at_store',
  'out_for_delivery'
]);

const HISTORY_DONE = new Set(['delivered', 'cancelled', 'rejected']);

const STATUS_LABELS = {
  accepted: 'Accepted',
  reached_pickup: 'Reached pickup',
  picked_up: 'Picked up',
  on_the_way: 'On the way',
  reached_customer: 'Reached customer',
  delivered: 'Delivered',
  offered: 'Offered',
  assigned: 'Assigned',
  rejected: 'Rejected',
  cancelled: 'Cancelled'
};

const REQUEST_TYPES = [
  { id: 'profile', label: 'Profile change' },
  { id: 'contact', label: 'Contact / email change' },
  { id: 'address', label: 'Address / city change' },
  { id: 'bank', label: 'Bank details' },
  { id: 'vehicle', label: 'Vehicle details' },
  { id: 'document', label: 'Document update' },
  { id: 'payment', label: 'Payment related' },
  { id: 'seller_onboarding', label: 'Seller onboarding' },
  { id: 'general', label: 'General' },
  { id: 'other', label: 'Other' }
];

const emptyUpdateReq = () => ({
  name: '',
  email: '',
  fullAddress: '',
  city: '',
  bankAccount: '',
  ifsc: '',
  vehicleType: '',
  vehicleModel: '',
  plateNumber: '',
  licenseNo: ''
});

const RIDER_DOC_TYPES = [
  { value: 'avatarUrl', label: 'Photograph' },
  { value: 'idProofUrl', label: 'Aadhaar / ID proof' },
  { value: 'rcDocUrl', label: 'RC copy' },
  { value: 'licenseDocUrl', label: 'Driving licence' },
  { value: 'insuranceDocUrl', label: 'Bike insurance' },
  { value: 'bikePhotoUrl', label: 'Bike photograph' },
  { value: 'bankProofUrl', label: 'Bank proof' }
];

const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const pickData = (res) => res?.data ?? res;
const pickList = (res) => {
  const d = pickData(res);
  return Array.isArray(d) ? d : d?.data ?? d?.rows ?? [];
};
const fmtDate = (v) => {
  if (!v) return '—';
  try {
    return new Date(v).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return String(v);
  }
};

const gmapsDir = (lat, lng, label = '') => {
  if (lat == null || lng == null) return null;
  const q = label ? `${lat},${lng} (${encodeURIComponent(label)})` : `${lat},${lng}`;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(q)}`;
};

function Btn({ children, variant = 'default', className = '', type = 'button', ...props }) {
  const style = {
    primary: 'admin-btn admin-btn-primary',
    danger: 'border border-rose-700 bg-rose-700 hover:bg-rose-800 text-white',
    ok: 'border border-emerald-700 bg-emerald-700 hover:bg-emerald-800 text-white',
    default: 'admin-btn'
  }[variant];
  return (
    <button type={type} {...props} className={`rounded-lg px-3 py-2 disabled:opacity-50 disabled:cursor-not-allowed ${style} ${className}`}>
      {children}
    </button>
  );
}

function PanelTable({ cols, rows }) {
  return (
    <div className="admin-table-wrap">
      <table className="admin-table">
        <thead>
          <tr>{cols.map((c) => <th key={c.key} scope="col">{c.label}</th>)}</tr>
        </thead>
        <tbody>
          {!rows?.length ? (
            <tr><td colSpan={cols.length} className="admin-table-empty">No records</td></tr>
          ) : (
            rows.map((row, i) => (
              <tr key={row._id || row.id || i}>
                {cols.map((c) => (
                  <td key={c.key}>{c.render ? c.render(row) : row[c.key]}</td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

const inputCls = 'w-full';

function StatCard({ label, value, sub, icon: Icon = Wallet, tone = 'indigo' }) {
  return (
    <article className={`admin-dash-card tone-${tone}`}>
      <span className="admin-dash-icon"><Icon size={18} /></span>
      <p>{label}</p>
      <strong>{value}</strong>
      {sub && <span className="text-slate-500">{sub}</span>}
    </article>
  );
}

function RiderRequestDetails({ request }) {
  const { type, status, requestedChanges: changes } = request;
  const fields = [
    ['Name', changes?.name],
    ['Email', changes?.email],
    ['Address', changes?.fullAddress],
    ['City', changes?.city],
    ['Bank account', changes?.bankAccount],
    ['IFSC', changes?.ifsc],
    ['Vehicle type', changes?.vehicleType],
    ['Vehicle model', changes?.vehicleModel],
    ['Plate number', changes?.plateNumber],
    ['License number', changes?.licenseNo]
  ];
  if (type === 'document') {
    const doc = RIDER_DOC_TYPES.find((d) => d.value === changes?.documentField);
    fields.push(['Document', changes?.documentLabel || doc?.label || 'Document update']);
    if (changes?.documentUrl) fields.push(['Attachment', 'File attached']);
  }
  if (type === 'seller_onboarding') {
    fields.push(
      ['Seller name', request.sellerName], ['Seller phone', request.sellerPhone],
      ['Shop name', request.shopName], ['Shop address', request.shopAddress], ['Shop details', request.shopInfo]
    );
  }
  const details = fields.filter(([, value]) => String(value ?? '').trim());
  return (
    <article className="panel-list-row space-y-4 py-4 break-words">
      <header className="flex flex-wrap items-center gap-3">
        <h3>{REQUEST_TYPES.find((t) => t.id === type)?.label || 'Support request'}</h3>
        <span className={`admin-status-pill is-${status} capitalize`}>{status}</span>
        <span className="text-slate-500 sm:ml-auto">Submitted {fmtDate(request.createdAt)}</span>
      </header>
      {details.length > 0 && (
        <section>
          <h4 className="mb-2">{type === 'seller_onboarding' ? 'Seller details' : 'Requested changes'}</h4>
          <dl className="admin-detail-grid">
            {details.map(([label, value]) => (
              <div className="admin-detail-item" key={label}>
                <dt className="admin-detail-label">{label}</dt>
                <dd className="admin-detail-value whitespace-pre-wrap">{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      <div>
        <h4 className="admin-detail-label">Message</h4>
        <p className="mt-1 whitespace-pre-wrap">{request.message}</p>
      </div>
      {request.adminNote && (
        <div>
          <h4 className="admin-detail-label">Admin note</h4>
          <p className="mt-1 whitespace-pre-wrap">{request.adminNote}</p>
        </div>
      )}
    </article>
  );
}

export default function RiderHub({ onNavigateCustomer, onNavigateAdmin, onLogout }) {
  const { user, loading: authLoading } = useAuth();
  const [tab, setTab] = useState(() => {
    try {
      return sessionStorage.getItem(TAB_KEY) || 'dashboard';
    } catch {
      return 'dashboard';
    }
  });

  useEffect(() => {
    try {
      sessionStorage.setItem(TAB_KEY, tab);
    } catch {
      /* ignore */
    }
  }, [tab]);

  const { panelTheme, panelLookStyle, togglePanelTheme } = usePanelLook();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const noticeRef = useRef(null);
  const [flash, setFlash] = useState(null);
  const flashTimer = useRef(null);

  const closeMenu = useCallback(() => {
    setMobileNavOpen(false);
    setBellOpen(false);
  }, []);

  useEffect(() => {
    if (!bellOpen && !mobileNavOpen) return;
    const outside = (e) => {
      if (!noticeRef.current?.contains(e.target)) setBellOpen(false);
    };
    const escape = (e) => {
      if (e.key === 'Escape') closeMenu();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [bellOpen, mobileNavOpen, closeMenu]);

  useEffect(() => () => clearTimeout(flashTimer.current), []);
  const [busy, setBusy] = useState(false);
  const [profile, setProfile] = useState(null);
  const [canWork, setCanWork] = useState(false);
  const [stats, setStats] = useState(null);
  const [available, setAvailable] = useState([]);
  const [deliveries, setDeliveries] = useState([]);
  const { items: notifications, unread, load: loadNotifications } = useNotificationInbox(async () => {
    const items = pickList(await getRiderNotifications());
    return { items };
  }, 20000, !authLoading && user?.role === 'driver');
  const [requests, setRequests] = useState([]);
  const [requestView, setRequestView] = useState('form');
  const [historyDate, setHistoryDate] = useState('');
  const [rejectTarget, setRejectTarget] = useState(null);
  const [rejectReason, setRejectReason] = useState('');
  const [otpOpen, setOtpOpen] = useState(false);
  const [otpDeliveryId, setOtpDeliveryId] = useState('');
  const [otpOrderId, setOtpOrderId] = useState('');
  const [otpValue, setOtpValue] = useState('');
  const [otpCod, setOtpCod] = useState(false);
  const [otpAmount, setOtpAmount] = useState(null);
  const { askConfirm, confirmation } = usePanelConfirm();
  const [otpBusy, setOtpBusy] = useState(false);
  const [reqForm, setReqForm] = useState({
    type: 'profile',
    message: '',
    sellerName: '',
    sellerPhone: '',
    shopName: '',
    shopAddress: '',
    shopInfo: ''
  });
  const [updateReq, setUpdateReq] = useState(emptyUpdateReq);
  const [docReqType, setDocReqType] = useState('');
  const [docReqUrl, setDocReqUrl] = useState('');
  const [docUploading, setDocUploading] = useState(false);
  const [dutyBusy, setDutyBusy] = useState(false);
  const pollRef = useRef(null);

  const notify = useCallback((message, tone) => {
    const text = String(message || '');
    const fallback = /fail|error|invalid|could not|denied|unable|exceeds/i.test(text) ? 'error'
      : /required|pending|unavailable|not approved|first|^enter|^select|not supported/i.test(text) ? 'warning'
        : 'success';
    setFlash({ text, tone: tone || fallback });
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), 2500);
  }, []);

  const accountPending = profile?.status === 'pending';
  const ordersLocked = accountPending || !canWork;

  const activeRun = useMemo(
    () => deliveries.find((d) => ACTIVE_STATUSES.has(d.status)) || null,
    [deliveries]
  );

  const loadProfile = useCallback(async () => {
    const res = await getRiderProfile();
    const data = pickData(res);
    setProfile(data);
    setCanWork(!!res?.canWork);
    return data;
  }, []);

  const loadStats = useCallback(async () => {
    const res = await getRiderStats();
    setStats(pickData(res));
  }, []);

  const loadAvailable = useCallback(async () => {
    try {
      const res = await getAvailableDeliveries();
      setAvailable(pickList(res));
    } catch (e) {
      setAvailable([]);
      if (e?.status === 403 || e?.message?.includes('Not approved')) {
        notify('Orders unavailable until Admin approves your account.');
      }
    }
  }, [notify]);

  const loadDeliveries = useCallback(
    async (opts = {}) => {
      const params = {};
      const date = opts.date ?? historyDate;
      if (date) params.date = date;
      if (opts.status) params.status = opts.status;
      const res = await getMyDeliveries(params);
      setDeliveries(pickList(res));
    },
    [historyDate]
  );

  const markAllRead = async () => {
    if (!await askConfirm('Mark all as read?', 'Mark all rider notifications as read?')) return;
    try {
      await markAllRiderNotificationsRead();
      await loadNotifications();
    } catch (err) {
      notify(err.message || 'Could not mark notifications read', 'error');
    }
  };

  const loadRequests = useCallback(async () => {
    const res = await getRiderRequests();
    setRequests(pickList(res));
  }, []);

  const refresh = useCallback(async () => {
    if (!user || user.role !== 'driver') return;
    setBusy(true);
    try {
      await Promise.all([
        loadProfile(),
        loadStats(),
        loadAvailable(),
        loadDeliveries(),
        loadNotifications(),
        loadRequests()
      ]);
      notify('Data refreshed');
    } catch {
      notify('Some data could not be loaded — check connection.');
    } finally {
      setBusy(false);
    }
  }, [user, loadProfile, loadStats, loadAvailable, loadDeliveries, loadNotifications, loadRequests, notify]);

  useEffect(() => {
    if (authLoading || !user || user.role !== 'driver') return;
    setBusy(true);
    Promise.all([
      loadProfile(),
      loadStats(),
      loadAvailable(),
      loadDeliveries(),
      loadRequests()
    ])
      .catch(() => notify('Failed to load rider panel'))
      .finally(() => setBusy(false));
  }, [
    authLoading,
    user,
    loadProfile,
    loadStats,
    loadAvailable,
    loadDeliveries,
    loadRequests,
    notify
  ]);

  useEffect(() => {
    if (profile && reqForm.type === 'profile') {
      prefillsUpdateReq('profile');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when profile first loads
  }, [profile?._id]);

  useEffect(() => {
    if (!user || user.role !== 'driver') return undefined;
    if (pollRef.current) clearInterval(pollRef.current);
    if (profile?.isOnline && canWork && (tab === 'orders' || tab === 'active')) {
      pollRef.current = setInterval(() => {
        loadAvailable().catch(() => { });
        loadDeliveries().catch(() => { });
      }, 20000);
    }
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
      pollRef.current = null;
    };
  }, [user, profile?.isOnline, canWork, tab, loadAvailable, loadDeliveries]);

  useEffect(() => {
    if (!user || user.role !== 'driver') return undefined;
    joinRidersRoom();
    const socket = getSocket();
    const onSync = () => {
      loadAvailable().catch(() => { });
      loadDeliveries().catch(() => { });
    };
    socket.on('connect', onSync);
    socket.on('delivery:revoked', onSync);
    socket.on('delivery:assigned', onSync);
    socket.on('delivery:status', onSync);
    socket.on('order:radar', onSync);
    socket.on('delivery:completed', onSync);
    return () => {
      socket.off('connect', onSync);
      socket.off('delivery:revoked', onSync);
      socket.off('delivery:assigned', onSync);
      socket.off('delivery:status', onSync);
      socket.off('order:radar', onSync);
      socket.off('delivery:completed', onSync);
    };
  }, [user, loadAvailable, loadDeliveries]);

  const toggleDuty = async () => {
    if (!canWork) {
      notify('Admin approval required before you can go on duty.');
      return;
    }
    const next = !profile?.isOnline;
    if (!await askConfirm('Change duty status?', next ? 'Go on duty now?' : 'Go off duty now?')) return;
    setDutyBusy(true);
    try {
      const res = await setRiderDutyApi({ isOnline: next });
      const data = pickData(res);
      setProfile(data);
      notify(next ? 'You are now on duty' : 'You are off duty');
      if (next) await loadAvailable();
    } catch (e) {
      notify(e?.message || 'Could not update duty status');
    } finally {
      setDutyBusy(false);
    }
  };

  const acceptOrder = async (order) => {
    if (ordersLocked) {
      notify(accountPending ? 'Account pending — cannot accept orders yet.' : 'Not approved for deliveries.');
      return;
    }
    if (!profile?.isOnline) {
      notify('Go on duty first to accept orders.');
      return;
    }
    if (!await askConfirm('Accept delivery?', `Accept order ${order.orderNumber || 'for delivery'}?`)) return;
    try {
      await acceptDeliveryApi(order._id || order.id);
      notify('Delivery accepted');
      await loadDeliveries();
      await loadAvailable();
      setTab('active');
    } catch (e) {
      notify(e?.message || 'Accept failed');
    }
  };

  const submitReject = async () => {
    if (!rejectTarget || !rejectReason.trim()) {
      notify('Rejection reason is required');
      return;
    }
    if (!await askConfirm('Reject delivery?', 'Reject this delivery with the entered reason?', true)) return;
    try {
      await rejectDeliveryApi(rejectTarget, rejectReason.trim());
      notify('Delivery rejected');
      setRejectTarget(null);
      setRejectReason('');
      await loadAvailable();
      await loadDeliveries();
    } catch (e) {
      notify(e?.message || 'Reject failed');
    }
  };

  const advanceStatus = async (delivery, nextStatus) => {
    const label = STATUS_LABELS[nextStatus] || nextStatus;
    if (!await askConfirm('Change delivery status?', `Set ${delivery.orderNumber || 'this order'} to “${label}”?`)) return;
    try {
      if (nextStatus === 'picked_up') {
        await confirmPickupApi(delivery._id || delivery.id);
      } else {
        await patchDeliveryStatusApi(delivery._id || delivery.id, nextStatus);
      }
      notify(`Status: ${STATUS_LABELS[nextStatus] || nextStatus}`);
      await loadDeliveries();
      await loadStats();
    } catch (e) {
      notify(e?.message || 'Status update failed');
    }
  };

  const openOtpModal = (delivery) => {
    setOtpDeliveryId(delivery._id || delivery.id);
    setOtpOrderId(delivery.orderId);
    setOtpValue('');
    setOtpCod(isCashCollectionOrder(delivery));
    setOtpAmount(cashPayableAmount(delivery));
    setOtpOpen(true);
  };

  const submitOtp = async () => {
    const otp = otpValue.replace(/\D/g, '');
    if (![4, 6].includes(otp.length)) {
      notify('Enter a 4 or 6 digit OTP');
      return;
    }
    if (otpBusy) return;
    const confirmed = otpCod
      ? await askConfirm('Cash received?', `Have you collected ₹${otpAmount} for this order?`)
      : await askConfirm('Complete delivery?', 'Verify the customer OTP and mark this order as delivered?');
    if (!confirmed) return;
    setOtpBusy(true);
    try {
      if (otpCod) {
        await collectOrderCod(otpOrderId, { otp, amount: otpAmount });
        notify('Cash recorded');
      } else {
        await verifyDeliveryOtpApi(otpDeliveryId, otp);
        notify('Delivery completed successfully');
      }
      setOtpOpen(false);
      setOtpValue('');
      await loadDeliveries();
      await loadProfile();
      await loadStats();
      setTab('dashboard');
    } catch (e) {
      notify(e?.message || 'OTP verification failed');
    } finally {
      setOtpBusy(false);
    }
  };

  const prefillsUpdateReq = (type) => {
    const src = profile || {};
    const next = emptyUpdateReq();
    if (type === 'profile' || type === 'contact') {
      next.name = src.name || '';
      next.email = src.email || '';
    }
    if (type === 'address' || type === 'profile') {
      next.fullAddress = src.fullAddress || '';
      next.city = src.city || '';
    }
    if (type === 'bank' || type === 'payment') {
      next.bankAccount = src.bankAccount || '';
      next.ifsc = src.ifsc || '';
    }
    if (type === 'vehicle') {
      next.vehicleType = src.vehicleType || '';
      next.vehicleModel = src.vehicleModel || '';
      next.plateNumber = src.plateNumber || '';
      next.licenseNo = src.licenseNo || '';
    }
    setUpdateReq(next);
  };

  const onRiderDocUpload = async (file) => {
    if (!file) return;
    setDocUploading(true);
    try {
      const ready = await prepareUploadFile(file);
      const res = await uploadPublicFile(ready, { folder: 'rider-kyc' });
      setDocReqUrl(res.url);
      notify('Document uploaded');
    } catch (err) {
      notify(err?.message || 'Document upload failed — max 500 KB');
    } finally {
      setDocUploading(false);
    }
  };

  const submitRequest = async (e) => {
    e.preventDefault();
    if (!reqForm.message.trim()) {
      notify('Message is required');
      return;
    }
    if (reqForm.type === 'leave' || reqForm.type === 'holiday') {
      notify('Leave/holiday requests are not supported');
      return;
    }
    if (reqForm.type === 'document') {
      if (!docReqType) {
        notify('Select which document you want to update');
        return;
      }
      if (!docReqUrl) {
        notify('Upload the new document first');
        return;
      }
    }
    try {
      const payload = { ...reqForm, message: reqForm.message.trim() };
      const t = reqForm.type;
      if (['profile', 'contact', 'address', 'bank', 'vehicle', 'payment'].includes(t)) {
        const c = {};
        if (t === 'profile' || t === 'contact') {
          if (updateReq.name.trim()) c.name = updateReq.name.trim();
          if (updateReq.email.trim()) c.email = updateReq.email.trim().toLowerCase();
        }
        if (t === 'address' || t === 'profile') {
          if (updateReq.fullAddress.trim()) c.fullAddress = updateReq.fullAddress.trim();
          if (updateReq.city.trim()) c.city = updateReq.city.trim();
        }
        if (t === 'bank' || t === 'payment') {
          if (updateReq.bankAccount.trim()) c.bankAccount = sanitizeBankAccount(updateReq.bankAccount);
          if (updateReq.ifsc.trim()) c.ifsc = sanitizeIfsc(updateReq.ifsc);
        }
        if (t === 'vehicle') {
          if (updateReq.vehicleType.trim()) c.vehicleType = updateReq.vehicleType.trim();
          if (updateReq.vehicleModel.trim()) c.vehicleModel = updateReq.vehicleModel.trim();
          if (updateReq.plateNumber.trim()) c.plateNumber = updateReq.plateNumber.trim().toUpperCase();
          if (updateReq.licenseNo.trim()) c.licenseNo = updateReq.licenseNo.trim().toUpperCase();
        }
        if (Object.keys(c).length) payload.requestedChanges = c;
      }
      if (t === 'document') {
        payload.requestedChanges = {
          documentField: docReqType,
          documentLabel: RIDER_DOC_TYPES.find((d) => d.value === docReqType)?.label || docReqType,
          documentUrl: docReqUrl,
          [docReqType]: docReqUrl
        };
      }
      if (t === 'seller_onboarding' && reqForm.sellerPhone) {
        payload.sellerPhone = sanitizeIndianMobile(reqForm.sellerPhone);
      }
      if (!await askConfirm('Submit request?', 'Send this support request to Admin for review?')) return;
      await createRiderRequest(payload);
      notify(
        ['profile', 'contact', 'address', 'bank', 'vehicle', 'document'].includes(t)
          ? 'Update request sent — Admin must approve before it applies'
          : 'Request submitted — Admin will review'
      );
      setReqForm({
        type: 'profile',
        message: '',
        sellerName: '',
        sellerPhone: '',
        shopName: '',
        shopAddress: '',
        shopInfo: ''
      });
      setUpdateReq(emptyUpdateReq());
      setDocReqType('');
      setDocReqUrl('');
      await loadRequests();
    } catch (err) {
      notify(err?.message || 'Request failed');
    }
  };

  const markRead = async (id) => {
    if (!await askConfirm('Mark as read?', 'Mark this notification as read?')) return;
    try {
      await markRiderNotificationRead(id);
      await loadNotifications();
    } catch (err) {
      notify(err.message || 'Could not mark notification read', 'error');
    }
  };

  const nextStatusAction = (d) => {
    const s = d.status;
    if (s === 'accepted' || s === 'assigned') {
      return { label: 'Reached Pickup', status: 'reached_pickup' };
    }
    if (s === 'reached_pickup' || s === 'arrived_at_store') {
      return { label: 'Picked Up', status: 'picked_up' };
    }
    if (s === 'picked_up') {
      return { label: 'On the Way', status: 'on_the_way' };
    }
    if (s === 'on_the_way' || s === 'out_for_delivery') {
      return { label: 'Reached Customer', status: 'reached_customer' };
    }
    if (s === 'reached_customer') {
      return { label: 'Deliver — enter OTP', otp: true };
    }
    return null;
  };

  const renderAccessGate = () => (
    <div className={`admin-shell panel-shell rider-panel flex items-center justify-center p-6 ${panelTheme === 'dark' ? 'admin-dark' : ''}`} style={panelLookStyle}>
      <div className="max-w-md w-full rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex items-center gap-3 mb-1">
          <img
            src={JAPTO_LOGO_SRC}
            alt="Japto.in"
            className="h-12 w-12 rounded-2xl object-contain bg-white border border-slate-200"
          />
          <h1 className="text-lg font-black text-slate-900">Japto Delivery Boy Panel</h1>
        </div>
        <p className="text-xs font-semibold text-slate-600 mt-2">
          {user
            ? `Signed in as ${user.role}. This area is for delivery partners only.`
            : 'Sign in as a delivery partner to access this panel.'}
        </p>
        <div className="flex flex-wrap gap-2 mt-4">
          <Btn variant="primary" onClick={onNavigateCustomer}>
            Storefront
          </Btn>
          {onNavigateAdmin ? <Btn onClick={onNavigateAdmin}>Login</Btn> : null}
          {onLogout ? <Btn onClick={onLogout}>Logout</Btn> : null}
        </div>
      </div>
    </div>
  );

  if (authLoading) {
    return (
      <div className={`admin-shell panel-shell rider-panel flex items-center justify-center ${panelTheme === 'dark' ? 'admin-dark' : ''}`} style={panelLookStyle}>
        Loading…
      </div>
    );
  }

  if (!user || user.role !== 'driver') {
    return renderAccessGate();
  }

  const historyRows = deliveries.filter((d) => HISTORY_DONE.has(d.status));

  const renderDashboard = () => (
    <div className="admin-dash">
      <section className="admin-dash-hero">
        <div>
          <p className="admin-dash-kicker">Delivery partner · {profile?.status || '—'}</p>
          <h3>{profile?.name || user.name}</h3>
          <p>{activeRun
            ? `Active run · ${activeRun.orderNumber || activeRun._id} · ${STATUS_LABELS[activeRun.status] || activeRun.status}`
            : profile?.isOnline ? 'On duty' : 'Off duty'}</p>
        </div>
        <div className="admin-dash-quick">
          <Btn onClick={() => setTab(activeRun ? 'active' : 'orders')}>{activeRun ? 'Open active run' : 'View orders'}</Btn>
          <Btn onClick={() => setTab('earnings')}>Earnings</Btn>
        </div>
      </section>
      <section className="admin-dash-grid">
        <StatCard icon={Truck} label="Deliveries today" value={stats?.todayDeliveries ?? 0} />
        <StatCard icon={CircleCheck} tone="emerald" label="Successful" value={stats?.totalSuccessful ?? 0} sub="All time" />
        <StatCard icon={Clock} tone="amber" label="Pending" value={stats?.pending ?? 0} sub="In progress" />
        <StatCard icon={CircleX} tone="rose" label="Cancelled" value={stats?.cancelled ?? 0} sub="Rejected / cancelled" />
        <StatCard label="Earnings today" value={money(stats?.todayEarnings ?? profile?.todayEarnings)} />
        <StatCard tone="sky" label="Earnings this month" value={money(stats?.monthEarnings ?? profile?.monthEarnings)} />
      </section>
    </div>
  );

  const renderOrders = () => (
    <div className="space-y-3">
      {ordersLocked ? (
        <p className="panel-note is-warn">
          Order acceptance disabled until your account is approved.
        </p>
      ) : null}
      {!profile?.isOnline ? (
        <p className="text-xs text-slate-500">Turn on duty in the header to receive and accept offers.</p>
      ) : null}
      <PanelTable
        cols={[
          { key: 'orderNumber', label: 'Order' },
          { key: 'storeName', label: 'Store' },
          { key: 'customerName', label: 'Customer' },
          { key: 'deliveryCharge', label: 'Fee', render: (r) => money(r.deliveryCharge) },
          { key: 'status', label: 'Status', render: (r) => STATUS_LABELS[r.status] || r.status },
          {
            key: 'actions',
            label: 'Actions',
            render: (r) => (
              <div className="flex gap-2">
                <Btn
                  variant="ok"
                  disabled={ordersLocked || !profile?.isOnline}
                  onClick={() => acceptOrder(r)}
                >
                  Accept
                </Btn>
                <Btn
                  variant="danger"
                  disabled={ordersLocked}
                  onClick={() => {
                    setRejectTarget(r._id || r.id);
                    setRejectReason('');
                  }}
                >
                  Reject
                </Btn>
              </div>
            )
          }
        ]}
        rows={available}
      />
    </div>
  );

  const renderActive = () => {
    if (!activeRun) {
      return (
        <div className="flex flex-col items-center py-8 text-slate-500">
          No active delivery. Accept an order from the Orders tab.
          <Btn className="mt-3" onClick={() => setTab('orders')}>
            View orders
          </Btn>
        </div>
      );
    }

    const action = nextStatusAction(activeRun);
    const storeNav = gmapsDir(activeRun.storeLat, activeRun.storeLng, activeRun.storeName);
    const custNav = gmapsDir(
      activeRun.customerLat || activeRun.deliveryLat,
      activeRun.customerLng || activeRun.deliveryLng,
      activeRun.deliveryAddress
    );

    return (
      <div className="space-y-4">
        <div className="min-w-0">
          <div className="flex flex-wrap justify-between gap-2 items-start">
            <div>
              <p className="text-xs text-slate-900">{activeRun.orderNumber}</p>
              <p className="text-slate-500 mt-0.5">
                Status: {STATUS_LABELS[activeRun.status] || activeRun.status}
              </p>
              <p className="text-slate-600 mt-1">
                Payment: {activeRun.paymentMode || '—'} · {money(activeRun.grandTotal)}
              </p>
            </div>
            {action ? (
              <Btn
                variant="primary"
                onClick={() => {
                  if (action.otp) openOtpModal(activeRun);
                  else advanceStatus(activeRun, action.status);
                }}
              >
                {action.label}
              </Btn>
            ) : null}
          </div>

          <div className="grid md:grid-cols-2 gap-4 mt-4">
            <div className="panel-list-row py-3 break-words">
              <p className="text-slate-700 uppercase">Pickup — Store</p>
              <p className="text-xs text-slate-900 mt-1">{activeRun.storeName || 'Store'}</p>
              <p className="text-slate-600">{activeRun.storeAddress}</p>
              <div className="flex flex-wrap gap-2 mt-2">
                {activeRun.storePhone ? (
                  <a href={`tel:${activeRun.storePhone}`} className="text-indigo-700 underline">
                    Call store
                  </a>
                ) : null}
                {storeNav ? (
                  <a href={storeNav} target="_blank" rel="noreferrer" className="text-indigo-700 underline">
                    Navigate
                  </a>
                ) : null}
              </div>
            </div>
            <div className="panel-list-row py-3 break-words">
              <p className="text-slate-700 uppercase">Drop — Customer</p>
              <p className="text-xs text-slate-900 mt-1">{activeRun.customerName}</p>
              <p className="text-slate-600">{activeRun.deliveryAddress}</p>
              <p className="text-slate-500">{activeRun.pincode}</p>
              <div className="flex flex-wrap gap-2 mt-2">
                {activeRun.customerPhone ? (
                  <a href={`tel:${activeRun.customerPhone}`} className="text-indigo-700 underline">
                    Call customer
                  </a>
                ) : null}
                {custNav ? (
                  <a href={custNav} target="_blank" rel="noreferrer" className="text-indigo-700 underline">
                    Navigate
                  </a>
                ) : null}
              </div>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            {['reached_pickup', 'picked_up', 'on_the_way', 'reached_customer'].map((st) => (
              <Btn
                key={st}
                disabled={activeRun.status === st}
                onClick={() => advanceStatus(activeRun, st)}
              >
                {STATUS_LABELS[st]}
              </Btn>
            ))}
          </div>
        </div>
      </div>
    );
  };

  const renderHistory = () => (
    <div className="space-y-3">
      <HistoryFilter
        historyDate={historyDate}
        onChange={(v) => setHistoryDate(v)}
        onApply={() => loadDeliveries({ date: historyDate })}
        onClear={() => {
          setHistoryDate('');
          loadDeliveries({ date: '' });
        }}
      />
      <PanelTable
        cols={[
          { key: 'orderNumber', label: 'Order' },
          { key: 'storeName', label: 'Store' },
          { key: 'customerName', label: 'Customer' },
          { key: 'status', label: 'Status', render: (r) => STATUS_LABELS[r.status] || r.status },
          { key: 'updatedAt', label: 'When', render: (r) => fmtDate(r.updatedAt || r.createdAt) },
          { key: 'deliveryCharge', label: 'Fee', render: (r) => money(r.deliveryCharge) }
        ]}
        rows={historyRows.length ? historyRows : deliveries}
      />
    </div>
  );

  const renderEarnings = () => (
    <div className="space-y-4">
      <div className="admin-dash-grid">
        <StatCard label="Today" value={money(stats?.todayEarnings ?? profile?.todayEarnings)} />
        <StatCard label="This month" value={money(stats?.monthEarnings ?? profile?.monthEarnings)} />
      </div>
      <PartyEarningStatement load={getRiderEarnings} onNotify={notify} />
      <CodRemittancePanel onNotify={notify} />
    </div>
  );

  const renderNotifications = () => (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3>{unread} unread</h3>
        <Btn disabled={!unread} onClick={markAllRead}>Mark all read</Btn>
      </div>
      {notifications.map((n) => (
        <article key={n._id} className="panel-notification-item border border-slate-200 p-4 break-words">
          <h3>{n.title}</h3>
          <NoticeAttachmentPreview notification={n} />
          <p className="text-slate-500 mt-1">{fmtDate(n.createdAt)}</p>
          {!n.read && <Btn className="mt-2" onClick={() => markRead(n._id)}>Mark as read</Btn>}
        </article>
      ))}
      {!notifications.length && <p className="panel-note">No notifications</p>}
    </div>
  );

  const renderRequests = () => (
    <div className="space-y-4">
      <div className="admin-banner-tabs" role="group" aria-label="Support requests">
        <button type="button" className={requestView === 'form' ? 'is-active' : ''}
          aria-pressed={requestView === 'form'} onClick={() => setRequestView('form')}>
          New Support Request
        </button>
        <button type="button" className={requestView === 'list' ? 'is-active' : ''}
          aria-pressed={requestView === 'list'} onClick={() => setRequestView('list')}>
          Your requests
        </button>
      </div>
      {requestView === 'form' ? (
      <form onSubmit={submitRequest} onInvalid={() => notify('Please check the required fields', 'warning')} className="grid min-w-0 max-w-2xl">
        <p className="text-slate-500">
          Profile / bank / vehicle updates Admin approval ke baad apply hote hain.
        </p>
        <FormField label="Request type *">
          <SearchableSelect
            options={REQUEST_TYPES.map((t) => ({ value: t.id, label: t.label }))}
            value={reqForm.type}
            onChange={(v) => {
              setReqForm((f) => ({ ...f, type: v }));
              setDocReqType('');
              setDocReqUrl('');
              prefillsUpdateReq(v);
            }}
            placeholder="Select request type"
            required
          />
        </FormField>

        {reqForm.type === 'profile' || reqForm.type === 'contact' ? (
          <div className="grid min-w-0">
            <p className="text-indigo-950">New details (pending Admin approval)</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <FormField label="Name">
                <input
                  className={inputCls} placeholder=" "
                  value={updateReq.name}
                  onChange={(e) => setUpdateReq((p) => ({ ...p, name: e.target.value }))}
                />
              </FormField>
              <FormField label="Email">
                <input
                  type="email"
                  className={inputCls} placeholder=" "
                  value={updateReq.email}
                  onChange={(e) => setUpdateReq((p) => ({ ...p, email: e.target.value.trim() }))}
                />
              </FormField>
            </div>
            {reqForm.type === 'profile' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <FormField label="Full address" className="sm:col-span-2">
                  <input
                    className={inputCls} placeholder=" "
                    value={updateReq.fullAddress}
                    onChange={(e) => setUpdateReq((p) => ({ ...p, fullAddress: e.target.value }))}
                  />
                </FormField>
                <FormField label="City">
                  <input
                    className={inputCls} placeholder=" "
                    value={updateReq.city}
                    onChange={(e) => setUpdateReq((p) => ({ ...p, city: e.target.value }))}
                  />
                </FormField>
              </div>
            ) : null}
          </div>
        ) : null}

        {reqForm.type === 'address' ? (
          <div className="grid min-w-0">
            <p className="text-indigo-950">New address (pending Admin approval)</p>
            <FormField label="Full address *">
              <input
                required
                className={inputCls} placeholder=" "
                value={updateReq.fullAddress}
                onChange={(e) => setUpdateReq((p) => ({ ...p, fullAddress: e.target.value }))}
              />
            </FormField>
            <FormField label="City *">
              <input
                required
                className={inputCls} placeholder=" "
                value={updateReq.city}
                onChange={(e) => setUpdateReq((p) => ({ ...p, city: e.target.value }))}
              />
            </FormField>
          </div>
        ) : null}

        {reqForm.type === 'bank' || reqForm.type === 'payment' ? (
          <div className="grid min-w-0">
            <p className="text-indigo-950">New bank details (pending Admin approval)</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <FormField label="Account number">
                <input
                  className={inputCls} placeholder=" "
                  inputMode="numeric"
                  value={updateReq.bankAccount}
                  onChange={(e) =>
                    setUpdateReq((p) => ({ ...p, bankAccount: sanitizeBankAccount(e.target.value) }))
                  }
                />
              </FormField>
              <FormField label="IFSC">
                <input
                  className={inputCls} placeholder=" "
                  maxLength={11}
                  value={updateReq.ifsc}
                  onChange={(e) => setUpdateReq((p) => ({ ...p, ifsc: sanitizeIfsc(e.target.value) }))}
                  style={{ textTransform: 'uppercase' }}
                />
              </FormField>
            </div>
          </div>
        ) : null}

        {reqForm.type === 'vehicle' ? (
          <div className="grid min-w-0">
            <p className="text-indigo-950">New vehicle details (pending Admin approval)</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <FormField label="Vehicle type">
                <input
                  className={inputCls} placeholder=" "
                  value={updateReq.vehicleType}
                  onChange={(e) => setUpdateReq((p) => ({ ...p, vehicleType: e.target.value }))}
                />
              </FormField>
              <FormField label="Model">
                <input
                  className={inputCls} placeholder=" "
                  value={updateReq.vehicleModel}
                  onChange={(e) => setUpdateReq((p) => ({ ...p, vehicleModel: e.target.value }))}
                />
              </FormField>
              <FormField label="Plate number">
                <input
                  className={inputCls} placeholder=" "
                  value={updateReq.plateNumber}
                  onChange={(e) =>
                    setUpdateReq((p) => ({
                      ...p,
                      plateNumber: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12)
                    }))
                  }
                  style={{ textTransform: 'uppercase' }}
                />
              </FormField>
              <FormField label="Licence number">
                <input
                  className={inputCls} placeholder=" "
                  value={updateReq.licenseNo}
                  onChange={(e) =>
                    setUpdateReq((p) => ({
                      ...p,
                      licenseNo: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20)
                    }))
                  }
                  style={{ textTransform: 'uppercase' }}
                />
              </FormField>
            </div>
          </div>
        ) : null}

        {reqForm.type === 'document' ? (
          <div className="grid min-w-0">
            <p className="text-indigo-950">Document update (pending Admin approval)</p>
            <FormField label="Document type *">
              <SearchableSelect
                options={RIDER_DOC_TYPES}
                value={docReqType}
                onChange={(v) => {
                  setDocReqType(v);
                  setDocReqUrl('');
                }}
                placeholder="Select document (Aadhaar, RC, Licence…)"
                required
              />
            </FormField>
            {docReqType ? (
              <div>
                <p className="mb-2">Upload new {RIDER_DOC_TYPES.find((d) => d.value === docReqType)?.label || 'document'} *</p>
                <ImageUploadTile label="Add file" accept="image/*,.pdf" disabled={docUploading}
                  onFiles={(files) => onRiderDocUpload(files[0])} />
                <UploadLimitHint />
                {docUploading ? (
                  <p className="panel-note is-warn">Uploading…</p>
                ) : docReqUrl ? (
                  <p className="panel-note">Attached ✓</p>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        <FormField label="Message *">
          <textarea
            className="w-full min-h-[72px]"
            value={reqForm.message}
            onChange={(e) => setReqForm((f) => ({ ...f, message: e.target.value }))}
            required
            placeholder=" "
          />
        </FormField>
        {reqForm.type === 'seller_onboarding' ? (
          <SellerFields reqForm={reqForm} setReqForm={setReqForm} />
        ) : null}
        <Btn type="submit" variant="primary" className="w-full">
          Submit to Admin
        </Btn>
      </form>
      ) : (
        <div className="space-y-2">
          {requests.map((r) => <RiderRequestDetails key={r._id} request={r} />)}
          {!requests.length ? (
            <p className="text-xs text-slate-400 text-center py-8">No requests yet</p>
          ) : null}
        </div>
      )}
    </div>
  );

  const renderProfile = () => {
    if (!profile) return null;
    const rows = [
      ['Status', profile.status],
      ['Name', profile.name],
      ['Email', profile.email],
      ['Phone', profile.phone],
      ['Address', profile.fullAddress],
      ['City', profile.city],
      ['Aadhaar', profile.aadhaarNo],
      ['Vehicle type', profile.vehicleType],
      ['Vehicle model', profile.vehicleModel],
      ['Plate number', profile.plateNumber],
      ['License number', profile.licenseNo],
      ['Bank account', profile.bankAccount],
      ['IFSC', profile.ifsc]
    ];
    const docs = [
      ['ID proof', profile.idProofUrl],
      ['RC document', profile.rcDocUrl],
      ['License', profile.licenseDocUrl],
      ['Insurance', profile.insuranceDocUrl],
      ['Bike photo', profile.bikePhotoUrl],
      ['Bank proof', profile.bankProofUrl],
      ['Profile photo', profile.avatarUrl]
    ];
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p>Profile changes require Admin approval.</p>
          <Btn onClick={() => navigate('requests')}>Request changes</Btn>
        </div>
        {profile.statusReason ? (
          <div className="min-w-0">
            <p className="text-slate-500">Status note</p>
            <p className="text-xs text-slate-600 mt-1">{profile.statusReason}</p>
          </div>
        ) : null}
        <div className="admin-detail-grid">
          {rows.map(([label, value]) => (
            <div key={label}>
              <p className="admin-detail-label">{label}</p>
              <p className="admin-detail-value break-words">
                {value || '—'}
              </p>
            </div>
          ))}
        </div>
        <div className="min-w-0 space-y-2">
          <p className="text-xs text-slate-800">Documents</p>
          {docs.map(([label, url]) => (
            <div
              key={label}
              className="flex items-center justify-between gap-2 border-b border-slate-50 py-1.5 last:border-0"
            >
              <span className="text-slate-700">{label}</span>
              {url ? (
                <a
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-indigo-700 underline shrink-0"
                >
                  View
                </a>
              ) : (
                <span className="text-slate-400">Not uploaded</span>
              )}
            </div>
          ))}
        </div>
      </div>
    );
  };

  const renderMain = () => {
    if (busy && !profile) {
      return <p className="text-xs text-slate-500">Loading panel data…</p>;
    }
    switch (tab) {
      case 'dashboard':
        return renderDashboard();
      case 'orders':
        return renderOrders();
      case 'active':
        return renderActive();
      case 'history':
        return renderHistory();
      case 'earnings':
        return renderEarnings();
      case 'notifications':
        return renderNotifications();
      case 'requests':
        return renderRequests();
      case 'profile':
        return renderProfile();
      default:
        return renderDashboard();
    }
  };

  const navigate = (id) => {
    closeMenu();
    if (id === 'requests') setRequestView('form');
    setTab(id);
  };

  return (
    <div
      className={`admin-shell panel-shell rider-panel flex ${panelTheme === 'dark' ? 'admin-dark' : ''}`}
      style={panelLookStyle}
      onClickCapture={openPanelDatePicker}
    >
      <button type="button" aria-label="Close menu" className={`admin-backdrop ${mobileNavOpen ? 'is-open' : ''}`} onClick={closeMenu} />
      <aside className={`admin-sidebar ${sidebarCollapsed ? 'is-collapsed' : ''} ${mobileNavOpen ? 'is-open' : ''}`}>
        <div className="admin-sidebar-brand">
          <img src={JAPTO_LOGO_SRC} alt="Japto.in" />
          <div className="admin-sidebar-copy min-w-0">
            <h1>Japto Delivery</h1>
            <p className="truncate">{profile?.name || user.name}</p>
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
            <span className="admin-nav-label">Notifications</span>
            {unread > 0 && <span className="admin-badge">{unread > 99 ? '99+' : unread}</span>}
          </button>
          {bellOpen && (
            <div className="admin-bell-panel">
              <div className="admin-bell-head">
                <p>Rider notifications</p>
                <button type="button" disabled={!unread} onClick={markAllRead}>Mark all read</button>
              </div>
              <div className="admin-bell-list">
                {!notifications.length && <p className="admin-bell-empty">No notifications</p>}
                {notifications.map((n) => (
                  <div key={n._id}>
                    <strong>{n.title}{!n.read && ' · New'}</strong>
                    <NoticeAttachmentPreview notification={n} compact />
                    <span>{fmtDate(n.createdAt)}</span>
                    <Btn className="mt-2" onClick={() => navigate('notifications')}>Open</Btn>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
        <nav className="admin-nav" aria-label="Rider">
          {TABS.map(({ id, label, icon: Icon }) => (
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
          <button type="button" className="admin-collapse-btn" aria-label="Storefront" onClick={onNavigateCustomer}>
            <Store size={16} /><span className="admin-nav-label">Storefront</span>
          </button>
          <button type="button" className="admin-collapse-btn mt-2" aria-label="Logout" onClick={onLogout}>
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
              <p>Rider</p>
              <h2>{TABS.find((t) => t.id === tab)?.label || 'Dashboard'}</h2>
            </div>
          </div>
          <div className="admin-top-actions">
            <Btn variant={profile?.isOnline ? 'ok' : 'default'} disabled={dutyBusy || !canWork}
              onClick={toggleDuty} title={!canWork ? 'Awaiting admin approval' : 'Toggle duty'}>
              {dutyBusy ? 'Updating…' : profile?.isOnline ? 'On duty' : 'Off duty'}
            </Btn>
            <button type="button" className="admin-theme-btn" onClick={togglePanelTheme}
              aria-label={panelTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}>
              {panelTheme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
            </button>
            <button type="button" className="admin-icon-btn" aria-label="Refresh" title="Refresh" disabled={busy} onClick={refresh}>
              <RefreshCw size={16} className={busy ? 'animate-spin' : ''} />
            </button>
            <Btn className="admin-hide-sm" onClick={onNavigateCustomer}>Storefront</Btn>
            <Btn className="admin-hide-sm" variant="primary" onClick={onLogout}>Logout</Btn>
          </div>
        </header>
        <main className="admin-content">
          {tab === 'dashboard' && <PanelBanner audience="delivery" />}
          {accountPending ? (
            <p className="panel-note is-warn">Your account is pending Admin approval. You can request profile updates, but cannot accept orders yet.</p>
          ) : profile && !canWork ? (
            <p className="panel-note is-warn">Admin approval required to go on duty.</p>
          ) : null}
          {renderMain()}
        </main>
      </div>

      {flash && <div role="status" className={`admin-toast is-${flash.tone}`}>{flash.text}</div>}

      {rejectTarget ? (
        <div className="fixed inset-0 z-[115] flex items-center justify-center bg-slate-900/40 p-4">
          <div role="dialog" aria-modal="true" className="w-full max-w-sm max-h-[90dvh] overflow-auto bg-white border border-slate-200 p-4 shadow-xl">
            <h3 className="text-sm text-slate-900">Reject delivery</h3>
            <p className="text-slate-600 mt-1">Reason is required.</p>
            <textarea
              className={`${inputCls} mt-3 min-h-[80px]`}
              aria-label="Rejection reason"
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="e.g. too far, vehicle issue…"
            />
            <div className="flex flex-wrap gap-2 mt-3 justify-end">
              <Btn onClick={() => setRejectTarget(null)}>Cancel</Btn>
              <Btn variant="danger" onClick={submitReject}>
                Reject
              </Btn>
            </div>
          </div>
        </div>
      ) : null}

      {otpOpen ? (
        <div className="fixed inset-0 z-[115] flex items-center justify-center bg-slate-900/40 p-4">
          <div role="dialog" aria-modal="true" className="w-full max-w-sm max-h-[90dvh] overflow-auto bg-white border border-slate-200 p-4 shadow-xl">
            <h3 className="text-sm text-slate-900">Customer OTP</h3>
            <p className="text-slate-600 mt-1">Enter the 4 or 6 digit code from the customer.</p>
            {otpCod ? (
              <p className="text-slate-800 mt-2">Payable ₹{otpAmount}</p>
            ) : null}
            <input
              className={`${inputCls} mt-3 text-center text-lg tracking-widest`}
              inputMode="numeric"
              maxLength={6}
              aria-label="Customer OTP"
              value={otpValue}
              onChange={(e) => setOtpValue(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="····"
              autoFocus
            />
            <div className="flex flex-wrap gap-2 mt-3 justify-end">
              <Btn onClick={() => setOtpOpen(false)}>Cancel</Btn>
              <Btn variant="primary" onClick={submitOtp} disabled={otpBusy}>
                {otpCod ? 'Cash received' : 'Verify & deliver'}
              </Btn>
            </div>
          </div>
        </div>
      ) : null}
      {confirmation}
    </div>
  );
}

function HistoryFilter({ historyDate, onChange, onApply, onClear }) {
  return (
    <div className="flex flex-wrap gap-2 items-end">
      <FormField label="Filter by date" className="w-full sm:w-auto">
        <input
          type="date"
          className={inputCls}
          value={historyDate}
          onChange={(e) => onChange(e.target.value)}
        />
      </FormField>
      <Btn onClick={onApply}>Apply</Btn>
      <Btn onClick={onClear}>Clear</Btn>
    </div>
  );
}

function SellerFields({ reqForm, setReqForm }) {
  return (
    <div className="grid min-w-0">
      <p className="text-slate-700">Seller onboarding details</p>
      <FormField label="Seller name">
        <input
          className={inputCls} placeholder=" "
          value={reqForm.sellerName}
          onChange={(e) => setReqForm((f) => ({ ...f, sellerName: e.target.value }))}
        />
      </FormField>
      <FormField label="Seller phone">
        <MobileInput
          placeholder=" "
          value={reqForm.sellerPhone}
          onChange={(v) => setReqForm((f) => ({ ...f, sellerPhone: v }))}
        />
      </FormField>
      <FormField label="Shop name">
        <input
          className={inputCls} placeholder=" "
          value={reqForm.shopName}
          onChange={(e) => setReqForm((f) => ({ ...f, shopName: e.target.value }))}
        />
      </FormField>
      <FormField label="Shop address">
        <input
          className={inputCls} placeholder=" "
          value={reqForm.shopAddress}
          onChange={(e) => setReqForm((f) => ({ ...f, shopAddress: e.target.value }))}
        />
      </FormField>
      <FormField label="Additional shop info">
        <textarea
          className="w-full min-h-[60px]" placeholder=" "
          value={reqForm.shopInfo}
          onChange={(e) => setReqForm((f) => ({ ...f, shopInfo: e.target.value }))}
        />
      </FormField>
    </div>
  );
}


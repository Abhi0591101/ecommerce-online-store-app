import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { JAPTO_LOGO_SRC } from '../brandAssets';
import NotificationBell from '../components/NotificationBell';
import NoticeAttachmentPreview from '../components/NoticeAttachmentPreview';
import PanelBanner from '../components/PanelBanner';
import ConfirmModal from '../components/ConfirmModal';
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
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'orders', label: 'Orders' },
  { id: 'active', label: 'Active run' },
  { id: 'history', label: 'History' },
  { id: 'earnings', label: 'Earnings' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'requests', label: 'Requests' },
  { id: 'profile', label: 'Profile' }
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

function Btn({ children, onClick, variant = 'default', className = '', disabled, type = 'button' }) {
  const base = 'px-2.5 py-1 rounded-lg text-[11px] font-bold border transition disabled:opacity-50';
  const styles =
    variant === 'primary'
      ? 'bg-slate-900 text-white border-slate-900'
      : variant === 'danger'
        ? 'bg-red-50 text-red-700 border-red-200'
        : variant === 'ok'
          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50';
  return (
    <button type={type} disabled={disabled} onClick={onClick} className={`${base} ${styles} ${className}`}>
      {children}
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
                {c.label || c}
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

function StatCard({ label, value, sub }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3">
      <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wide">{label}</p>
      <p className="text-lg font-black text-slate-900 mt-1">{value}</p>
      {sub ? <p className="text-[10px] font-semibold text-slate-400 mt-0.5">{sub}</p> : null}
    </div>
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

  const [flash, setFlash] = useState('');
  const [busy, setBusy] = useState(false);
  const [profile, setProfile] = useState(null);
  const [canWork, setCanWork] = useState(false);
  const [stats, setStats] = useState(null);
  const [available, setAvailable] = useState([]);
  const [deliveries, setDeliveries] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [requests, setRequests] = useState([]);
  const [historyDate, setHistoryDate] = useState('');
  const [rejectTarget, setRejectTarget] = useState(null);
  const [rejectReason, setRejectReason] = useState('');
  const [otpOpen, setOtpOpen] = useState(false);
  const [otpDeliveryId, setOtpDeliveryId] = useState('');
  const [otpOrderId, setOtpOrderId] = useState('');
  const [otpValue, setOtpValue] = useState('');
  const [otpCod, setOtpCod] = useState(false);
  const [otpAmount, setOtpAmount] = useState(null);
  const [cashOpen, setCashOpen] = useState(false);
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

  const notify = useCallback((msg) => {
    setFlash(msg);
    setTimeout(() => setFlash(''), 3200);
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
      if (opts.date || historyDate) params.date = opts.date || historyDate;
      if (opts.status) params.status = opts.status;
      const res = await getMyDeliveries(params);
      setDeliveries(pickList(res));
    },
    [historyDate]
  );

  const loadNotifications = useCallback(async () => {
    const res = await getRiderNotifications();
    setNotifications(pickList(res));
  }, []);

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
      loadNotifications(),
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
    loadNotifications,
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
        loadAvailable().catch(() => {});
        loadDeliveries().catch(() => {});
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
      loadAvailable().catch(() => {});
      loadDeliveries().catch(() => {});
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

  const acceptOrder = async (id) => {
    if (ordersLocked) {
      notify(accountPending ? 'Account pending — cannot accept orders yet.' : 'Not approved for deliveries.');
      return;
    }
    if (!profile?.isOnline) {
      notify('Go on duty first to accept orders.');
      return;
    }
    try {
      await acceptDeliveryApi(id);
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
    setCashOpen(false);
    setOtpOpen(true);
  };

  const submitOtp = async () => {
    const otp = otpValue.replace(/\D/g, '');
    if (![4, 6].includes(otp.length)) {
      notify('Enter a 4 or 6 digit OTP');
      return;
    }
    if (otpBusy) return;
    setOtpBusy(true);
    try {
      if (otpCod) {
        await collectOrderCod(otpOrderId, { otp, amount: otpAmount });
        notify('Cash recorded');
      } else {
        await verifyDeliveryOtpApi(otpDeliveryId, otp);
        notify('Delivery completed successfully');
      }
      setCashOpen(false);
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

  const askCashReceived = () => {
    const otp = otpValue.replace(/\D/g, '');
    if (![4, 6].includes(otp.length)) {
      notify('Enter a 4 or 6 digit OTP');
      return;
    }
    setCashOpen(true);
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
    try {
      await markRiderNotificationRead(id);
      await loadNotifications();
    } catch {
      /* ignore */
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
    <div className="min-h-screen bg-slate-100 flex items-center justify-center p-6">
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
      <div className="min-h-screen bg-slate-100 flex items-center justify-center text-slate-600 text-sm font-bold">
        Loading…
      </div>
    );
  }

  if (!user || user.role !== 'driver') {
    return renderAccessGate();
  }

  const historyRows = deliveries.filter((d) => HISTORY_DONE.has(d.status));

  const renderDashboard = () => (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <StatCard label="Today" value={stats?.todayDeliveries ?? 0} sub="Deliveries" />
        <StatCard label="Successful" value={stats?.totalSuccessful ?? 0} sub="All time" />
        <StatCard label="Pending" value={stats?.pending ?? 0} sub="In progress" />
        <StatCard label="Cancelled" value={stats?.cancelled ?? 0} sub="Rejected / cancelled" />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <StatCard label="Earnings today" value={money(stats?.todayEarnings ?? profile?.todayEarnings)} />
        <StatCard label="Earnings this month" value={money(stats?.monthEarnings ?? profile?.monthEarnings)} />
        <StatCard
          label="Account"
          value={profile?.status || '—'}
          sub={profile?.isOnline ? 'On duty' : 'Off duty'}
        />
      </div>
      {activeRun ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-semibold text-amber-900">
          Active run: {activeRun.orderNumber || activeRun._id} — {STATUS_LABELS[activeRun.status] || activeRun.status}
          <Btn className="ml-2" variant="primary" onClick={() => setTab('active')}>
            Open
          </Btn>
        </div>
      ) : null}
    </div>
  );

  const renderOrders = () => (
    <div className="space-y-3">
      {ordersLocked ? (
        <p className="text-xs font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
          Order acceptance disabled until your account is approved.
        </p>
      ) : null}
      {!profile?.isOnline ? (
        <p className="text-xs font-semibold text-slate-500">Turn on duty in the header to receive and accept offers.</p>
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
              <div className="flex gap-1" onClick={(e) => e.stopPropagation()}>
                <Btn
                  variant="ok"
                  disabled={ordersLocked || !profile?.isOnline}
                  onClick={() => acceptOrder(r._id || r.id)}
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
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-slate-500 text-xs font-bold">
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
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap justify-between gap-2 items-start">
            <div>
              <p className="text-xs font-black text-slate-900">{activeRun.orderNumber}</p>
              <p className="text-[10px] font-bold text-slate-500 mt-0.5">
                Status: {STATUS_LABELS[activeRun.status] || activeRun.status}
              </p>
              <p className="text-[10px] font-semibold text-slate-600 mt-1">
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
            <div className="rounded-lg bg-slate-50 border border-slate-100 p-3">
              <p className="text-[10px] font-black text-slate-700 uppercase">Pickup — Store</p>
              <p className="text-xs font-bold text-slate-900 mt-1">{activeRun.storeName || 'Store'}</p>
              <p className="text-[10px] text-slate-600">{activeRun.storeAddress}</p>
              <div className="flex flex-wrap gap-2 mt-2">
                {activeRun.storePhone ? (
                  <a href={`tel:${activeRun.storePhone}`} className="text-[11px] font-bold text-emerald-700">
                    Call store
                  </a>
                ) : null}
                {storeNav ? (
                  <a href={storeNav} target="_blank" rel="noreferrer" className="text-[11px] font-bold text-slate-700">
                    Navigate
                  </a>
                ) : null}
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 border border-slate-100 p-3">
              <p className="text-[10px] font-black text-slate-700 uppercase">Drop — Customer</p>
              <p className="text-xs font-bold text-slate-900 mt-1">{activeRun.customerName}</p>
              <p className="text-[10px] text-slate-600">{activeRun.deliveryAddress}</p>
              <p className="text-[10px] text-slate-500">{activeRun.pincode}</p>
              <div className="flex flex-wrap gap-2 mt-2">
                {activeRun.customerPhone ? (
                  <a href={`tel:${activeRun.customerPhone}`} className="text-[11px] font-bold text-emerald-700">
                    Call customer
                  </a>
                ) : null}
                {custNav ? (
                  <a href={custNav} target="_blank" rel="noreferrer" className="text-[11px] font-bold text-slate-700">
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
      <motionControl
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
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <StatCard label="Today" value={money(stats?.todayEarnings ?? profile?.todayEarnings)} />
        <StatCard label="This month" value={money(stats?.monthEarnings ?? profile?.monthEarnings)} />
      </div>
      <PartyEarningStatement load={getRiderEarnings} onNotify={notify} />
      <CodRemittancePanel onNotify={notify} />
    </div>
  );

  const renderNotifications = () => (
    <div className="space-y-2">
      {notifications.map((n) => (
        <div
          key={n._id}
          role="button"
          tabIndex={0}
          onClick={() => markRead(n._id)}
          className={`w-full text-left rounded-xl border p-3 ${
            n.read ? 'border-slate-100 bg-slate-50 opacity-75' : 'border-slate-200 bg-white'
          }`}
        >
          <p className="text-xs font-black text-slate-900">{n.title}</p>
          <NoticeAttachmentPreview notification={n} />
          <p className="text-[10px] text-slate-400 mt-1">{fmtDate(n.createdAt)}</p>
        </div>
      ))}
      {!notifications.length ? (
        <p className="text-xs font-bold text-slate-400 text-center py-8">No notifications</p>
      ) : null}
    </div>
  );

  const renderRequests = () => (
    <div className="grid lg:grid-cols-2 gap-4">
      <form onSubmit={submitRequest} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs">
        <h3 className="text-sm font-black text-slate-900">New Support Request</h3>
        <p className="text-[10px] font-semibold text-slate-500">
          Profile / bank / vehicle updates Admin approval ke baad apply hote hain.
        </p>
        <div>
          <label className="font-bold text-slate-700 block mb-1">Request type *</label>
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
        </div>

        {reqForm.type === 'profile' || reqForm.type === 'contact' ? (
          <div className="space-y-2 rounded-xl border border-indigo-100 bg-indigo-50/50 p-3">
            <p className="font-black text-indigo-950">New details (pending Admin approval)</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label className="block text-[10px] font-bold text-slate-600">
                Name
                <input
                  className={`${inputCls} mt-1 bg-white`}
                  value={updateReq.name}
                  onChange={(e) => setUpdateReq((p) => ({ ...p, name: e.target.value }))}
                />
              </label>
              <label className="block text-[10px] font-bold text-slate-600">
                Email
                <input
                  type="email"
                  className={`${inputCls} mt-1 bg-white`}
                  value={updateReq.email}
                  onChange={(e) => setUpdateReq((p) => ({ ...p, email: e.target.value.trim() }))}
                />
              </label>
            </div>
            {reqForm.type === 'profile' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className="block text-[10px] font-bold text-slate-600 sm:col-span-2">
                  Full address
                  <input
                    className={`${inputCls} mt-1 bg-white`}
                    value={updateReq.fullAddress}
                    onChange={(e) => setUpdateReq((p) => ({ ...p, fullAddress: e.target.value }))}
                  />
                </label>
                <label className="block text-[10px] font-bold text-slate-600">
                  City
                  <input
                    className={`${inputCls} mt-1 bg-white`}
                    value={updateReq.city}
                    onChange={(e) => setUpdateReq((p) => ({ ...p, city: e.target.value }))}
                  />
                </label>
              </div>
            ) : null}
          </div>
        ) : null}

        {reqForm.type === 'address' ? (
          <div className="space-y-2 rounded-xl border border-indigo-100 bg-indigo-50/50 p-3">
            <p className="font-black text-indigo-950">New address (pending Admin approval)</p>
            <label className="block text-[10px] font-bold text-slate-600">
              Full address *
              <input
                required
                className={`${inputCls} mt-1 bg-white`}
                value={updateReq.fullAddress}
                onChange={(e) => setUpdateReq((p) => ({ ...p, fullAddress: e.target.value }))}
              />
            </label>
            <label className="block text-[10px] font-bold text-slate-600">
              City *
              <input
                required
                className={`${inputCls} mt-1 bg-white`}
                value={updateReq.city}
                onChange={(e) => setUpdateReq((p) => ({ ...p, city: e.target.value }))}
              />
            </label>
          </div>
        ) : null}

        {reqForm.type === 'bank' || reqForm.type === 'payment' ? (
          <div className="space-y-2 rounded-xl border border-indigo-100 bg-indigo-50/50 p-3">
            <p className="font-black text-indigo-950">New bank details (pending Admin approval)</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label className="block text-[10px] font-bold text-slate-600">
                Account number
                <input
                  className={`${inputCls} mt-1 bg-white`}
                  inputMode="numeric"
                  value={updateReq.bankAccount}
                  onChange={(e) =>
                    setUpdateReq((p) => ({ ...p, bankAccount: sanitizeBankAccount(e.target.value) }))
                  }
                />
              </label>
              <label className="block text-[10px] font-bold text-slate-600">
                IFSC
                <input
                  className={`${inputCls} mt-1 bg-white`}
                  maxLength={11}
                  value={updateReq.ifsc}
                  onChange={(e) => setUpdateReq((p) => ({ ...p, ifsc: sanitizeIfsc(e.target.value) }))}
                  style={{ textTransform: 'uppercase' }}
                />
              </label>
            </div>
          </div>
        ) : null}

        {reqForm.type === 'vehicle' ? (
          <div className="space-y-2 rounded-xl border border-indigo-100 bg-indigo-50/50 p-3">
            <p className="font-black text-indigo-950">New vehicle details (pending Admin approval)</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label className="block text-[10px] font-bold text-slate-600">
                Vehicle type
                <input
                  className={`${inputCls} mt-1 bg-white`}
                  value={updateReq.vehicleType}
                  onChange={(e) => setUpdateReq((p) => ({ ...p, vehicleType: e.target.value }))}
                />
              </label>
              <label className="block text-[10px] font-bold text-slate-600">
                Model
                <input
                  className={`${inputCls} mt-1 bg-white`}
                  value={updateReq.vehicleModel}
                  onChange={(e) => setUpdateReq((p) => ({ ...p, vehicleModel: e.target.value }))}
                />
              </label>
              <label className="block text-[10px] font-bold text-slate-600">
                Plate number
                <input
                  className={`${inputCls} mt-1 bg-white`}
                  value={updateReq.plateNumber}
                  onChange={(e) =>
                    setUpdateReq((p) => ({
                      ...p,
                      plateNumber: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12)
                    }))
                  }
                  style={{ textTransform: 'uppercase' }}
                />
              </label>
              <label className="block text-[10px] font-bold text-slate-600">
                Licence number
                <input
                  className={`${inputCls} mt-1 bg-white`}
                  value={updateReq.licenseNo}
                  onChange={(e) =>
                    setUpdateReq((p) => ({
                      ...p,
                      licenseNo: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20)
                    }))
                  }
                  style={{ textTransform: 'uppercase' }}
                />
              </label>
            </div>
          </div>
        ) : null}

        {reqForm.type === 'document' ? (
          <div className="space-y-2 rounded-xl border border-indigo-100 bg-indigo-50/50 p-3">
            <p className="font-black text-indigo-950">Document update (pending Admin approval)</p>
            <div>
              <label className="font-bold text-slate-700 block mb-1">Document type *</label>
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
            </div>
            {docReqType ? (
              <div>
                <label className="font-bold text-slate-700 block mb-1">
                  Upload new {RIDER_DOC_TYPES.find((d) => d.value === docReqType)?.label || 'document'} *
                </label>
                <input
                  type="file"
                  accept="image/*,.pdf"
                  disabled={docUploading}
                  required={!docReqUrl}
                  onChange={(e) => onRiderDocUpload(e.target.files?.[0])}
                  className="text-[10px] file:rounded-lg file:border-0 file:bg-indigo-50 file:px-2 file:py-1 file:font-bold file:text-indigo-700"
                />
                <UploadLimitHint />
                {docUploading ? (
                  <p className="text-[10px] font-bold text-amber-700 mt-1">Uploading…</p>
                ) : docReqUrl ? (
                  <p className="text-[10px] font-bold text-emerald-700 mt-1">Attached ✓</p>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        <label className="block text-[10px] font-bold text-slate-600">
          Message *
          <textarea
            className={`${inputCls} mt-1 min-h-[72px]`}
            value={reqForm.message}
            onChange={(e) => setReqForm((f) => ({ ...f, message: e.target.value }))}
            required
            placeholder={
              reqForm.type === 'address'
                ? 'Why do you need to update address?'
                : reqForm.type === 'bank' || reqForm.type === 'payment'
                  ? 'Why do you need to update bank details?'
                  : reqForm.type === 'vehicle'
                    ? 'Why do you need to update vehicle details?'
                    : reqForm.type === 'document'
                      ? 'Why do you need to update this document?'
                      : 'Describe the change you need…'
            }
          />
        </label>
        {reqForm.type === 'seller_onboarding' ? (
          <motionSellerFields reqForm={reqForm} setReqForm={setReqForm} inputCls={inputCls} />
        ) : null}
        <Btn type="submit" variant="primary" className="w-full">
          Submit to Company / Admin
        </Btn>
      </form>
      <div>
        <h3 className="text-xs font-black text-slate-900 mb-2">Your requests</h3>
        <div className="space-y-2">
          {requests.map((r) => (
            <div key={r._id} className="rounded-xl border border-slate-100 bg-white p-3">
              <p className="text-xs font-bold text-slate-900">
                {r.type} · {r.status}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">{r.message}</p>
              {r.type === 'document' && r.requestedChanges ? (
                <p className="mt-1 text-[10px] font-semibold text-indigo-800">
                  Document: {r.requestedChanges.documentLabel || r.requestedChanges.documentField || '—'}
                  {r.requestedChanges.documentUrl ? ' · file attached' : ''}
                </p>
              ) : r.requestedChanges ? (
                <p className="mt-1 text-[10px] font-semibold text-indigo-800">
                  Requested:{' '}
                  {Object.entries(r.requestedChanges)
                    .filter(
                      ([k, v]) =>
                        v != null &&
                        String(v).trim() !== '' &&
                        !['documentField', 'documentLabel', 'documentUrl'].includes(k)
                    )
                    .map(([k, v]) => `${k}=${v}`)
                    .join(' · ') || '—'}
                </p>
              ) : null}
              <p className="text-[10px] text-slate-400 mt-1">{fmtDate(r.createdAt)}</p>
            </div>
          ))}
          {!requests.length ? (
            <p className="text-xs font-bold text-slate-400 text-center py-8">No requests yet</p>
          ) : null}
        </div>
      </div>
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
      <div className="max-w-2xl space-y-4">
        <div className="rounded-xl border border-amber-100 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-900">
          Profile read-only hai. Change chahiye to{' '}
          <button
            type="button"
            className="underline font-black"
            onClick={() => setTab('requests')}
          >
            Requests
          </button>{' '}
          se Admin approval ke liye bhejein. Save profile available nahi hai.
        </div>
        {profile.statusReason ? (
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-[10px] font-bold text-slate-500">Status note</p>
            <p className="text-xs text-slate-600 mt-1">{profile.statusReason}</p>
          </div>
        ) : null}
        <div className="rounded-xl border border-slate-200 bg-white p-4 grid sm:grid-cols-2 gap-3">
          {rows.map(([label, value]) => (
            <div key={label}>
              <p className="text-[10px] font-black uppercase text-slate-500">{label}</p>
              <p className="text-xs font-bold text-slate-900 mt-0.5 break-words">
                {value || '—'}
              </p>
            </div>
          ))}
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
          <p className="text-xs font-black text-slate-800">Documents</p>
          {docs.map(([label, url]) => (
            <div
              key={label}
              className="flex items-center justify-between gap-2 text-[11px] font-semibold border-b border-slate-50 py-1.5 last:border-0"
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
      return <p className="text-xs font-bold text-slate-500">Loading panel data…</p>;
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

  return (
    <div className="min-h-screen bg-slate-100 flex">
      <aside className="w-52 shrink-0 bg-white border-r border-slate-200 flex flex-col sticky top-0 h-screen overflow-y-auto">
        <div className="p-4 border-b border-slate-200 flex items-center gap-2">
          <img src={JAPTO_LOGO_SRC} alt="Japto.in" className="h-10 w-10 rounded-xl object-contain bg-white border border-slate-200" />
          <div>
            <h1 className="font-black text-slate-900 text-sm">Japto Delivery</h1>
            <p className="text-[10px] font-bold text-slate-500 mt-0.5">{profile?.name || user.name}</p>
          </div>
        </div>
        <nav className="p-2 flex-1 space-y-0.5">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`w-full text-left px-3 py-2 rounded-lg text-[11px] font-bold transition ${
                tab === t.id ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-50'
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="bg-white border-b border-slate-200 sticky top-0 z-20 px-4 py-3 flex justify-between items-center gap-2 flex-wrap">
          <h2 className="font-black text-slate-900 text-sm capitalize">
            {TABS.find((t) => t.id === tab)?.label}
          </h2>
          <div className="flex items-center gap-2 flex-wrap">
            <Btn
              variant={profile?.isOnline ? 'ok' : 'default'}
              disabled={dutyBusy || !canWork}
              onClick={toggleDuty}
              title={!canWork ? 'Awaiting admin approval' : ''}
            >
              {profile?.isOnline ? 'On duty' : 'Off duty'}
            </Btn>
            {!canWork ? (
              <span className="text-[10px] font-bold text-amber-700 max-w-[140px]">
                Admin approval required to go on duty
              </span>
            ) : null}
            <NotificationBell
              title="Rider notifications"
              fetchInbox={async () => {
                const res = await getRiderNotifications();
                const rows = res?.data ?? res ?? [];
                const list = Array.isArray(rows) ? rows : [];
                return {
                  items: list.map((n) => ({
                    ...n,
                    id: n._id,
                    body: n.body || ''
                  })),
                  unread: list.filter((n) => !n.read).length
                };
              }}
              onMarkRead={(n) => markRiderNotificationRead(n._id || n.id)}
              onMarkAllRead={markAllRiderNotificationsRead}
              onItemClick={() => setTab('notifications')}
            />
            <Btn onClick={onNavigateCustomer}>Storefront</Btn>
            {onNavigateAdmin ? <Btn onClick={onNavigateAdmin}>Admin</Btn> : null}
            <Btn onClick={refresh}>Refresh</Btn>
            <Btn variant="primary" onClick={onLogout}>
              Logout
            </Btn>
          </div>
        </header>

        <main className="p-4 sm:p-6 flex-1">
          {tab === 'dashboard' ? <PanelBanner audience="delivery" /> : null}
          {accountPending ? (
            <div className="mb-4 px-4 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold">
              Your account is pending Admin approval. You can update your profile, but order acceptance is
              disabled until approved.
            </div>
          ) : null}
          {flash ? (
            <div className="mb-4 px-4 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">
              {flash}
            </div>
          ) : null}
          {renderMain()}
        </main>
      </div>

      {rejectTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white border border-slate-200 p-4 shadow-xl">
            <h3 className="text-sm font-black text-slate-900">Reject delivery</h3>
            <p className="text-[11px] text-slate-600 mt-1">Reason is required.</p>
            <textarea
              className={`${inputCls} mt-3 min-h-[80px]`}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="e.g. too far, vehicle issue…"
            />
            <div className="flex gap-2 mt-3 justify-end">
              <Btn onClick={() => setRejectTarget(null)}>Cancel</Btn>
              <Btn variant="danger" onClick={submitReject}>
                Reject
              </Btn>
            </div>
          </div>
        </div>
      ) : null}

      {otpOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white border border-slate-200 p-4 shadow-xl">
            <h3 className="text-sm font-black text-slate-900">Customer OTP</h3>
            <p className="text-[11px] text-slate-600 mt-1">Enter the 4 or 6 digit code from the customer.</p>
            {otpCod ? (
              <p className="text-[11px] font-bold text-slate-800 mt-2">Payable ₹{otpAmount}</p>
            ) : null}
            <input
              className={`${inputCls} mt-3 text-center text-lg tracking-widest`}
              inputMode="numeric"
              maxLength={6}
              value={otpValue}
              onChange={(e) => setOtpValue(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="····"
              autoFocus
            />
            <div className="flex gap-2 mt-3 justify-end">
              <Btn onClick={() => { setOtpOpen(false); setCashOpen(false); }}>Cancel</Btn>
              <Btn variant="primary" onClick={otpCod ? askCashReceived : submitOtp} disabled={otpBusy}>
                {otpCod ? 'Cash received' : 'Verify & deliver'}
              </Btn>
            </div>
          </div>
        </div>
      ) : null}
      <ConfirmModal
        open={cashOpen}
        title="Cash received?"
        message={`Cash received? Collect ₹${otpAmount} for this order.`}
        confirmLabel="Yes"
        cancelLabel="No"
        busy={otpBusy}
        onYes={submitOtp}
        onNo={() => setCashOpen(false)}
      />
    </div>
  );
}

function motionControl({ historyDate, onChange, onApply, onClear }) {
  return (
    <div className="flex flex-wrap gap-2 items-end">
      <label className="text-[10px] font-bold text-slate-600">
        Filter by date
        <input
          type="date"
          className={`${inputCls} mt-1 w-auto`}
          value={historyDate}
          onChange={(e) => onChange(e.target.value)}
        />
      </label>
      <Btn onClick={onApply}>Apply</Btn>
      <Btn onClick={onClear}>Clear</Btn>
    </div>
  );
}

function motionSellerFields({ reqForm, setReqForm, inputCls }) {
  return (
    <div className="space-y-2 border-t border-slate-100 pt-2">
      <p className="text-[10px] font-black text-slate-700">Seller onboarding details</p>
      <label className="block text-[10px] font-bold text-slate-600">
        Seller name
        <input
          className={`${inputCls} mt-1`}
          value={reqForm.sellerName}
          onChange={(e) => setReqForm((f) => ({ ...f, sellerName: e.target.value }))}
        />
      </label>
      <label className="block text-[10px] font-bold text-slate-600">
        Seller phone
        <div className="mt-1">
          <MobileInput
            value={reqForm.sellerPhone}
            onChange={(v) => setReqForm((f) => ({ ...f, sellerPhone: v }))}
          />
        </div>
      </label>
      <label className="block text-[10px] font-bold text-slate-600">
        Shop name
        <input
          className={`${inputCls} mt-1`}
          value={reqForm.shopName}
          onChange={(e) => setReqForm((f) => ({ ...f, shopName: e.target.value }))}
        />
      </label>
      <label className="block text-[10px] font-bold text-slate-600">
        Shop address
        <input
          className={`${inputCls} mt-1`}
          value={reqForm.shopAddress}
          onChange={(e) => setReqForm((f) => ({ ...f, shopAddress: e.target.value }))}
        />
      </label>
      <label className="block text-[10px] font-bold text-slate-600">
        Additional shop info
        <textarea
          className={`${inputCls} mt-1 min-h-[60px]`}
          value={reqForm.shopInfo}
          onChange={(e) => setReqForm((f) => ({ ...f, shopInfo: e.target.value }))}
        />
      </label>
    </div>
  );
}


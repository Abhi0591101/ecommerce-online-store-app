import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, Bike, Building2, CircleCheck, Headphones, Landmark, LayoutDashboard, LifeBuoy,
  LogOut, MapPin, Menu, Moon, RefreshCw, Shield, Store, Sun, Truck, Wallet, IndianRupee } from 'lucide-react';
import { JAPTO_LOGO_SRC } from '../brandAssets';
import '../panel-shell.css';
import usePanelLook from '../hooks/usePanelLook';
import usePanelConfirm from '../hooks/usePanelConfirm';
import useNotificationInbox from '../hooks/useNotificationInbox';
import FormField, { openPanelDatePicker } from '../components/FormField';
import NoticeAttachmentPreview from '../components/NoticeAttachmentPreview';
import PanelBanner from '../components/PanelBanner';
import PartyEarningStatement from '../components/PartyEarningStatement';
import PasswordStrengthMeter from '../components/PasswordStrengthMeter';
import MobileInput from '../components/MobileInput';
import SearchableSelect from '../components/SearchableSelect';
import UploadLimitHint from '../components/UploadLimitHint';
import { useAuth } from '../context/AuthContext';
import {
  addFranchisePartner,
  changeFranchisePassword,
  contactFranchiseHeadOffice,
  createFranchiseSupportRequest,
  getFranchiseBank,
  getFranchiseCommission,
  getFranchiseDashboard,
  getFranchiseEarnings,
  getFranchiseMe,
  getFranchiseNotices,
  getFranchisePartners,
  getFranchisePayments,
  getFranchisePins,
  getFranchiseSupportRequests,
  markAllFranchiseNoticesRead,
  markFranchiseNoticeRead,
  requestFranchiseBankChange,
  requestFranchisePin,
  sendFranchiseOtp,
  uploadPublicFile
} from '../services/api';
import { prepareUploadFile } from '../utils/imageCompress';
import {
  bindDigitsInput,
  sanitizeBankAccount,
  sanitizeIfsc,
  sanitizeIndianMobile,
  sanitizeIndianPincode
} from '../utils/inputSanitize';

const onPincodeInput = bindDigitsInput(6, sanitizeIndianPincode);

const TAB_KEY = 'japto_franchise_tab';
const TABS = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'partners', label: 'Delivery partners', icon: Bike },
  { id: 'pins', label: 'PIN codes', icon: MapPin },
  { id: 'commission', label: 'Commission', icon: IndianRupee },
  { id: 'payments', label: 'Payments', icon: Wallet },
  { id: 'profile', label: 'Profile', icon: Building2 },
  { id: 'bank', label: 'Bank', icon: Landmark },
  { id: 'support', label: 'Support', icon: LifeBuoy },
  { id: 'notices', label: 'Notices', icon: Bell },
  { id: 'contact', label: 'Head Office', icon: Headphones },
  { id: 'security', label: 'Security', icon: Shield }
];

const FRANCHISE_SUPPORT_TYPES = [
  { value: 'profile', label: 'Profile change' },
  { value: 'contact', label: 'Contact / email change' },
  { value: 'address', label: 'Address / PIN change' },
  { value: 'promoters', label: 'Promoter 1 / Promoter 2 change' },
  { value: 'bank', label: 'Bank details' },
  { value: 'document', label: 'Document update' },
  { value: 'other', label: 'Other' }
];

const FRANCHISE_DOC_TYPES = [
  { value: 'agreementUrl', label: 'Franchise agreement' },
  { value: 'idProofUrl', label: 'Owner ID proof' },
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

function Btn({ children, variant, className = '', type = 'button', ...props }) {
  return (
    <button type={type} {...props} className={`admin-btn ${variant === 'primary' ? 'admin-btn-primary' : ''} ${className}`}>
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

function Details({ rows }) {
  return (
    <dl className="admin-detail-grid">
      {rows.map(([label, value]) => (
        <div className="admin-detail-item" key={label}>
          <dt className="admin-detail-label">{label}</dt>
          <dd className="admin-detail-value whitespace-pre-wrap">{value || '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function FranchisePanel({ onNavigateCustomer, onLogout }) {
  const { user } = useAuth();
  const [tab, setTab] = useState(() => {
    try {
      const saved = sessionStorage.getItem(TAB_KEY);
      return TABS.some((t) => t.id === saved) ? saved : 'dashboard';
    } catch {
      return 'dashboard';
    }
  });
  const { panelTheme, panelLookStyle, togglePanelTheme } = usePanelLook();
  const { askConfirm, confirmation } = usePanelConfirm();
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
  const [requestView, setRequestView] = useState('form');
  const [overview, setOverview] = useState(null);
  const [franchise, setFranchise] = useState(null);
  const [headOffice, setHeadOffice] = useState(null);
  const [partners, setPartners] = useState([]);
  const [pins, setPins] = useState({ approvedPins: [], requests: [] });
  const [commission, setCommission] = useState(null);
  const [payments, setPayments] = useState([]);
  const [bank, setBank] = useState(null);
  const { items: notifications, unread, load: loadNotifications } = useNotificationInbox(async () => ({
    items: pickList(await getFranchiseNotices())
  }));
  const [supportList, setSupportList] = useState([]);
  const [supportType, setSupportType] = useState('profile');
  const [supportMsg, setSupportMsg] = useState('');
  const [docReqType, setDocReqType] = useState('');
  const [docReqUrl, setDocReqUrl] = useState('');
  const [docUploading, setDocUploading] = useState(false);
  const [addressReq, setAddressReq] = useState({
    address: '',
    pincode: '',
    city: '',
    state: '',
    houseNo: '',
    streetArea: ''
  });
  const [promotersReq, setPromotersReq] = useState({
    promoter1Name: '',
    promoter1Phone: '',
    promoter2Name: '',
    promoter2Phone: ''
  });
  const [bankReq, setBankReq] = useState({
    accountHolder: '',
    accountNumber: '',
    ifsc: ''
  });
  const [profileReq, setProfileReq] = useState({ ownerName: '', email: '' });

  useEffect(() => {
    try {
      sessionStorage.setItem(TAB_KEY, tab);
    } catch {
      /* ignore */
    }
  }, [tab]);

  const notify = useCallback((text, tone = 'success') => {
    setFlash({ text, tone });
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), 3000);
  }, []);

  const updateNotices = async (message, action) => {
    if (!await askConfirm('Mark as read?', message)) return;
    try {
      await action();
      await loadNotifications();
    } catch (err) {
      notify(err.message || 'Could not update notices', 'error');
    }
  };
  const markRead = (id) => updateNotices('Mark this notice as read?', () => markFranchiseNoticeRead(id));
  const markAllRead = () => updateNotices('Mark all franchise notices as read?', markAllFranchiseNoticesRead);

  const refresh = useCallback(async () => {
    try {
      if (tab === 'dashboard') {
        const r = await getFranchiseDashboard();
        const d = pickData(r);
        setOverview(d?.overview);
        setFranchise(d?.franchise);
      } else if (tab === 'partners') {
        const r = await getFranchisePartners();
        setPartners(pickList(r));
      } else if (tab === 'pins') {
        const r = await getFranchisePins();
        setPins(pickData(r) || { approvedPins: [], requests: [] });
      } else if (tab === 'commission') {
        const r = await getFranchiseCommission();
        setCommission(pickData(r));
      } else if (tab === 'payments') {
        const r = await getFranchisePayments();
        setPayments(pickList(r));
      } else if (tab === 'profile' || tab === 'contact' || tab === 'security') {
        const r = await getFranchiseMe();
        const d = pickData(r);
        setFranchise(d?.franchise);
        setHeadOffice(d?.headOffice);
      } else if (tab === 'bank') {
        const r = await getFranchiseBank();
        setBank(pickData(r));
      } else if (tab === 'support') {
        const [meRes, supportRes, bankRes] = await Promise.all([
          getFranchiseMe(),
          getFranchiseSupportRequests(),
          getFranchiseBank().catch(() => ({ data: null }))
        ]);
        const d = pickData(meRes);
        setFranchise(d?.franchise);
        setSupportList(pickList(supportRes));
        setBank(pickData(bankRes));
      } else if (tab === 'notices') {
        await loadNotifications();
      }
    } catch (e) {
      notify(e.message || 'Load failed', 'error');
    }
  }, [tab, loadNotifications, notify]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) refresh();
    });
    return () => { active = false; };
  }, [refresh]);

  const renderMain = () => {
    if (tab === 'dashboard') {
      return (
        <div className="admin-dash-grid">
          <StatCard icon={Bike} tone="sky" label="Total delivery partners" value={overview?.totalPartners ?? 0} />
          <StatCard icon={CircleCheck} tone="emerald" label="Active partners" value={overview?.activePartners ?? 0} />
          <StatCard icon={Truck} tone="violet" label="Successful deliveries" value={overview?.totalSuccessfulDeliveries ?? 0} />
          <StatCard icon={Truck} tone="amber" label="This week deliveries" value={overview?.weekDeliveries ?? 0} />
          <StatCard icon={IndianRupee} tone="emerald" label="This week commission" value={money(overview?.weekCommission)} />
          <StatCard label="Total paid commission" value={money(overview?.totalPaidCommission)} />
        </div>
      );
    }

    if (tab === 'partners') {
      return (
        <div className="space-y-4">
          <p className="text-slate-500">
            New partners need Admin approval before they can work. Active/Inactive is Admin-only.
          </p>
          <form
            className="grid items-center sm:grid-cols-2 xl:grid-cols-4"
            onSubmit={async (e) => {
              e.preventDefault();
              const fd = new FormData(e.target);
              try {
                if (!await askConfirm('Add delivery partner?', `Submit ${fd.get('name')} for Admin approval?`)) return;
                await addFranchisePartner({
                  name: fd.get('name'),
                  phone: fd.get('phone'),
                  city: fd.get('city') || franchise?.city,
                  pincode: fd.get('pincode')
                });
                notify('Partner submitted for Admin approval');
                e.target.reset();
                refresh();
              } catch (err) {
                notify(err.message, 'error');
              }
            }}
          >
            <FormField label="Name *">
              <input name="name" placeholder=" " className="w-full" required />
            </FormField>
            <FormField label="Mobile *">
              <MobileInput name="phone" required placeholder=" " />
            </FormField>
            <FormField label="Work PIN">
              <input
                name="pincode"
                type="text"
                inputMode="numeric"
                pattern="[1-9][0-9]{5}"
                title="6-digit PIN"
                maxLength={6}
                placeholder=" "
                className="w-full"
                onInput={onPincodeInput}
              />
            </FormField>
            <Btn type="submit" variant="primary">
              Add partner
            </Btn>
          </form>
          <PanelTable
            cols={[
              { key: 'name', label: 'Name' },
              { key: 'phone', label: 'Mobile' },
              {
                key: 'pins',
                label: 'Work area PINs',
                render: (r) => (r.workPins || []).join(', ') || '—'
              },
              { key: 'status', label: 'Status' },
              {
                key: 'active',
                label: 'Active',
                render: (r) => (r.isActive === false ? 'No (Admin)' : 'Yes')
              }
            ]}
            rows={partners}
          />
        </div>
      );
    }

    if (tab === 'pins') {
      return (
        <div className="space-y-4">
          <p className="text-slate-500">
            Approved PINs: {(pins.approvedPins || []).join(', ') || '—'}
          </p>
          <form
            className="grid items-center max-w-3xl md:grid-cols-3"
            onSubmit={async (e) => {
              e.preventDefault();
              const fd = new FormData(e.target);
              try {
                if (!await askConfirm('Request PIN?', `Send PIN ${fd.get('pincode')} for Admin approval?`)) return;
                await requestFranchisePin({
                  pincode: fd.get('pincode'),
                  area: fd.get('area')
                });
                notify('PIN request sent to Admin');
                e.target.reset();
                refresh();
              } catch (err) {
                notify(err.message, 'error');
              }
            }}
          >
            <FormField label="New PIN *">
              <input
                name="pincode"
                type="text"
                inputMode="numeric"
                pattern="[1-9][0-9]{5}"
                title="6-digit PIN"
                maxLength={6}
                placeholder=" "
                className="w-full"
                required
                onInput={onPincodeInput}
              />
            </FormField>
            <FormField label="Area name">
              <input name="area" placeholder=" " className="w-full" />
            </FormField>
            <Btn type="submit" variant="primary">
              Request PIN
            </Btn>
          </form>
          <PanelTable
            cols={[
              { key: 'pincode', label: 'PIN' },
              { key: 'area', label: 'Area' },
              { key: 'pinCodeStatus', label: 'Status' },
              {
                key: 'active',
                label: 'Active',
                render: (r) => (r.isActive ? 'Yes' : 'No')
              }
            ]}
            rows={pins.requests || []}
          />
        </div>
      );
    }

    if (tab === 'commission') {
      return (
        <div className="space-y-4">
          <PartyEarningStatement load={getFranchiseEarnings} onNotify={(text) => notify(text, 'error')} />
          <div className="admin-dash-grid">
            <StatCard label="Total" value={money(commission?.total)} />
            <StatCard label="This week" value={money(commission?.week)} />
            <StatCard label="Paid" value={money(commission?.paid)} />
            <StatCard label="Pending" value={money(commission?.pending)} />
          </div>
          <PanelTable
            cols={[
              {
                key: 'at',
                label: 'Date',
                render: (r) => (r.at ? new Date(r.at).toLocaleString() : '—')
              },
              { key: 'amount', label: 'Amount', render: (r) => money(r.amount) },
              { key: 'note', label: 'Detail' },
              { key: 'status', label: 'Status' }
            ]}
            rows={commission?.rows || []}
          />
        </div>
      );
    }

    if (tab === 'payments') {
      return (
        <div className="space-y-4">
          <PartyEarningStatement load={getFranchiseEarnings} onNotify={(text) => notify(text, 'error')} />
          <h3>Earlier fee payments</h3>
          <PanelTable
            cols={[
              {
                key: 'paidAt',
                label: 'Date',
                render: (r) => (r.paidAt ? new Date(r.paidAt).toLocaleString() : '—')
              },
              { key: 'amount', label: 'Amount', render: (r) => money(r.amount) },
              { key: 'note', label: 'Detail' },
              { key: 'status', label: 'Status' }
            ]}
            rows={payments}
          />
        </div>
      );
    }

    if (tab === 'profile' && franchise) {
      return (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p>Profile changes require Admin approval.</p>
            <Btn onClick={() => navigate('support')}>Request changes</Btn>
          </div>
          <Details rows={[
            ['Franchise name', franchise.name], ['Owner name', franchise.ownerName],
            ['Mobile', franchise.phone], ['Email', franchise.email], ['Full address', franchise.address],
            ['City / PIN / State', [franchise.city, franchise.pincode, franchise.state].filter(Boolean).join(' · ')]
          ]} />
        </div>
      );
    }

    if (tab === 'bank') {
      return (
        <div className="space-y-5">
          <Details rows={[
            ['Account holder', bank?.accountHolder], ['Account number', bank?.accountNumber],
            ['IFSC', bank?.ifsc], ['Pending change', bank?.pendingBankChange?.status || 'None']
          ]} />
          {bank?.pendingBankChange?.status === 'pending' && (
            <p className="panel-note is-warn">Current bank details remain valid until Admin approves the change.</p>
          )}
          <form
            className="grid min-w-0 max-w-xl"
            onSubmit={async (e) => {
              e.preventDefault();
              const fd = new FormData(e.target);
              try {
                if (!await askConfirm('Request bank change?', 'Submit these bank details for Admin approval?')) return;
                await requestFranchiseBankChange({
                  accountHolder: fd.get('accountHolder'),
                  accountNumber: fd.get('accountNumber'),
                  ifsc: fd.get('ifsc')
                });
                notify('Bank change request sent');
                refresh();
              } catch (err) {
                notify(err.message, 'error');
              }
            }}
          >
            <FormField label="Account holder *">
              <input name="accountHolder" placeholder=" " className="w-full" required />
            </FormField>
            <FormField label="Account number *">
              <input name="accountNumber" placeholder=" " className="w-full" required />
            </FormField>
            <FormField label="IFSC *">
              <input name="ifsc" placeholder=" " className="w-full" required />
            </FormField>
            <Btn type="submit" variant="primary">
              Request bank change
            </Btn>
          </form>
        </div>
      );
    }

    if (tab === 'support') {
      const onDocUpload = async (file) => {
        if (!file) return;
        setDocUploading(true);
        try {
          const ready = await prepareUploadFile(file);
          const res = await uploadPublicFile(ready, { folder: 'franchise-kyc' });
          setDocReqUrl(res.url);
          notify('Document uploaded');
        } catch (err) {
          notify(err.message || 'Document upload failed — max 500 KB', 'error');
        } finally {
          setDocUploading(false);
        }
      };

      const submitSupport = async (e) => {
        e.preventDefault();
        if (!supportMsg.trim()) {
          notify('Message is required', 'warning');
          return;
        }
        if (supportType === 'document') {
          if (!docReqType) {
            notify('Select which document you want to update', 'warning');
            return;
          }
          if (!docReqUrl) {
            notify('Upload the new document first', 'warning');
            return;
          }
        }
        try {
          const payload = {
            type: supportType,
            message: supportMsg.trim(),
            attachments: supportType === 'document' && docReqUrl ? [docReqUrl] : []
          };
          if (supportType === 'profile' || supportType === 'contact') {
            payload.requestedChanges = {
              ownerName: profileReq.ownerName.trim(),
              email: profileReq.email.trim().toLowerCase()
            };
          }
          if (supportType === 'address') {
            payload.requestedChanges = { ...addressReq };
          }
          if (supportType === 'promoters') {
            payload.requestedChanges = {
              ...promotersReq,
              promoter1Phone: sanitizeIndianMobile(promotersReq.promoter1Phone),
              promoter2Phone: sanitizeIndianMobile(promotersReq.promoter2Phone)
            };
          }
          if (supportType === 'bank') {
            payload.requestedChanges = {
              accountHolder: bankReq.accountHolder.trim(),
              accountNumber: sanitizeBankAccount(bankReq.accountNumber),
              ifsc: sanitizeIfsc(bankReq.ifsc)
            };
          }
          if (supportType === 'document') {
            payload.requestedChanges = {
              documentField: docReqType,
              documentLabel:
                FRANCHISE_DOC_TYPES.find((d) => d.value === docReqType)?.label || docReqType,
              documentUrl: docReqUrl,
              [docReqType]: docReqUrl
            };
          }
          if (!await askConfirm('Submit request?', 'Send this support request to Admin for review?')) return;
          await createFranchiseSupportRequest(payload);
          notify(
            ['address', 'promoters', 'bank', 'document', 'profile', 'contact'].includes(supportType)
              ? 'Support request sent — Admin must approve before it applies'
              : 'Support request submitted — Admin will review'
          );
          setSupportType('profile');
          setSupportMsg('');
          setDocReqType('');
          setDocReqUrl('');
          setAddressReq({
            address: '',
            pincode: '',
            city: '',
            state: '',
            houseNo: '',
            streetArea: ''
          });
          setPromotersReq({
            promoter1Name: '',
            promoter1Phone: '',
            promoter2Name: '',
            promoter2Phone: ''
          });
          setBankReq({ accountHolder: '', accountNumber: '', ifsc: '' });
          setProfileReq({ ownerName: '', email: '' });
          refresh();
        } catch (err) {
          notify(err.message || 'Support request failed', 'error');
        }
      };

      return (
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
            <form onSubmit={submitSupport} className="grid min-w-0 max-w-2xl">
              <p className="text-slate-500">
                Profile / bank / document updates Admin approval ke baad apply hote hain.
              </p>
              <FormField label="Request type *">
                <SearchableSelect
                  options={FRANCHISE_SUPPORT_TYPES}
                  value={supportType}
                  onChange={(v) => {
                    setSupportType(v);
                    setDocReqType('');
                    setDocReqUrl('');
                    if (v === 'address' && franchise) {
                      setAddressReq({
                        address: franchise.address || '',
                        pincode: franchise.pincode || '',
                        city: franchise.city || '',
                        state: franchise.state || '',
                        houseNo: franchise.houseNo || '',
                        streetArea: franchise.streetArea || ''
                      });
                    }
                    if (v === 'promoters' && franchise) {
                      setPromotersReq({
                        promoter1Name: franchise.promoters?.[0]?.name || '',
                        promoter1Phone: franchise.promoters?.[0]?.phone || '',
                        promoter2Name: franchise.promoters?.[1]?.name || '',
                        promoter2Phone: franchise.promoters?.[1]?.phone || ''
                      });
                    }
                    if (v === 'bank') {
                      setBankReq({
                        accountHolder: bank?.accountHolder || franchise?.bankAccountHolder || '',
                        accountNumber: bank?.accountNumber || franchise?.bankAccountNumber || '',
                        ifsc: bank?.ifsc || franchise?.bankIfsc || ''
                      });
                    }
                    if (v === 'profile' || v === 'contact') {
                      setProfileReq({
                        ownerName: franchise?.ownerName || '',
                        email: franchise?.email || ''
                      });
                    }
                  }}
                  placeholder="Select request type"
                  required
                />
              </FormField>

              {supportType === 'profile' || supportType === 'contact' ? (
                <div className="grid min-w-0">
                  <p className="admin-detail-label">New details (pending Admin approval)</p>
                  <div className="grid sm:grid-cols-2 gap-2">
                    <FormField label="Owner name">
                      <input
                        className="w-full" placeholder=" "
                        value={profileReq.ownerName}
                        onChange={(e) => setProfileReq((p) => ({ ...p, ownerName: e.target.value }))}
                      />
                    </FormField>
                    <FormField label="Email">
                      <input
                        type="email"
                        className="w-full" placeholder=" "
                        value={profileReq.email}
                        onChange={(e) =>
                          setProfileReq((p) => ({ ...p, email: e.target.value.trim() }))
                        }
                      />
                    </FormField>
                  </div>
                </div>
              ) : null}

              {supportType === 'address' ? (
                <div className="grid min-w-0">
                  <p className="admin-detail-label">New address (pending Admin approval)</p>
                  <FormField label="Full address *">
                    <textarea
                      required
                      rows={2}
                      className="w-full" placeholder=" "
                      value={addressReq.address}
                      onChange={(e) => setAddressReq((p) => ({ ...p, address: e.target.value }))}
                    />
                  </FormField>
                  <div className="grid sm:grid-cols-2 gap-2">
                    <FormField label="Pincode *">
                      <input
                        required
                        maxLength={6}
                        className="w-full" placeholder=" "
                        value={addressReq.pincode}
                        onChange={(e) =>
                          setAddressReq((p) => ({
                            ...p,
                            pincode: sanitizeIndianPincode(e.target.value)
                          }))
                        }
                      />
                    </FormField>
                    <FormField label="City *">
                      <input
                        required
                        className="w-full" placeholder=" "
                        value={addressReq.city}
                        onChange={(e) => setAddressReq((p) => ({ ...p, city: e.target.value }))}
                      />
                    </FormField>
                    <FormField label="State">
                      <input
                        className="w-full" placeholder=" "
                        value={addressReq.state}
                        onChange={(e) => setAddressReq((p) => ({ ...p, state: e.target.value }))}
                      />
                    </FormField>
                    <FormField label="House / street">
                      <input
                        className="w-full" placeholder=" "
                        value={addressReq.streetArea}
                        onChange={(e) =>
                          setAddressReq((p) => ({ ...p, streetArea: e.target.value }))
                        }
                      />
                    </FormField>
                  </div>
                </div>
              ) : null}

              {supportType === 'promoters' ? (
                <div className="grid min-w-0">
                  <p className="admin-detail-label">New promoters (pending Admin approval)</p>
                  <div className="grid sm:grid-cols-2 gap-2">
                    <FormField label="Promoter 1 name">
                      <input
                        className="w-full" placeholder=" "
                        value={promotersReq.promoter1Name}
                        onChange={(e) =>
                          setPromotersReq((p) => ({ ...p, promoter1Name: e.target.value }))
                        }
                      />
                    </FormField>
                    <FormField label="Promoter 1 mobile">
                      <MobileInput
                          value={promotersReq.promoter1Phone}
                          onChange={(v) => setPromotersReq((p) => ({ ...p, promoter1Phone: v }))}
                        />
                    </FormField>
                    <FormField label="Promoter 2 name">
                      <input
                        className="w-full" placeholder=" "
                        value={promotersReq.promoter2Name}
                        onChange={(e) =>
                          setPromotersReq((p) => ({ ...p, promoter2Name: e.target.value }))
                        }
                      />
                    </FormField>
                    <FormField label="Promoter 2 mobile">
                      <MobileInput
                          value={promotersReq.promoter2Phone}
                          onChange={(v) => setPromotersReq((p) => ({ ...p, promoter2Phone: v }))}
                        />
                    </FormField>
                  </div>
                </div>
              ) : null}

              {supportType === 'bank' ? (
                <div className="grid min-w-0">
                  <p className="admin-detail-label">New bank details (pending Admin approval)</p>
                  <FormField label="Account holder *">
                    <input
                      required
                      className="w-full" placeholder=" "
                      value={bankReq.accountHolder}
                      onChange={(e) => setBankReq((p) => ({ ...p, accountHolder: e.target.value }))}
                    />
                  </FormField>
                  <div className="grid sm:grid-cols-2 gap-2">
                    <FormField label="Account number *">
                      <input
                        required
                        className="w-full" placeholder=" "
                        value={bankReq.accountNumber}
                        onChange={(e) =>
                          setBankReq((p) => ({
                            ...p,
                            accountNumber: sanitizeBankAccount(e.target.value)
                          }))
                        }
                      />
                    </FormField>
                    <FormField label="IFSC *">
                      <input
                        required
                        maxLength={11}
                        className="w-full" placeholder=" "
                        value={bankReq.ifsc}
                        onChange={(e) =>
                          setBankReq((p) => ({ ...p, ifsc: sanitizeIfsc(e.target.value) }))
                        }
                        style={{ textTransform: 'uppercase' }}
                      />
                    </FormField>
                  </div>
                </div>
              ) : null}

              {supportType === 'document' ? (
                <div className="grid min-w-0">
                  <p className="admin-detail-label">Document update (pending Admin approval)</p>
                  <FormField label="Document type *">
                    <SearchableSelect
                      options={FRANCHISE_DOC_TYPES}
                      value={docReqType}
                      onChange={(v) => {
                        setDocReqType(v);
                        setDocReqUrl('');
                      }}
                      placeholder="Select document"
                      required
                    />
                  </FormField>
                  {docReqType ? (
                    <div>
                      <label htmlFor="franchise-file" className="block mb-2">
                        Upload new{' '}
                        {FRANCHISE_DOC_TYPES.find((d) => d.value === docReqType)?.label || 'document'} *
                      </label>
                      <input
                        id="franchise-file"
                        type="file"
                        accept="image/*,.pdf"
                        disabled={docUploading}
                        required={!docReqUrl}
                        onChange={(e) => onDocUpload(e.target.files?.[0])}
                        className="w-full min-w-0"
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

              <FormField label="Message *" hint={supportType === 'document' ? 'Why do you need to update this document?' : 'Describe the change you need.'}>
                <textarea
                  required
                  rows={4}
                  className="w-full" placeholder=" "
                  value={supportMsg}
                  onChange={(e) => setSupportMsg(e.target.value)}
                />
              </FormField>
              <Btn type="submit" variant="primary" className="w-full">
                Submit to Admin
              </Btn>
            </form>

          ) : (
            <div className="space-y-3">
              {supportList.map(({ _id, type, status, message, createdAt, requestedChanges: c, adminNote }) => {
                const fields = [
                  ['Owner name', c?.ownerName], ['Email', c?.email], ['Address', c?.address],
                  ['House number', c?.houseNo], ['Street / area', c?.streetArea], ['City', c?.city],
                  ['PIN', c?.pincode], ['State', c?.state], ['Promoter 1', c?.promoter1Name],
                  ['Promoter 1 mobile', c?.promoter1Phone], ['Promoter 2', c?.promoter2Name],
                  ['Promoter 2 mobile', c?.promoter2Phone], ['Account holder', c?.accountHolder],
                  ['Account number', c?.accountNumber], ['IFSC', c?.ifsc],
                  ['Document', c?.documentLabel || FRANCHISE_DOC_TYPES.find((d) => d.value === c?.documentField)?.label],
                  ['Attachment', c?.documentUrl && 'File attached'],
                  ['Message', message], ['Admin note', adminNote]
                ].filter(([, value]) => value);
                return (
                  <article key={_id} className="panel-list-row space-y-4 py-4">
                    <header className="flex flex-wrap items-center gap-3">
                      <h3>{FRANCHISE_SUPPORT_TYPES.find((t) => t.value === type)?.label || 'Support request'}</h3>
                      <span className={`admin-status-pill is-${status} capitalize`}>{status}</span>
                      <span className="text-slate-500 sm:ml-auto">Submitted {fmtDate(createdAt)}</span>
                    </header>
                    <Details rows={fields} />
                  </article>
                );
              })}
              {!supportList.length && <p className="panel-note">No requests yet</p>}
            </div>
          )}
        </div>
      );
    }

    if (tab === 'notices') {
      return (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3>{unread} unread</h3>
            <Btn disabled={!unread} onClick={markAllRead}>Mark all read</Btn>
          </div>
          {notifications.map((n) => (
            <article key={n._id || n.id} className="panel-notification-item border border-slate-200 p-4 break-words">
              <h3>{n.title}</h3>
              <NoticeAttachmentPreview notification={n} />
              <p className="text-slate-500 mt-1">{fmtDate(n.createdAt)}</p>
              {!n.read && <Btn className="mt-2" onClick={() => markRead(n._id || n.id)}>Mark read</Btn>}
            </article>
          ))}
          {!notifications.length && <p className="panel-note">No notices</p>}
        </div>
      );
    }

    if (tab === 'contact') {
      return (
        <div className="space-y-5">
          <Details rows={[
            ['Head Office phone', headOffice?.phone], ['Email', headOffice?.email], ['Address', headOffice?.address]
          ]} />
          <form
            className="grid min-w-0 max-w-xl"
            onSubmit={async (e) => {
              e.preventDefault();
              const fd = new FormData(e.target);
              try {
                await contactFranchiseHeadOffice({
                  subject: fd.get('subject'),
                  message: fd.get('message')
                });
                notify('Message queued to Head Office');
                e.target.reset();
              } catch (err) {
                notify(err.message, 'error');
              }
            }}
          >
            <FormField label="Subject">
              <input name="subject" placeholder=" " className="w-full" />
            </FormField>
            <FormField label="Message *">
              <textarea name="message" placeholder=" " className="w-full" rows={3} required />
            </FormField>
            <Btn type="submit" variant="primary">
              Email Head Office
            </Btn>
          </form>
        </div>
      );
    }

    if (tab === 'security') {
      return (
        <SecurityPasswordForm
          phone={user?.phone || franchise?.phone}
          notify={notify}
          changeFranchisePassword={changeFranchisePassword}
          sendFranchiseOtp={sendFranchiseOtp}
        />
      );
    }

    return null;
  };

  const navigate = (id) => {
    closeMenu();
    if (id === 'support') setRequestView('form');
    setTab(id);
  };

  return (
    <div
      className={`admin-shell panel-shell franchise-panel flex ${panelTheme === 'dark' ? 'admin-dark' : ''}`}
      style={panelLookStyle}
      onClickCapture={openPanelDatePicker}
    >
      <button type="button" aria-label="Close menu" className={`admin-backdrop ${mobileNavOpen ? 'is-open' : ''}`} onClick={closeMenu} />
      <aside className={`admin-sidebar ${sidebarCollapsed ? 'is-collapsed' : ''} ${mobileNavOpen ? 'is-open' : ''}`}>
        <div className="admin-sidebar-brand">
          <img src={JAPTO_LOGO_SRC} alt="Japto.in" />
          <div className="admin-sidebar-copy min-w-0">
            <h1>Japto Franchise</h1>
            <p className="truncate">{user?.name || franchise?.name}</p>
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
                <p>Franchise notices</p>
                <button type="button" disabled={!unread} onClick={markAllRead}>Mark all read</button>
              </div>
              <div className="admin-bell-list">
                {!notifications.length && <p className="admin-bell-empty">No notifications</p>}
                {notifications.map((n) => (
                  <div key={n._id || n.id}>
                    <strong>{n.title}{!n.read && ' · New'}</strong>
                    <NoticeAttachmentPreview notification={n} compact />
                    <span>{fmtDate(n.createdAt)}</span>
                    <Btn className="mt-2 px-3 py-2" onClick={() => navigate('notices')}>Open</Btn>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
        <nav className="admin-nav" aria-label="Franchise">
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
              <p>Franchise</p>
              <h2>{TABS.find((t) => t.id === tab)?.label || 'Dashboard'}</h2>
            </div>
          </div>
          <div className="admin-top-actions">
            <button type="button" className="admin-theme-btn" onClick={togglePanelTheme}
              aria-label={panelTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}>
              {panelTheme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
            </button>
            <button type="button" className="admin-icon-btn" aria-label="Refresh" title="Refresh" onClick={refresh}>
              <RefreshCw size={16} />
            </button>
            <Btn className="admin-hide-sm" onClick={onNavigateCustomer}>Storefront</Btn>
            <Btn className="admin-hide-sm" variant="primary" onClick={onLogout}>Logout</Btn>
          </div>
        </header>
        <main className="admin-content" onInvalid={() => notify('Please check the required fields', 'warning')}>
          {tab === 'dashboard' && <PanelBanner audience="franchise" />}
          {renderMain()}
        </main>
      </div>
      {flash && <div role="status" className={`admin-toast is-${flash.tone}`}>{flash.text}</div>}
      {confirmation}
    </div>
  );
}

function SecurityPasswordForm({
  phone,
  notify,
  changeFranchisePassword: changePw,
  sendFranchiseOtp: sendOtp
}) {
  const [newPassword, setNewPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  return (
    <form
      className="grid max-w-lg min-w-0"
      onSubmit={async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        if (String(newPassword).length < 6) {
          notify('Password must be at least 6 characters', 'warning');
          return;
        }
        try {
          await changePw({
            phone,
            otp: fd.get('otp'),
            newPassword
          });
          notify('Password updated');
          e.target.reset();
          setNewPassword('');
        } catch (err) {
          notify(err.message, 'error');
        }
      }}
    >
      <p className="text-slate-500">
        OTP आपके registered mobile पर भेजा जाएगा
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <FormField label="OTP *" className="flex-1">
          <input name="otp" placeholder=" " className="w-full" required />
        </FormField>
        <Btn
          type="button"
          onClick={async () => {
            try {
              const r = await sendOtp({
                phone,
                purpose: 'reset'
              });
              notify(r.message || 'OTP sent');
            } catch (err) {
              notify(err.message, 'error');
            }
          }}
        >
          Send OTP
        </Btn>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <FormField label="New password *" className="flex-1">
          <input
            type={showPassword ? 'text' : 'password'}
            placeholder=" "
            className="w-full"
            required
            minLength={6}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            autoComplete="new-password"
          />
        </FormField>
        <button
          type="button"
          onClick={() => setShowPassword((v) => !v)}
          className="admin-btn"
        >
          {showPassword ? 'Hide' : 'Show'}
        </button>
      </div>
      <PasswordStrengthMeter password={newPassword} />
      <Btn type="submit" variant="primary">
        Change password
      </Btn>
    </form>
  );
}

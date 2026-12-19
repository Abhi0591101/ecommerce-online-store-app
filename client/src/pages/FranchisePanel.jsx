import { useCallback, useEffect, useState } from 'react';
import NotificationBell from '../components/NotificationBell';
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
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'partners', label: 'Delivery partners' },
  { id: 'pins', label: 'PIN codes' },
  { id: 'commission', label: 'Commission' },
  { id: 'payments', label: 'Payments' },
  { id: 'profile', label: 'Profile' },
  { id: 'bank', label: 'Bank' },
  { id: 'support', label: 'Support' },
  { id: 'notices', label: 'Notices' },
  { id: 'contact', label: 'Head Office' },
  { id: 'security', label: 'Security' }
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
const inputCls =
  'w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-800 bg-white';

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

function PanelTable({ cols, rows }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="w-full text-left text-xs">
        <thead className="bg-slate-50 border-b border-slate-200">
          <tr>
            {cols.map((c) => (
              <th key={c.key} className="px-3 py-2 font-black text-slate-700 whitespace-nowrap">
                {c.label}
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
              <tr key={row._id || i} className="border-b border-slate-100">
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

function StatCard({ label, value }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3">
      <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wide">{label}</p>
      <p className="text-lg font-black text-slate-900 mt-1">{value}</p>
    </div>
  );
}

export default function FranchisePanel({ onNavigateCustomer, onLogout }) {
  const { user } = useAuth();
  const [tab, setTab] = useState(() => {
    try {
      return sessionStorage.getItem(TAB_KEY) || 'dashboard';
    } catch {
      return 'dashboard';
    }
  });
  const [flash, setFlash] = useState('');
  const [overview, setOverview] = useState(null);
  const [franchise, setFranchise] = useState(null);
  const [headOffice, setHeadOffice] = useState(null);
  const [partners, setPartners] = useState([]);
  const [pins, setPins] = useState({ approvedPins: [], requests: [] });
  const [commission, setCommission] = useState(null);
  const [payments, setPayments] = useState([]);
  const [bank, setBank] = useState(null);
  const [notices, setNotices] = useState([]);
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

  const notify = (msg) => {
    setFlash(msg);
    setTimeout(() => setFlash(''), 3000);
  };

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
        const r = await getFranchiseNotices();
        setNotices(pickList(r));
      }
    } catch (e) {
      notify(e.message || 'Load failed');
    }
  }, [tab]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const renderMain = () => {
    if (tab === 'dashboard') {
      return (
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
          <StatCard label="Total delivery partners" value={overview?.totalPartners ?? 0} />
          <StatCard label="Active partners" value={overview?.activePartners ?? 0} />
          <StatCard label="Successful deliveries" value={overview?.totalSuccessfulDeliveries ?? 0} />
          <StatCard label="This week deliveries" value={overview?.weekDeliveries ?? 0} />
          <StatCard label="This week commission" value={money(overview?.weekCommission)} />
          <StatCard label="Total paid commission" value={money(overview?.totalPaidCommission)} />
        </div>
      );
    }

    if (tab === 'partners') {
      return (
        <div className="space-y-4">
          <p className="text-xs font-semibold text-slate-500">
            New partners need Admin approval before they can work. Active/Inactive is Admin-only.
          </p>
          <form
            className="grid sm:grid-cols-4 gap-2 p-3 rounded-xl border bg-white"
            onSubmit={async (e) => {
              e.preventDefault();
              const fd = new FormData(e.target);
              try {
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
                notify(err.message);
              }
            }}
          >
            <input name="name" placeholder="Name" className={inputCls} required />
            <MobileInput name="phone" required placeholder="10-digit mobile" />
            <input
              name="pincode"
              type="text"
              inputMode="numeric"
              pattern="[1-9][0-9]{5}"
              title="6-digit PIN"
              maxLength={6}
              placeholder="Work PIN"
              className={inputCls}
              onInput={onPincodeInput}
            />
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
          <p className="text-xs font-semibold text-slate-500">
            Approved PINs: {(pins.approvedPins || []).join(', ') || '—'}
          </p>
          <form
            className="flex flex-wrap gap-2 p-3 rounded-xl border bg-white"
            onSubmit={async (e) => {
              e.preventDefault();
              const fd = new FormData(e.target);
              try {
                await requestFranchisePin({
                  pincode: fd.get('pincode'),
                  area: fd.get('area')
                });
                notify('PIN request sent to Admin');
                e.target.reset();
                refresh();
              } catch (err) {
                notify(err.message);
              }
            }}
          >
            <input
              name="pincode"
              type="text"
              inputMode="numeric"
              pattern="[1-9][0-9]{5}"
              title="6-digit PIN"
              maxLength={6}
              placeholder="New PIN"
              className={inputCls + ' max-w-[140px]'}
              required
              onInput={onPincodeInput}
            />
            <input name="area" placeholder="Area name" className={inputCls + ' max-w-[180px]'} />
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
          <PartyEarningStatement load={getFranchiseEarnings} onNotify={notify} />
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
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
          <PartyEarningStatement load={getFranchiseEarnings} onNotify={notify} />
          <h3 className="font-black text-sm text-slate-900">Earlier fee payments</h3>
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
        <div className="max-w-lg space-y-3">
          <div className="rounded-xl border border-amber-100 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-900">
            Profile read-only hai. Change chahiye to{' '}
            <button
              type="button"
              className="underline font-black"
              onClick={() => setTab('support')}
            >
              Support
            </button>{' '}
            se request bhejein — Admin approve karega.
          </div>
          <div className="grid sm:grid-cols-2 gap-2 p-4 rounded-xl border bg-white text-xs font-semibold text-slate-700">
            <div className="sm:col-span-2">
              <p className="text-[10px] font-black uppercase text-slate-500">Franchise name</p>
              <p className="font-bold text-slate-900 mt-0.5">{franchise.name || '—'}</p>
            </div>
            <div>
              <p className="text-[10px] font-black uppercase text-slate-500">Owner name</p>
              <p className="font-bold text-slate-900 mt-0.5">{franchise.ownerName || '—'}</p>
            </div>
            <div>
              <p className="text-[10px] font-black uppercase text-slate-500">Mobile</p>
              <p className="font-bold text-slate-900 mt-0.5">{franchise.phone || '—'}</p>
            </div>
            <div className="sm:col-span-2">
              <p className="text-[10px] font-black uppercase text-slate-500">Email</p>
              <p className="font-bold text-slate-900 mt-0.5">{franchise.email || '—'}</p>
            </div>
            <div className="sm:col-span-2">
              <p className="text-[10px] font-black uppercase text-slate-500">Full address</p>
              <p className="font-bold text-slate-900 mt-0.5 whitespace-pre-wrap">
                {franchise.address || '—'}
              </p>
            </div>
            {franchise.city || franchise.pincode || franchise.state ? (
              <div className="sm:col-span-2">
                <p className="text-[10px] font-black uppercase text-slate-500">City / PIN / State</p>
                <p className="font-bold text-slate-900 mt-0.5">
                  {[franchise.city, franchise.pincode, franchise.state].filter(Boolean).join(' · ') ||
                    '—'}
                </p>
              </div>
            ) : null}
          </div>
        </div>
      );
    }

    if (tab === 'bank') {
      return (
        <div className="space-y-4 max-w-lg">
          <div className="p-4 rounded-xl border bg-white text-xs font-semibold text-slate-700 space-y-1">
            <p>Account holder: {bank?.accountHolder || '—'}</p>
            <p>Account number: {bank?.accountNumber || '—'}</p>
            <p>IFSC: {bank?.ifsc || '—'}</p>
            <p>
              Pending change: {bank?.pendingBankChange?.status || 'none'}
              {bank?.pendingBankChange?.status === 'pending'
                ? ' — old details remain valid until Admin approves'
                : ''}
            </p>
          </div>
          <form
            className="grid gap-2 p-4 rounded-xl border bg-white"
            onSubmit={async (e) => {
              e.preventDefault();
              const fd = new FormData(e.target);
              try {
                await requestFranchiseBankChange({
                  accountHolder: fd.get('accountHolder'),
                  accountNumber: fd.get('accountNumber'),
                  ifsc: fd.get('ifsc')
                });
                notify('Bank change request sent');
                refresh();
              } catch (err) {
                notify(err.message);
              }
            }}
          >
            <input name="accountHolder" placeholder="Account holder" className={inputCls} required />
            <input name="accountNumber" placeholder="Account number" className={inputCls} required />
            <input name="ifsc" placeholder="IFSC" className={inputCls} required />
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
          notify(err.message || 'Document upload failed — max 500 KB');
        } finally {
          setDocUploading(false);
        }
      };

      const submitSupport = async (e) => {
        e.preventDefault();
        if (!supportMsg.trim()) {
          notify('Message is required');
          return;
        }
        if (supportType === 'document') {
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
          notify(err.message || 'Support request failed');
        }
      };

      return (
        <div className="grid lg:grid-cols-2 gap-4 max-w-5xl">
          <form
            onSubmit={submitSupport}
            className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs"
          >
            <h3 className="text-sm font-black text-slate-900">New Support Request</h3>
            <p className="text-[10px] font-semibold text-slate-500">
              Profile / bank / document updates Admin approval ke baad apply hote hain.
            </p>
            <div>
              <label className="font-bold text-slate-700 block mb-1">Request type *</label>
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
            </div>

            {supportType === 'profile' || supportType === 'contact' ? (
              <div className="space-y-2 rounded-xl border border-indigo-100 bg-indigo-50/50 p-3">
                <p className="font-black text-indigo-950">New details (pending Admin approval)</p>
                <div className="grid sm:grid-cols-2 gap-2">
                  <label className="block text-[10px] font-bold text-slate-600">
                    Owner name
                    <input
                      className={`${inputCls} mt-1 bg-white`}
                      value={profileReq.ownerName}
                      onChange={(e) => setProfileReq((p) => ({ ...p, ownerName: e.target.value }))}
                    />
                  </label>
                  <label className="block text-[10px] font-bold text-slate-600">
                    Email
                    <input
                      type="email"
                      className={`${inputCls} mt-1 bg-white`}
                      value={profileReq.email}
                      onChange={(e) =>
                        setProfileReq((p) => ({ ...p, email: e.target.value.trim() }))
                      }
                    />
                  </label>
                </div>
              </div>
            ) : null}

            {supportType === 'address' ? (
              <div className="space-y-2 rounded-xl border border-indigo-100 bg-indigo-50/50 p-3">
                <p className="font-black text-indigo-950">New address (pending Admin approval)</p>
                <label className="block text-[10px] font-bold text-slate-600">
                  Full address *
                  <textarea
                    required
                    rows={2}
                    className={`${inputCls} mt-1 bg-white`}
                    value={addressReq.address}
                    onChange={(e) => setAddressReq((p) => ({ ...p, address: e.target.value }))}
                  />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block text-[10px] font-bold text-slate-600">
                    Pincode *
                    <input
                      required
                      maxLength={6}
                      className={`${inputCls} mt-1 bg-white`}
                      value={addressReq.pincode}
                      onChange={(e) =>
                        setAddressReq((p) => ({
                          ...p,
                          pincode: sanitizeIndianPincode(e.target.value)
                        }))
                      }
                    />
                  </label>
                  <label className="block text-[10px] font-bold text-slate-600">
                    City *
                    <input
                      required
                      className={`${inputCls} mt-1 bg-white`}
                      value={addressReq.city}
                      onChange={(e) => setAddressReq((p) => ({ ...p, city: e.target.value }))}
                    />
                  </label>
                  <label className="block text-[10px] font-bold text-slate-600">
                    State
                    <input
                      className={`${inputCls} mt-1 bg-white`}
                      value={addressReq.state}
                      onChange={(e) => setAddressReq((p) => ({ ...p, state: e.target.value }))}
                    />
                  </label>
                  <label className="block text-[10px] font-bold text-slate-600">
                    House / street
                    <input
                      className={`${inputCls} mt-1 bg-white`}
                      value={addressReq.streetArea}
                      onChange={(e) =>
                        setAddressReq((p) => ({ ...p, streetArea: e.target.value }))
                      }
                    />
                  </label>
                </div>
              </div>
            ) : null}

            {supportType === 'promoters' ? (
              <div className="space-y-2 rounded-xl border border-indigo-100 bg-indigo-50/50 p-3">
                <p className="font-black text-indigo-950">New promoters (pending Admin approval)</p>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block text-[10px] font-bold text-slate-600">
                    Promoter 1 name
                    <input
                      className={`${inputCls} mt-1 bg-white`}
                      value={promotersReq.promoter1Name}
                      onChange={(e) =>
                        setPromotersReq((p) => ({ ...p, promoter1Name: e.target.value }))
                      }
                    />
                  </label>
                  <label className="block text-[10px] font-bold text-slate-600">
                    Promoter 1 mobile
                    <div className="mt-1">
                      <MobileInput
                        value={promotersReq.promoter1Phone}
                        onChange={(v) => setPromotersReq((p) => ({ ...p, promoter1Phone: v }))}
                      />
                    </div>
                  </label>
                  <label className="block text-[10px] font-bold text-slate-600">
                    Promoter 2 name
                    <input
                      className={`${inputCls} mt-1 bg-white`}
                      value={promotersReq.promoter2Name}
                      onChange={(e) =>
                        setPromotersReq((p) => ({ ...p, promoter2Name: e.target.value }))
                      }
                    />
                  </label>
                  <label className="block text-[10px] font-bold text-slate-600">
                    Promoter 2 mobile
                    <div className="mt-1">
                      <MobileInput
                        value={promotersReq.promoter2Phone}
                        onChange={(v) => setPromotersReq((p) => ({ ...p, promoter2Phone: v }))}
                      />
                    </div>
                  </label>
                </div>
              </div>
            ) : null}

            {supportType === 'bank' ? (
              <div className="space-y-2 rounded-xl border border-indigo-100 bg-indigo-50/50 p-3">
                <p className="font-black text-indigo-950">New bank details (pending Admin approval)</p>
                <label className="block text-[10px] font-bold text-slate-600">
                  Account holder *
                  <input
                    required
                    className={`${inputCls} mt-1 bg-white`}
                    value={bankReq.accountHolder}
                    onChange={(e) => setBankReq((p) => ({ ...p, accountHolder: e.target.value }))}
                  />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block text-[10px] font-bold text-slate-600">
                    Account number *
                    <input
                      required
                      className={`${inputCls} mt-1 bg-white`}
                      value={bankReq.accountNumber}
                      onChange={(e) =>
                        setBankReq((p) => ({
                          ...p,
                          accountNumber: sanitizeBankAccount(e.target.value)
                        }))
                      }
                    />
                  </label>
                  <label className="block text-[10px] font-bold text-slate-600">
                    IFSC *
                    <input
                      required
                      maxLength={11}
                      className={`${inputCls} mt-1 bg-white`}
                      value={bankReq.ifsc}
                      onChange={(e) =>
                        setBankReq((p) => ({ ...p, ifsc: sanitizeIfsc(e.target.value) }))
                      }
                      style={{ textTransform: 'uppercase' }}
                    />
                  </label>
                </div>
              </div>
            ) : null}

            {supportType === 'document' ? (
              <div className="space-y-2 rounded-xl border border-indigo-100 bg-indigo-50/50 p-3">
                <p className="font-black text-indigo-950">Document update (pending Admin approval)</p>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Document type *</label>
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
                </div>
                {docReqType ? (
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">
                      Upload new{' '}
                      {FRANCHISE_DOC_TYPES.find((d) => d.value === docReqType)?.label || 'document'} *
                    </label>
                    <input
                      type="file"
                      accept="image/*,.pdf"
                      disabled={docUploading}
                      required={!docReqUrl}
                      onChange={(e) => onDocUpload(e.target.files?.[0])}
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
                required
                rows={4}
                className={`${inputCls} mt-1`}
                value={supportMsg}
                onChange={(e) => setSupportMsg(e.target.value)}
                placeholder={
                  supportType === 'document'
                    ? 'Why do you need to update this document?'
                    : 'Describe the change you need…'
                }
              />
            </label>
            <Btn type="submit" variant="primary" className="w-full">
              Submit to Company / Admin
            </Btn>
          </form>

          <div>
            <h3 className="text-xs font-black text-slate-900 mb-2">Your requests</h3>
            <div className="space-y-2">
              {supportList.map((s) => (
                <div key={s._id} className="rounded-xl border border-slate-100 bg-white p-3">
                  <p className="text-xs font-bold text-slate-900">
                    {s.type} · {s.status}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">{s.message}</p>
                  {s.type === 'document' && s.requestedChanges ? (
                    <p className="mt-1 text-[10px] font-semibold text-indigo-800">
                      Document:{' '}
                      {s.requestedChanges.documentLabel || s.requestedChanges.documentField || '—'}
                      {s.requestedChanges.documentUrl ? ' · file attached' : ''}
                    </p>
                  ) : null}
                  {s.type === 'address' && s.requestedChanges ? (
                    <p className="mt-1 text-[10px] font-semibold text-indigo-800">
                      {s.requestedChanges.address}, {s.requestedChanges.city}{' '}
                      {s.requestedChanges.pincode}
                    </p>
                  ) : null}
                  <p className="text-[10px] text-slate-400 mt-1">
                    {s.createdAt ? new Date(s.createdAt).toLocaleString('en-IN') : ''}
                  </p>
                </div>
              ))}
              {!supportList.length ? (
                <p className="text-xs font-bold text-slate-400 text-center py-8">No requests yet</p>
              ) : null}
            </div>
          </div>
        </div>
      );
    }

    if (tab === 'notices') {
      return (
        <div className="space-y-2">
          {notices.map((n) => (
            <div
              key={n._id}
              className={`p-3 rounded-xl border ${n.read ? 'bg-white border-slate-200' : 'bg-emerald-50 border-emerald-200'}`}
            >
              <div className="flex justify-between gap-2">
                <p className="text-xs font-black text-slate-900">{n.title}</p>
                {!n.read ? (
                  <Btn onClick={() => markFranchiseNoticeRead(n._id).then(refresh)}>Mark read</Btn>
                ) : null}
              </div>
              <NoticeAttachmentPreview notification={n} />
              <p className="text-[10px] text-slate-400 mt-1">
                {n.createdAt ? new Date(n.createdAt).toLocaleString() : ''}
              </p>
            </div>
          ))}
          {!notices.length ? <p className="text-xs font-bold text-slate-400">No notices</p> : null}
        </div>
      );
    }

    if (tab === 'contact') {
      return (
        <div className="space-y-4 max-w-lg">
          <div className="p-4 rounded-xl border bg-white text-xs font-semibold text-slate-700 space-y-1">
            <p>Head Office phone: {headOffice?.phone || '—'}</p>
            <p>Email: {headOffice?.email || '—'}</p>
            <p>Address: {headOffice?.address || '—'}</p>
          </div>
          <form
            className="grid gap-2 p-4 rounded-xl border bg-white"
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
                notify(err.message);
              }
            }}
          >
            <input name="subject" placeholder="Subject" className={inputCls} />
            <textarea name="message" placeholder="Message" className={inputCls} rows={3} required />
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

  return (
    <div className="min-h-screen bg-slate-100 flex">
      <aside className="w-52 shrink-0 bg-white border-r border-slate-200 flex flex-col sticky top-0 h-screen overflow-y-auto">
        <div className="p-4 border-b border-slate-200">
          <h1 className="font-black text-slate-900 text-sm">Franchise Panel</h1>
          <p className="text-[10px] font-bold text-slate-500 mt-1">{user?.name || franchise?.name}</p>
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
          <h2 className="font-black text-slate-900 text-sm">{TABS.find((t) => t.id === tab)?.label}</h2>
          <div className="flex gap-2 items-center">
            <NotificationBell
              title="Franchise notices"
              fetchInbox={async () => {
                const res = await getFranchiseNotices();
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
              onMarkRead={(n) => markFranchiseNoticeRead(n._id || n.id)}
              onMarkAllRead={markAllFranchiseNoticesRead}
            />
            <Btn onClick={onNavigateCustomer}>Storefront</Btn>
            <Btn onClick={refresh}>Refresh</Btn>
            <Btn variant="primary" onClick={onLogout}>
              Logout
            </Btn>
          </div>
        </header>
        <main className="p-4 sm:p-6 flex-1">
          {tab === 'dashboard' ? <PanelBanner audience="franchise" /> : null}
          {flash ? (
            <div className="mb-4 px-4 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">
              {flash}
            </div>
          ) : null}
          {renderMain()}
        </main>
      </div>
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
      className="max-w-md grid gap-2 p-4 rounded-xl border bg-white"
      onSubmit={async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        if (String(newPassword).length < 6) {
          notify('Password must be at least 6 characters');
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
          notify(err.message);
        }
      }}
    >
      <p className="text-xs font-semibold text-slate-500">
        OTP आपके registered mobile पर भेजा जाएगा
      </p>
      <div className="flex gap-2">
        <input name="otp" placeholder="OTP" className={inputCls} required />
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
              notify(err.message);
            }
          }}
        >
          Send OTP
        </Btn>
      </div>
      <div className="relative">
        <input
          type={showPassword ? 'text' : 'password'}
          placeholder="New password"
          className={`${inputCls} pr-14`}
          required
          minLength={6}
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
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
      <PasswordStrengthMeter password={newPassword} />
      <Btn type="submit" variant="primary">
        Change password
      </Btn>
    </form>
  );
}

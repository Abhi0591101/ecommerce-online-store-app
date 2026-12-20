import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import ConfirmModal from './ConfirmModal';
import { getAdminCodDeposits, rejectAdminCodDeposit, verifyAdminCodDeposit } from '../services/api';

const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const inputCls =
  'w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-800 bg-white';
const FILTERS = [
  { id: 'pending', label: 'Pending' },
  { id: 'verified', label: 'Verified' },
  { id: 'rejected', label: 'Rejected' }
];

function whenLabel(value) {
  if (!value) return '—';
  try {
    return new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return '—';
  }
}

function statusLabel(status) {
  if (status === 'verified') return 'Verified';
  if (status === 'rejected') return 'Rejected';
  return 'Pending';
}

export default function AdminCodDeposits({ onNotify }) {
  const { user } = useAuth();
  const [filter, setFilter] = useState('pending');
  const [deposits, setDeposits] = useState([]);
  const [page, setPage] = useState(1);
  const pageSize = 10;
  const pages = Math.max(1, Math.ceil(deposits.length / pageSize) || 1);
  const safePage = Math.min(page, pages);
  const pageRows = deposits.slice((safePage - 1) * pageSize, safePage * pageSize);
  const [reasons, setReasons] = useState({});
  const [confirm, setConfirm] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setPage(1);
  }, [filter]);
  const notifyRef = useRef(onNotify);
  const warnedRef = useRef(false);
  const lockRef = useRef(false);
  const submitLock = useRef(false);
  notifyRef.current = onNotify;
  const allowed = user?.role === 'superadmin';

  const load = async (status = filter) => {
    const res = await getAdminCodDeposits({ status });
    setDeposits(res.data?.deposits || []);
  };

  useEffect(() => {
    if (!allowed) return undefined;
    let alive = true;
    const run = () => {
      getAdminCodDeposits({ status: filter })
        .then((res) => {
          if (!alive) return;
          warnedRef.current = false;
          setDeposits(res.data?.deposits || []);
        })
        .catch((err) => {
          if (!alive || warnedRef.current) return;
          warnedRef.current = true;
          notifyRef.current?.(err.message || 'Could not load COD deposits');
        });
    };
    run();
    const timer = setInterval(run, 3000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [allowed, filter]);

  const ask = (action, row) => {
    if (!allowed || lockRef.current || busy || confirm) return;
    const note = String(reasons[row.id] || '').trim();
    if (action === 'reject' && !note) {
      onNotify?.('A rejection reason is required');
      return;
    }
    lockRef.current = true;
    setConfirm({
      action,
      id: row.id,
      note,
      title: action === 'verify' ? 'Verify COD deposit' : 'Reject COD deposit',
      message:
        action === 'verify'
          ? `Verify ₹${row.amount} from ${row.collectorName} (${row.collectorRoleLabel}), reference ${row.reference}? Outstanding cash decreases only after this succeeds.`
          : `Reject ₹${row.amount} from ${row.collectorName} (${row.collectorRoleLabel})? Reason: ${note}. Outstanding cash will not change.`
    });
  };

  const dismiss = () => {
    if (busy) return;
    lockRef.current = false;
    setConfirm(null);
  };

  const submit = async () => {
    if (!confirm || busy || submitLock.current || !allowed) return;
    submitLock.current = true;
    setBusy(true);
    try {
      if (confirm.action === 'verify') await verifyAdminCodDeposit(confirm.id);
      else await rejectAdminCodDeposit(confirm.id, confirm.note);
      lockRef.current = false;
      setConfirm(null);
      await load();
      onNotify?.(confirm.action === 'verify' ? 'Deposit verified' : 'Deposit rejected');
    } catch (err) {
      onNotify?.(err.message || 'Deposit decision failed', 'error');
    } finally {
      submitLock.current = false;
      setBusy(false);
    }
  };

  if (!allowed) {
    return (
      <p className="text-xs font-bold text-slate-500">Only a superadmin can verify COD deposits.</p>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {FILTERS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setFilter(item.id)}
            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border ${
              filter === item.id
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="admin-table-wrap">
        <table className="admin-table">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              {[
                'Collector',
                'Role',
                'Amount',
                'Reference',
                'Submitted',
                'Status',
                'Outstanding cash',
                'Decided',
                'Action'
              ].map((label) => (
                <th key={label} className="px-3 py-2 font-black text-slate-700 whitespace-nowrap">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {!deposits.length ? (
              <tr>
                <td colSpan={9} className="px-3 py-6 text-center text-slate-400 font-bold">
                  No records
                </td>
              </tr>
            ) : (
              pageRows.map((row) => {
                const pending = row.status === 'pending';
                const reason = String(reasons[row.id] || '');
                return (
                  <tr key={row.id} className="border-b border-slate-100">
                    <td className="px-3 py-2 text-slate-700 font-semibold whitespace-nowrap">{row.collectorName}</td>
                    <td className="px-3 py-2 text-slate-700 font-semibold whitespace-nowrap">{row.collectorRoleLabel}</td>
                    <td className="px-3 py-2 text-slate-700 font-semibold whitespace-nowrap">{money(row.amount)}</td>
                    <td className="px-3 py-2 text-slate-700 font-semibold whitespace-nowrap">{row.reference}</td>
                    <td className="px-3 py-2 text-slate-700 font-semibold whitespace-nowrap">
                      {whenLabel(row.submittedAt || row.createdAt)}
                    </td>
                    <td className="px-3 py-2 text-slate-700 font-semibold whitespace-nowrap">{statusLabel(row.status)}</td>
                    <td className="px-3 py-2 text-slate-700 font-semibold whitespace-nowrap">{money(row.outstanding)}</td>
                    <td className="px-3 py-2 text-slate-700 font-semibold whitespace-nowrap">
                      {row.decidedAt ? (
                        <span>
                          {whenLabel(row.decidedAt)}
                          {row.decidedByName ? ` · ${row.decidedByName}` : ''}
                          {row.decisionNote ? ` · ${row.decisionNote}` : ''}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {pending ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={busy || Boolean(confirm)}
                            onClick={() => ask('verify', row)}
                            className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold border bg-emerald-600 text-white border-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed disabled:pointer-events-none"
                          >
                            Verify
                          </button>
                          <input
                            className={`${inputCls} w-36`}
                            value={reason}
                            placeholder="Rejection reason"
                            onChange={(event) =>
                              setReasons((prev) => ({ ...prev, [row.id]: event.target.value }))
                            }
                          />
                          <button
                            type="button"
                            disabled={busy || Boolean(confirm) || !reason.trim()}
                            onClick={() => ask('reject', row)}
                            className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold border bg-rose-600 text-white border-rose-700 disabled:opacity-40 disabled:cursor-not-allowed disabled:pointer-events-none"
                          >
                            Reject
                          </button>
                        </div>
                      ) : (
                        <span className="text-slate-400 font-bold">—</span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      {deposits.length > pageSize ? (
        <div className="admin-table-pager">
          <span>
            {(safePage - 1) * pageSize + 1}–{Math.min(deposits.length, safePage * pageSize)} of {deposits.length}
          </span>
          <button type="button" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}>
            Previous
          </button>
          <span>
            Page {safePage} of {pages}
          </span>
          <button type="button" disabled={safePage >= pages} onClick={() => setPage(safePage + 1)}>
            Next
          </button>
        </div>
      ) : null}
      <ConfirmModal
        open={Boolean(confirm)}
        title={confirm?.title}
        message={confirm?.message}
        confirmLabel="Yes"
        cancelLabel="No"
        busy={busy}
        onYes={submit}
        onNo={dismiss}
      />
    </div>
  );
}

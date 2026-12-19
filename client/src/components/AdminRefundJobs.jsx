import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import ConfirmModal from './ConfirmModal';
import { getAdminRefunds, recoverAdminRefund } from '../services/api';

const moneyPaise = (paise) => {
  if (paise == null || paise === '') return '—';
  return `₹${(Number(paise) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

const inputCls =
  'w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-800 bg-white';

const STATUSES = ['', 'pending', 'processing', 'uncertain', 'failed', 'succeeded'];

function whenLabel(value) {
  if (!value) return '—';
  try {
    return new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return '—';
  }
}

function statusLabel(status) {
  if (status === 'uncertain') return 'Uncertain';
  if (status === 'pending') return 'Pending';
  if (status === 'processing') return 'Processing';
  if (status === 'failed') return 'Failed';
  if (status === 'succeeded') return 'Succeeded';
  if (status === 'skipped') return 'Skipped';
  return status || '—';
}

function gatewayLabel(state) {
  if (state === 'processed') return 'Processed';
  if (state === 'pending') return 'Pending at gateway';
  return '—';
}

export default function AdminRefundJobs({ onNotify }) {
  const { user } = useAuth();
  const allowed = user?.role === 'superadmin';
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ jobs: [], page: 1, pages: 1, total: 0 });
  const [confirm, setConfirm] = useState(null);
  const [busy, setBusy] = useState(false);
  const lockRef = useRef(false);
  const notifyRef = useRef(onNotify);
  notifyRef.current = onNotify;

  useEffect(() => {
    if (!allowed) return undefined;
    let alive = true;
    const run = () => {
      getAdminRefunds({ status, q, page, limit: 20 })
        .then((res) => {
          if (!alive) return;
          setData(res.data || { jobs: [], page: 1, pages: 1, total: 0 });
        })
        .catch((err) => {
          if (!alive) return;
          notifyRef.current?.(err.message || 'Could not load refunds');
        });
    };
    run();
    const timer = setInterval(run, 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [allowed, status, q, page]);

  const askRecover = (row) => {
    if (!allowed || lockRef.current || busy || confirm || !row.canRecover) return;
    lockRef.current = true;
    setConfirm({
      id: row.id,
      title: 'Recover refund',
      message: `Check ${row.paymentId} with Razorpay. A new refund is sent only when Razorpay has no refund yet. This does not mark the refund successful.`
    });
  };

  const dismiss = () => {
    if (busy) return;
    lockRef.current = false;
    setConfirm(null);
  };

  const submit = async () => {
    if (!confirm || busy) return;
    setBusy(true);
    try {
      const res = await recoverAdminRefund(confirm.id);
      const outcome = res.data?.recovered;
      onNotify?.(
        outcome === 'confirmed'
          ? 'Razorpay has already processed this refund'
          : outcome === 'uncertain'
            ? 'A gateway refund is still pending'
            : outcome === 'reopened'
              ? 'Refund queued for the worker to check'
              : 'Refund recovery updated'
      );
      lockRef.current = false;
      setConfirm(null);
      const fresh = await getAdminRefunds({ status, q, page, limit: 20 });
      setData(fresh.data || data);
    } catch (err) {
      onNotify?.(err.message || 'Refund recovery failed');
    } finally {
      setBusy(false);
    }
  };

  if (!allowed) {
    return <p className="text-xs font-bold text-slate-500">Only a superadmin can view refunds.</p>;
  }

  return (
    <div className="space-y-3">
      <p className="text-[11px] font-semibold text-slate-500">
        Refund jobs already created by checkout and cancellation. This screen does not create a refund and does not mark one successful.
      </p>
      <div className="flex flex-wrap gap-2">
        <input
          className={inputCls + ' max-w-xs'}
          placeholder="Payment, refund, or order"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
        />
        <select
          className={inputCls + ' max-w-[160px]'}
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
        >
          {STATUSES.map((item) => (
            <option key={item || 'all'} value={item}>
              {item ? statusLabel(item) : 'All statuses'}
            </option>
          ))}
        </select>
      </div>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="min-w-full text-left text-[11px]">
          <thead className="bg-slate-50 text-[10px] font-black uppercase tracking-wide text-slate-400">
            <tr>
              {['Order', 'Payment', 'Refund', 'Amounts', 'Reason', 'Status', 'Gateway', 'Attempts', 'Error', 'Recovery', ''].map((label) => (
                <th key={label || 'action'} className="px-3 py-2 whitespace-nowrap">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {!data.jobs?.length ? (
              <tr>
                <td colSpan={11} className="px-3 py-6 text-center text-slate-400 font-bold">
                  No refunds
                </td>
              </tr>
            ) : (
              data.jobs.map((row) => (
                <tr key={row.id} className="border-t border-slate-100 align-top">
                  <td className="px-3 py-2 font-semibold whitespace-nowrap">{row.orderNumber || row.orderId || '—'}</td>
                  <td className="px-3 py-2 font-semibold whitespace-nowrap">{row.paymentId}</td>
                  <td className="px-3 py-2 font-semibold whitespace-nowrap">{row.razorpayRefundId || '—'}</td>
                  <td className="px-3 py-2 font-semibold whitespace-nowrap">
                    <span className="block">Payment {moneyPaise(row.paymentPaise)}</span>
                    <span className="block">Intended {moneyPaise(row.intendedPaise)}</span>
                    <span className="block">Processed {moneyPaise(row.processedPaise)}</span>
                  </td>
                  <td className="px-3 py-2 font-semibold max-w-[180px]">{row.reason || '—'}</td>
                  <td className="px-3 py-2 font-semibold whitespace-nowrap">{statusLabel(row.status)}</td>
                  <td className="px-3 py-2 font-semibold whitespace-nowrap">{gatewayLabel(row.gatewayRefundStatus)}</td>
                  <td className="px-3 py-2 font-semibold whitespace-nowrap">
                    <span className="block">{row.attempts}/{row.maxAttempts}</span>
                    <span className="block text-slate-500">{whenLabel(row.lastAttemptAt)}</span>
                  </td>
                  <td className="px-3 py-2 font-semibold max-w-[220px]">
                    {row.gatewayStatusCode || row.gatewayErrorCode || row.gatewayErrorDescription || row.lastError
                      ? [row.gatewayStatusCode, row.gatewayErrorCode, row.gatewayErrorDescription || row.lastError]
                          .filter(Boolean)
                          .join(' ')
                      : '—'}
                  </td>
                  <td className="px-3 py-2 font-semibold whitespace-nowrap">
                    {row.recoveredByName ? (
                      <>
                        <span className="block">{row.recoveredByName}</span>
                        <span className="block text-slate-500">{whenLabel(row.recoveredAt)}</span>
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {row.canRecover ? (
                      <button
                        type="button"
                        disabled={busy || !!confirm}
                        onClick={() => askRecover(row)}
                        className="px-2 py-1 rounded-lg text-[11px] font-bold border bg-white text-slate-700 border-slate-200 disabled:opacity-40"
                      >
                        Recover
                      </button>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <div className="flex items-center gap-2 text-[11px] font-bold text-slate-500">
        <button
          type="button"
          className="px-2 py-1 rounded-lg border border-slate-200 bg-white disabled:opacity-40"
          disabled={page <= 1}
          onClick={() => setPage((current) => Math.max(1, current - 1))}
        >
          Previous
        </button>
        <span>
          Page {data.page || page} of {data.pages || 1}
        </span>
        <button
          type="button"
          className="px-2 py-1 rounded-lg border border-slate-200 bg-white disabled:opacity-40"
          disabled={page >= (data.pages || 1)}
          onClick={() => setPage((current) => current + 1)}
        >
          Next
        </button>
      </div>
      <ConfirmModal
        open={!!confirm}
        title={confirm?.title}
        message={confirm?.message}
        busy={busy}
        onNo={dismiss}
        onYes={submit}
      />
    </div>
  );
}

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

function statusTone(status) {
  if (status === 'succeeded') return 'is-approved';
  if (status === 'failed') return 'is-rejected';
  return 'is-pending';
}

function errorText(row) {
  const parts = [row.gatewayStatusCode, row.gatewayErrorCode, row.gatewayErrorDescription || row.lastError].filter(Boolean);
  return parts.length ? parts.join(' ') : '—';
}

function DetailItem({ label, value }) {
  return (
    <div className="admin-detail-item">
      <p className="admin-detail-label">{label}</p>
      <p className="admin-detail-value">{value || '—'}</p>
    </div>
  );
}

export default function AdminRefundJobs({ onNotify }) {
  const { user } = useAuth();
  const allowed = user?.role === 'superadmin';
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ jobs: [], page: 1, pages: 1, total: 0 });
  const [detailId, setDetailId] = useState('');
  const [confirm, setConfirm] = useState(null);
  const [busy, setBusy] = useState(false);
  const lockRef = useRef(false);
  const notifyRef = useRef(onNotify);
  notifyRef.current = onNotify;

  const detail = (data.jobs || []).find((row) => row.id === detailId) || null;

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
          notifyRef.current?.(err.message || 'Could not load refunds', 'error');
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
      onNotify?.(err.message || 'Refund recovery failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  if (!allowed) {
    return <p className="text-xs font-bold text-slate-500">Only a superadmin can view refunds.</p>;
  }

  return (
    <div className="admin-refunds">
      <p className="admin-refunds-note">
        Refund jobs already created by checkout and cancellation. This screen does not create a refund and does not mark one successful.
      </p>
      <div className="admin-refunds-filters">
        <input
          className={inputCls}
          placeholder="Payment, refund, or order"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
        />
        <select
          className={inputCls}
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
      <div className="admin-table-wrap">
        <table className="admin-table">
          <thead>
            <tr>
              {['Order', 'Payment', 'Amount', 'Status', 'Details'].map((label) => (
                <th key={label}>{label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {!data.jobs?.length ? (
              <tr>
                <td colSpan={5} className="admin-refunds-empty">
                  No refunds
                </td>
              </tr>
            ) : (
              data.jobs.map((row) => (
                <tr key={row.id}>
                  <td>{row.orderNumber || '—'}</td>
                  <td>
                    <span className="admin-id">{row.paymentId}</span>
                  </td>
                  <td>{moneyPaise(row.processedPaise || row.intendedPaise)}</td>
                  <td>
                    <span className={`admin-status-pill ${statusTone(row.status)}`}>{statusLabel(row.status)}</span>
                  </td>
                  <td>
                    <button type="button" className="admin-btn admin-btn-primary admin-refunds-details" onClick={() => setDetailId(row.id)}>
                      Details
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <div className="admin-refunds-pager">
        <button type="button" disabled={page <= 1} onClick={() => setPage((current) => Math.max(1, current - 1))}>
          Previous
        </button>
        <span>
          Page {data.page || page} of {data.pages || 1}
        </span>
        <button type="button" disabled={page >= (data.pages || 1)} onClick={() => setPage((current) => current + 1)}>
          Next
        </button>
      </div>

      {detail ? (
        <div
          className="fixed inset-0 z-[115] flex items-center justify-center p-4 bg-slate-900/55"
          onClick={() => setDetailId('')}
          role="presentation"
        >
          <div
            className="admin-product-modal"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="refund-detail-title"
          >
            <div className="admin-product-modal-body">
              <div className="admin-product-modal-head">
                <div>
                  <p className="admin-detail-label">Refund</p>
                  <h3 id="refund-detail-title">{detail.orderNumber || detail.paymentId}</h3>
                </div>
                <button type="button" className="admin-product-modal-close" onClick={() => setDetailId('')}>
                  Close
                </button>
              </div>
              <div className="admin-detail-grid admin-product-modal-grid">
                <DetailItem label="Order" value={detail.orderNumber || detail.orderId} />
                <DetailItem label="Payment" value={detail.paymentId} />
                <DetailItem label="Refund id" value={detail.razorpayRefundId} />
                <DetailItem label="Status" value={statusLabel(detail.status)} />
                <DetailItem label="Gateway" value={gatewayLabel(detail.gatewayRefundStatus)} />
                <DetailItem label="Payment amount" value={moneyPaise(detail.paymentPaise)} />
                <DetailItem label="Intended refund" value={moneyPaise(detail.intendedPaise)} />
                <DetailItem label="Processed refund" value={moneyPaise(detail.processedPaise)} />
                <DetailItem label="Attempts" value={`${detail.attempts}/${detail.maxAttempts}`} />
                <DetailItem label="Last attempt" value={whenLabel(detail.lastAttemptAt)} />
                <DetailItem label="Created" value={whenLabel(detail.createdAt)} />
                <DetailItem label="Failure" value={detail.failureClass} />
                <DetailItem
                  label="Recovered by"
                  value={detail.recoveredByName ? `${detail.recoveredByName} · ${whenLabel(detail.recoveredAt)}` : '—'}
                />
              </div>
              <div>
                <p className="admin-detail-label">Reason</p>
                <p className="admin-product-modal-copy">{detail.reason || '—'}</p>
              </div>
              <div>
                <p className="admin-detail-label">Error</p>
                <p className="admin-product-modal-copy">{errorText(detail)}</p>
              </div>
              {detail.canRecover ? (
                <div className="admin-product-edit-actions">
                  <button
                    type="button"
                    disabled={busy || !!confirm}
                    onClick={() => askRecover(detail)}
                    className="admin-refunds-details"
                  >
                    Recover
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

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

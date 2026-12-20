import { useEffect, useRef, useState } from 'react';
import ConfirmModal from './ConfirmModal';
import { getCodRemittance, submitCodDeposit } from '../services/api';

const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const inputCls =
  'w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-800 bg-white';

const FIGURES = [
  ['collected', 'Total collected COD'],
  ['verified', 'Verified deposits'],
  ['pending', 'Pending deposits'],
  ['outstanding', 'Outstanding cash'],
  ['available', 'Available amount for new deposit']
];

function toPaise(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return null;
  const paise = Math.round(n * 100);
  if (Math.abs(n * 100 - paise) > 1e-6) return null;
  return paise;
}

function depositKey() {
  return `dep-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`.slice(0, 80);
}

function statusLabel(status) {
  if (status === 'verified') return 'Verified';
  if (status === 'rejected') return 'Rejected';
  return 'Pending';
}

function whenLabel(value) {
  try {
    return new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return '—';
  }
}

export default function CodRemittancePanel({ onNotify }) {
  const [balance, setBalance] = useState(null);
  const [deposits, setDeposits] = useState([]);
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [confirm, setConfirm] = useState(null);
  const [busy, setBusy] = useState(false);
  const notifyRef = useRef(onNotify);
  const lockRef = useRef(false);
  const warnedRef = useRef(false);
  notifyRef.current = onNotify;

  const applyPayload = (data) => {
    setBalance(data?.balance || null);
    setDeposits(Array.isArray(data?.deposits) ? data.deposits : []);
  };

  useEffect(() => {
    let alive = true;
    const load = () => {
      getCodRemittance()
        .then((res) => {
          if (!alive) return;
          warnedRef.current = false;
          applyPayload(res.data);
        })
        .catch((err) => {
          if (!alive || warnedRef.current) return;
          warnedRef.current = true;
          notifyRef.current?.(err.message || 'Could not load COD cash');
        });
    };
    load();
    const timer = setInterval(load, 3000);
    window.addEventListener('focus', load);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener('focus', load);
    };
  }, []);

  const availablePaise = toPaise(balance?.available ?? 0) ?? 0;

  const askDeposit = () => {
    if (lockRef.current || busy || confirm) return;
    const ref = reference.trim();
    const paise = toPaise(amount);
    if (!ref || ref.length > 120) {
      onNotify?.('A deposit reference is required');
      return;
    }
    if (paise == null || paise <= 0) {
      onNotify?.('Enter a valid deposit amount');
      return;
    }
    if (paise > availablePaise) {
      onNotify?.('Deposit exceeds available cash');
      return;
    }
    lockRef.current = true;
    setConfirm({ amount: paise / 100, reference: ref, idempotencyKey: depositKey() });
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
      await submitCodDeposit({
        amount: confirm.amount,
        reference: confirm.reference,
        idempotencyKey: confirm.idempotencyKey
      });
      const res = await getCodRemittance();
      applyPayload(res.data);
      setAmount('');
      setReference('');
      lockRef.current = false;
      setConfirm(null);
      onNotify?.('Deposit submitted');
    } catch (err) {
      onNotify?.(err.message || 'Deposit failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <h3 className="text-xs font-black text-slate-800">COD cash</h3>
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {FIGURES.map(([key, label]) => (
          <div key={key} className="rounded-xl border border-slate-200 bg-white p-3">
            <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wide">{label}</p>
            <p className="text-lg font-black text-slate-900 mt-1">{money(balance?.[key])}</p>
          </div>
        ))}
      </div>
      <form
        className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs"
        onSubmit={(event) => {
          event.preventDefault();
          askDeposit();
        }}
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <label className="form-field block">
            <span className="form-field-label">Amount</span>
            <input
              className={inputCls}
              inputMode="decimal"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              placeholder="0"
            />
          </label>
          <label className="form-field block">
            <span className="form-field-label">Reference</span>
            <input
              className={inputCls}
              value={reference}
              maxLength={120}
              onChange={(event) => setReference(event.target.value)}
              placeholder="Receipt or slip number"
            />
          </label>
        </div>
        <button
          type="submit"
          disabled={busy || Boolean(confirm) || availablePaise <= 0}
          className="px-2.5 py-1 rounded-lg text-[11px] font-bold border bg-slate-900 text-white border-slate-900 disabled:opacity-50"
        >
          Deposit
        </button>
      </form>
      <h3 className="text-xs font-black text-slate-800">Deposit history</h3>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              {['When', 'Amount', 'Reference', 'Status'].map((label) => (
                <th key={label} className="px-3 py-2 font-black text-slate-700 whitespace-nowrap">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {!deposits.length ? (
              <tr>
                <td colSpan={4} className="px-3 py-6 text-center text-slate-400 font-bold">
                  No records
                </td>
              </tr>
            ) : (
              deposits.map((row) => (
                <tr key={row.id} className="border-b border-slate-100">
                  <td className="px-3 py-2 text-slate-700 font-semibold whitespace-nowrap">
                    {whenLabel(row.submittedAt || row.createdAt)}
                  </td>
                  <td className="px-3 py-2 text-slate-700 font-semibold whitespace-nowrap">{money(row.amount)}</td>
                  <td className="px-3 py-2 text-slate-700 font-semibold whitespace-nowrap">{row.reference}</td>
                  <td className="px-3 py-2 text-slate-700 font-semibold whitespace-nowrap">{statusLabel(row.status)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <ConfirmModal
        open={Boolean(confirm)}
        title="Deposit cash?"
        message={
          confirm
            ? `Deposit ₹${confirm.amount} with reference ${confirm.reference}? It stays pending until admin verifies it.`
            : ''
        }
        confirmLabel="Yes"
        cancelLabel="No"
        busy={busy}
        onYes={submit}
        onNo={dismiss}
      />
    </div>
  );
}

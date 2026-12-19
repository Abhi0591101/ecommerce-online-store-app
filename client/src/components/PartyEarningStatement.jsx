import { useEffect, useRef, useState } from 'react';

const money = (n) =>
  `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const BUCKETS = [
  ['earned', 'Earned', 'Total posted earnings'],
  ['held', 'Held', 'Waiting on COD cash'],
  ['payable', 'Payable', 'Available to pay'],
  ['reserved', 'Reserved', 'Pending payout'],
  ['paid', 'Paid', 'Confirmed payouts']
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
  if (status === 'uncertain') return 'Uncertain';
  if (status === 'pending') return 'Pending';
  if (status === 'confirmed') return 'Paid';
  if (status === 'cancelled') return 'Cancelled';
  if (status === 'reserving') return 'Reserving';
  return status || '—';
}

function rowDate(row) {
  if (row.status === 'confirmed') return row.confirmedAt || row.createdAt;
  if (row.status === 'cancelled') return row.cancelledAt || row.createdAt;
  return row.createdAt;
}

export default function PartyEarningStatement({ load, onNotify }) {
  const [balance, setBalance] = useState(null);
  const [payouts, setPayouts] = useState([]);
  const notifyRef = useRef(onNotify);
  const warnedRef = useRef(false);
  notifyRef.current = onNotify;

  useEffect(() => {
    let alive = true;
    const run = () => {
      load()
        .then((res) => {
          if (!alive) return;
          warnedRef.current = false;
          setBalance(res.data?.balance || null);
          setPayouts(res.data?.payouts || []);
        })
        .catch((err) => {
          if (!alive || warnedRef.current) return;
          warnedRef.current = true;
          notifyRef.current?.(err.message || 'Could not load earnings');
        });
    };
    run();
    const timer = setInterval(run, 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [load]);

  const uncertain = payouts.some((row) => row.status === 'uncertain');

  return (
    <div className="space-y-3">
      <p className="text-[11px] font-semibold text-slate-500">
        Earnings are separate from COD collected cash, deposits, and outstanding balances. Japto does not send the bank transfer from this screen.
      </p>
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        {BUCKETS.map(([key, label, hint]) => (
          <div key={key} className="rounded-xl border border-slate-200 bg-white px-3 py-2">
            <p className="text-[10px] font-black uppercase tracking-wide text-slate-400">{label}</p>
            <p className="text-sm font-black text-slate-900 mt-0.5">{money(balance?.[key])}</p>
            <p className="text-[10px] font-semibold text-slate-400 mt-0.5">{hint}</p>
          </div>
        ))}
      </div>
      {uncertain ? (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-950">
          A payout is uncertain. It stays reserved until Admin confirms the external payment reference.
        </div>
      ) : null}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              {['Amount', 'Reference', 'Date', 'Status'].map((label) => (
                <th key={label} className="px-3 py-2 font-black text-slate-700 whitespace-nowrap">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {!payouts.length ? (
              <tr>
                <td colSpan={4} className="px-3 py-6 text-center text-slate-400 font-bold">
                  No payouts
                </td>
              </tr>
            ) : (
              payouts.map((row) => (
                <tr key={row.id} className="border-b border-slate-100">
                  <td className="px-3 py-2 font-semibold whitespace-nowrap">{money(row.amount)}</td>
                  <td className="px-3 py-2 font-semibold whitespace-nowrap">{row.paymentReference || '—'}</td>
                  <td className="px-3 py-2 font-semibold whitespace-nowrap">{whenLabel(rowDate(row))}</td>
                  <td className="px-3 py-2 font-semibold whitespace-nowrap">{statusLabel(row.status)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

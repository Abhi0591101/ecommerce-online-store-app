import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import ConfirmModal from './ConfirmModal';
import {
  cancelAdminPayout,
  confirmAdminPayout,
  createAdminPayout,
  flagAdminPayout,
  resolveAdminPayoutNotSent,
  getAdminDeliveryPartners,
  getAdminFranchises,
  getAdminPayouts,
  getAdminSellers
} from '../services/api';

const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const inputCls =
  'w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-800 bg-white';
const TYPES = [
  { id: 'seller', label: 'Seller' },
  { id: 'rider', label: 'Rider' },
  { id: 'franchise', label: 'Franchise' }
];
const REF_PATTERN = /^[A-Za-z0-9:_./-]{4,80}$/;

function whenLabel(value) {
  if (!value) return '—';
  try {
    return new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return '—';
  }
}

function rupeeAmount(raw) {
  const text = String(raw ?? '').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const value = Number(text);
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.round(value * 100) / 100;
}

function amountText(value) {
  const paise = Math.round(Number(value || 0) * 100);
  if (paise <= 0) return '';
  return (paise / 100).toFixed(2);
}

function payoutKey(partyType, partyId) {
  const rand = Math.random().toString(36).slice(2, 8);
  return `pay_${partyType}_${String(partyId).slice(-6)}_${Date.now().toString(36)}_${rand}`.slice(0, 80);
}

function statusLabel(row) {
  if (row.status === 'pending' && row.reconciliationRequired) return 'Reconcile';
  if (row.status === 'pending') return 'Pending';
  if (row.status === 'confirmed') return 'Confirmed';
  if (row.status === 'cancelled') return 'Cancelled';
  if (row.status === 'reserving') return 'Reserving';
  return row.status || '—';
}

function who(name, at) {
  if (!at && !name) return '—';
  return [name || 'Admin', whenLabel(at)].filter((part) => part && part !== '—').join(' · ');
}

export default function AdminEarningPayouts({ onNotify, initialParty }) {
  const { user } = useAuth();
  const allowed = user?.role === 'superadmin';
  const [partyType, setPartyType] = useState(initialParty?.partyType || 'seller');
  const [partyId, setPartyId] = useState(initialParty?.partyId ? String(initialParty.partyId) : '');
  const [parties, setParties] = useState([]);
  const [balance, setBalance] = useState(null);
  const [payouts, setPayouts] = useState([]);
  const [page, setPage] = useState(1);
  const pageSize = 10;
  const pages = Math.max(1, Math.ceil(payouts.length / pageSize) || 1);
  const safePage = Math.min(page, pages);
  const pageRows = payouts.slice((safePage - 1) * pageSize, safePage * pageSize);
  const [amount, setAmount] = useState('');
  const [references, setReferences] = useState({});
  const [evidence, setEvidence] = useState({});
  const [confirm, setConfirm] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setPage(1);
  }, [partyType, partyId]);
  const notifyRef = useRef(onNotify);
  const warnedRef = useRef(false);
  const lockRef = useRef(false);
  const submitLock = useRef(false);
  notifyRef.current = onNotify;

  useEffect(() => {
    if (!initialParty?.partyId) return;
    setPartyType(initialParty.partyType || 'seller');
    setPartyId(String(initialParty.partyId));
  }, [initialParty?.partyType, initialParty?.partyId]);

  useEffect(() => {
    if (!allowed) return undefined;
    let alive = true;
    const loadParties = () => {
      const request =
        partyType === 'rider'
          ? getAdminDeliveryPartners()
          : partyType === 'franchise'
            ? getAdminFranchises()
            : getAdminSellers();
      request
        .then((res) => {
          if (!alive) return;
          const rows = Array.isArray(res?.data) ? res.data : [];
          setParties(
            rows.map((row) => {
              if (partyType === 'seller') {
                return { id: String(row._id), label: row.name || 'Seller' };
              }
              if (partyType === 'rider') {
                return { id: String(row._id), label: row.name || row.phone || 'Rider' };
              }
              return { id: String(row._id), label: row.name || row.ownerName || 'Franchise' };
            })
          );
        })
        .catch((err) => {
          if (!alive) return;
          notifyRef.current?.(err.message || 'Could not load parties');
        });
    };
    loadParties();
    return () => {
      alive = false;
    };
  }, [allowed, partyType]);

  useEffect(() => {
    if (!allowed || !partyId) {
      setBalance(null);
      setPayouts([]);
      return undefined;
    }
    let alive = true;
    const run = () => {
      getAdminPayouts({ partyType, partyId })
        .then((res) => {
          if (!alive) return;
          warnedRef.current = false;
          setBalance(res.data?.balance || null);
          setPayouts(res.data?.payouts || []);
        })
        .catch((err) => {
          if (!alive || warnedRef.current) return;
          warnedRef.current = true;
          notifyRef.current?.(err.message || 'Could not load payouts');
        });
    };
    run();
    const timer = setInterval(run, 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [allowed, partyType, partyId]);

  const reload = async () => {
    if (!partyId) return;
    const res = await getAdminPayouts({ partyType, partyId });
    setBalance(res.data?.balance || null);
    setPayouts(res.data?.payouts || []);
  };

  const uncertain = payouts.some((row) => row.status === 'pending' && row.reconciliationRequired);
  const payable = Number(balance?.payable || 0);

  const askCreate = (full) => {
    if (!allowed || lockRef.current || busy || confirm || uncertain || !partyId) return;
    const value = full ? Math.round(payable * 100) / 100 : rupeeAmount(amount);
    if (value == null) {
      onNotify?.('Enter a payout amount in rupees and paise');
      return;
    }
    if (value > payable) {
      onNotify?.('Payout exceeds payable earnings');
      return;
    }
    lockRef.current = true;
    setConfirm({
      action: 'create',
      amount: value,
      idempotencyKey: payoutKey(partyType, partyId),
      title: full || value === payable ? 'Reserve full payout' : 'Reserve partial payout',
      message: `Reserve ${money(value)} for this ${partyType}. Japto does not send the bank transfer. After you pay outside Japto, confirm this row with the bank reference.`
    });
  };

  const ask = (action, row) => {
    if (!allowed || lockRef.current || busy || confirm) return;
    if (row.status !== 'pending') return;
    const reference = String(references[row.id] || '').trim();
    if (action === 'confirm' && !REF_PATTERN.test(reference)) {
      onNotify?.('Enter the external payment reference');
      return;
    }
    if (action === 'cancel' && row.reconciliationRequired) return;
    const proof = String(evidence[row.id] || '').trim();
    if (action === 'not_sent' && proof.length < 8) {
      onNotify?.('Record why the external transfer was not sent');
      return;
    }
    lockRef.current = true;
    const copy = {
      confirm: {
        title: 'Confirm external payment',
        message: `Confirm ${money(row.amount)} only after the bank or wallet transfer has been sent. Reference ${reference} can be used once.`
      },
      cancel: {
        title: 'Cancel unpaid payout',
        message: `Cancel ${money(row.amount)} only if the external payment was not sent. This releases the reserved earnings.`
      },
      flag: {
        title: 'Flag for reconciliation',
        message: `Flag ${money(row.amount)} if you are not sure the external transfer went through. Japto will not start another payout for this party until this one is confirmed with the bank reference or closed as not sent.`
      },
      not_sent: {
        title: 'External transfer was not sent',
        message: `Close ${money(row.amount)} only with evidence that the transfer was not sent. Evidence: ${proof}. This releases the reserved earnings and keeps the note on the payout.`
      }
    };
    setConfirm({
      action,
      id: row.id,
      reference,
      evidence: proof,
      title: copy[action].title,
      message: copy[action].message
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
      if (confirm.action === 'create') {
        const res = await createAdminPayout({
          partyType,
          partyId,
          amount: confirm.amount,
          idempotencyKey: confirm.idempotencyKey
        });
        setAmount('');
        onNotify?.(res.already ? 'This payout was already reserved' : 'Payout reserved');
      } else if (confirm.action === 'confirm') {
        const res = await confirmAdminPayout(confirm.id, confirm.reference);
        onNotify?.(res.already ? 'This payout was already confirmed' : 'Payout confirmed');
      } else if (confirm.action === 'cancel') {
        await cancelAdminPayout(confirm.id);
        onNotify?.('Unpaid payout cancelled');
      } else if (confirm.action === 'not_sent') {
        await resolveAdminPayoutNotSent(confirm.id, confirm.evidence);
        onNotify?.('Uncertain payout closed as not sent');
      } else {
        const res = await flagAdminPayout(confirm.id);
        onNotify?.(res.already ? 'This payout is already flagged' : 'Flagged for reconciliation');
      }
      lockRef.current = false;
      setConfirm(null);
      await reload();
    } catch (err) {
      onNotify?.(err.message || 'Payout action failed', 'error');
    } finally {
      submitLock.current = false;
      setBusy(false);
    }
  };

  if (!allowed) {
    return <p className="text-xs font-bold text-slate-500">Only a superadmin can pay earnings.</p>;
  }

  return (
    <div className="space-y-3">
      <p className="text-[11px] font-semibold text-slate-500">
        Earnings payouts are separate from COD deposits. Held earnings stay unpaid until that order’s cash is reconciled. This screen does not send a bank transfer.
      </p>
      <div className="flex flex-wrap gap-2">
        <select
          className={inputCls + ' max-w-[140px]'}
          value={partyType}
          onChange={(e) => {
            setPartyType(e.target.value);
            setPartyId('');
            setAmount('');
            setBalance(null);
            setPayouts([]);
          }}
        >
          {TYPES.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </select>
        <select
          className={inputCls + ' max-w-xs'}
          value={partyId}
          onChange={(e) => {
            setPartyId(e.target.value);
            setAmount('');
          }}
        >
          <option value="">Select {partyType}</option>
          {parties.map((row) => (
            <option key={row.id} value={row.id}>
              {row.label}
            </option>
          ))}
        </select>
      </div>
      {balance ? (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          {[
            ['Earned', balance.earned],
            ['Held', balance.held],
            ['Payable', balance.payable],
            ['Reserved', balance.reserved],
            ['Paid', balance.paid]
          ].map(([label, value]) => (
            <div key={label} className="rounded-xl border border-slate-200 bg-white px-3 py-2">
              <p className="text-[10px] font-black uppercase tracking-wide text-slate-400">{label}</p>
              <p className="text-sm font-black text-slate-900 mt-0.5">{money(value)}</p>
            </div>
          ))}
        </div>
      ) : null}
      {uncertain ? (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-950">
          An external payment is uncertain. Confirm it with the bank reference if the transfer was sent, or record why it was not sent. Another payout stays blocked until then.
        </div>
      ) : null}
      <div className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-white p-3">
        <div>
          <p className="text-[10px] font-black text-slate-500 uppercase">Amount ₹</p>
          <input
            className={inputCls + ' w-28'}
            inputMode="decimal"
            value={amount}
            disabled={!partyId || uncertain || payable <= 0}
            onChange={(e) => setAmount(e.target.value)}
          />
        </div>
        <button
          type="button"
          disabled={!partyId || uncertain || payable <= 0 || busy || !!confirm}
          onClick={() => askCreate(false)}
          className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold border bg-slate-900 text-white border-slate-900 disabled:opacity-40"
        >
          Reserve partial
        </button>
        <button
          type="button"
          disabled={!partyId || uncertain || payable <= 0 || busy || !!confirm}
          onClick={() => askCreate(true)}
          className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold border bg-white text-slate-700 border-slate-200 hover:bg-slate-50 disabled:opacity-40"
        >
          Reserve full {payable > 0 ? money(payable) : ''}
        </button>
      </div>
      <div className="admin-table-wrap">
        <table className="admin-table">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              {['Amount', 'Status', 'Reference', 'Created', 'Confirmed', 'Cancelled', 'Flagged', 'Action'].map((label) => (
                <th key={label} className="px-3 py-2 font-black text-slate-700 whitespace-nowrap">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {!partyId || !payouts.length ? (
              <tr>
                <td colSpan={8} className="px-3 py-6 text-center text-slate-400 font-bold">
                  {partyId ? 'No payouts' : 'Select a party'}
                </td>
              </tr>
            ) : (
              pageRows.map((row) => {
                const pending = row.status === 'pending';
                const reference = String(references[row.id] || row.paymentReference || '');
                return (
                  <tr key={row.id} className="border-b border-slate-100">
                    <td className="px-3 py-2 font-semibold whitespace-nowrap">{money(row.amount)}</td>
                    <td className="px-3 py-2 font-semibold whitespace-nowrap">{statusLabel(row)}</td>
                    <td className="px-3 py-2 font-semibold whitespace-nowrap">{row.paymentReference || '—'}</td>
                    <td className="px-3 py-2 font-semibold whitespace-nowrap">{who(row.createdByName, row.createdAt)}</td>
                    <td className="px-3 py-2 font-semibold whitespace-nowrap">{who(row.confirmedByName, row.confirmedAt)}</td>
                    <td className="px-3 py-2 font-semibold whitespace-nowrap">{who(row.cancelledByName, row.cancelledAt)}</td>
                    <td className="px-3 py-2 font-semibold whitespace-nowrap">
                      {row.reconciliationRequired
                        ? `${who(row.reconciliationFlaggedByName, row.reconciliationFlaggedAt)}${
                            row.reconciliationEvidence ? ` · ${row.reconciliationEvidence}` : ''
                          }`
                        : '—'}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {pending ? (
                        <div className="flex items-center gap-1">
                          <input
                            className="w-28 px-2 py-1 rounded-lg border border-slate-200 text-[11px] font-semibold"
                            placeholder="Bank reference"
                            value={references[row.id] || ''}
                            disabled={busy || !!confirm}
                            onChange={(e) => setReferences((prev) => ({ ...prev, [row.id]: e.target.value }))}
                          />
                          <button
                            type="button"
                            disabled={busy || !!confirm || !REF_PATTERN.test(reference)}
                            onClick={() => ask('confirm', row)}
                            className="px-2 py-1 rounded-lg text-[11px] font-bold border bg-emerald-600 text-white border-emerald-700 disabled:opacity-40"
                          >
                            Confirm
                          </button>
                          {row.reconciliationRequired ? (
                            <>
                              <input
                                className="w-36 px-2 py-1 rounded-lg border border-slate-200 text-[11px] font-semibold"
                                placeholder="Why it was not sent"
                                value={evidence[row.id] || ''}
                                disabled={busy || !!confirm}
                                onChange={(e) => setEvidence((prev) => ({ ...prev, [row.id]: e.target.value }))}
                              />
                              <button
                                type="button"
                                disabled={busy || !!confirm || String(evidence[row.id] || '').trim().length < 8}
                                onClick={() => ask('not_sent', row)}
                                className="px-2 py-1 rounded-lg text-[11px] font-bold border bg-white text-slate-700 border-slate-200 disabled:opacity-40"
                              >
                                Not sent
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                disabled={busy || !!confirm}
                                onClick={() => ask('cancel', row)}
                                className="px-2 py-1 rounded-lg text-[11px] font-bold border bg-white text-slate-700 border-slate-200 disabled:opacity-40"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                disabled={busy || !!confirm}
                                onClick={() => ask('flag', row)}
                                className="px-2 py-1 rounded-lg text-[11px] font-bold border bg-amber-50 text-amber-900 border-amber-300 disabled:opacity-40"
                              >
                                Uncertain
                              </button>
                            </>
                          )}
                        </div>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      {payouts.length > pageSize ? (
        <div className="admin-table-pager">
          <span>
            {(safePage - 1) * pageSize + 1}–{Math.min(payouts.length, safePage * pageSize)} of {payouts.length}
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
        open={!!confirm}
        confirmLabel="Yes"
        cancelLabel="No"
        title={confirm?.title}
        message={confirm?.message}
        busy={busy}
        onNo={dismiss}
        onYes={submit}
      />
    </div>
  );
}

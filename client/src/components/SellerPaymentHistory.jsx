import { useMemo, useState } from 'react';
import { moneyInr } from '../constants/itListingPackages';
import { downloadSimplePdf } from '../utils/simplePdf';

const mediaSrc = (url) => {
  const raw = String(url || '').trim();
  if (!raw || raw.startsWith('data:') || /^https?:\/\//i.test(raw)) return raw;
  const apiBase = import.meta.env.VITE_API_URL || 'http://127.0.0.1:5000/api';
  const origin = String(apiBase).replace(/\/api\/?$/, '');
  return `${origin}${raw.startsWith('/') ? raw : `/${raw}`}`;
};

const kindLabel = {
  registration: 'Registration',
  it_listing: 'IT listing',
  platform_fee: 'Platform fee'
};

/**
 * Vertical payment / expenditure list with date + price filters.
 * Click row → PDF invoice / receipt.
 */
export default function SellerPaymentHistory({ store, supportList = [], orders = [], onNotify }) {
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [priceMin, setPriceMin] = useState('');
  const [priceMax, setPriceMax] = useState('');

  const rows = useMemo(() => {
    const list = [];

    if (store?.registrationFeePaid || store?.registrationFeeAmount || store?.registrationFeeProofUrl) {
      const paidAt =
        store.registrationFeePaidAt || store.createdAt || store.updatedAt || null;
      const amount = Number(store.registrationFeeAmount || 0);
      list.push({
        id: `reg-${store._id}`,
        kind: 'registration',
        title: 'Seller registration fee',
        subtitle: 'One-time onboarding · PhonePe / online',
        amount,
        status: store.registrationFeePaid ? 'Paid' : 'Recorded',
        statusTone: store.registrationFeePaid ? 'ok' : 'pending',
        at: paidAt ? new Date(paidAt) : null,
        download: () => {
          const proof = mediaSrc(store.registrationFeeProofUrl || '');
          downloadSimplePdf(`japto-invoice-registration-${String(store._id).slice(-6)}.pdf`, {
            title: 'Invoice / Receipt — Registration fee',
            lines: [
              `Store: ${store.name || '—'}`,
              `Type: Seller registration fee`,
              `Amount: ${moneyInr(amount)}`,
              `Txn ID: ${store.registrationFeeTxnId || '—'}`,
              `Status: ${store.registrationFeePaid ? 'Paid' : 'Recorded'}`,
              `Date: ${paidAt ? new Date(paidAt).toLocaleString('en-IN') : '—'}`,
              `Payment proof: ${proof || '—'}`,
              '',
              'This is a system-generated receipt from Japto.in.'
            ]
          });
        }
      });
    }

    (Array.isArray(supportList) ? supportList : [])
      .filter((s) => s?.type === 'it_listing')
      .forEach((order) => {
        const rc = order.requestedChanges || {};
        const st =
          order.status === 'resolved'
            ? 'Verified'
            : order.status === 'rejected'
              ? 'Rejected'
              : 'Pending';
        const amount = Number(rc.amount || 0);
        list.push({
          id: order._id,
          kind: 'it_listing',
          title: rc.packageLabel || 'IT Product Listing',
          subtitle: [
            rc.packageCategory || 'IT service',
            rc.products != null ? `${Number(rc.products).toLocaleString('en-IN')} products` : null,
            rc.quantity > 1 ? `Qty ${rc.quantity}` : null
          ]
            .filter(Boolean)
            .join(' · '),
          amount,
          status: st,
          statusTone:
            order.status === 'resolved' ? 'ok' : order.status === 'rejected' ? 'bad' : 'pending',
          at: order.createdAt ? new Date(order.createdAt) : null,
          download: () => {
            const proof = mediaSrc(rc.paymentProofUrl || order.attachments?.[0] || '');
            downloadSimplePdf(`japto-invoice-it-${String(order._id).slice(-8)}.pdf`, {
              title: 'Invoice / Receipt — IT listing',
              lines: [
                `Order ID: ${String(order._id)}`,
                `Package: ${rc.packageLabel || '—'}`,
                `Category: ${rc.packageCategory || '—'}`,
                `Products / Qty: ${
                  rc.products != null
                    ? Number(rc.products).toLocaleString('en-IN')
                    : rc.quantity || 1
                }`,
                `Amount: ${moneyInr(amount)}`,
                `Payment mode: ${rc.paymentMode || 'PHONEPE_QR'}`,
                `Status: ${st}`,
                `Seller note: ${rc.sellerNote || '—'}`,
                `Admin note: ${order.adminNote || '—'}`,
                `Date: ${
                  order.createdAt ? new Date(order.createdAt).toLocaleString('en-IN') : '—'
                }`,
                `Payment proof: ${proof || '—'}`,
                '',
                'GST extra wherever applicable.',
                'This is a system-generated receipt from Japto.in.'
              ]
            });
          }
        });
      });

    (Array.isArray(orders) ? orders : [])
      .filter((o) => o?.status === 'completed')
      .forEach((o) => {
        const fee = Number(
          o.platformFee ?? o.japtoFee ?? (o.itemsTotal != null ? Number(o.itemsTotal) * 0.01 : 0)
        );
        if (!Number.isFinite(fee) || fee <= 0) return;
        const amount = Math.round(fee * 100) / 100;
        list.push({
          id: `fee-${o._id || o.orderNumber}`,
          kind: 'platform_fee',
          title: 'Platform fee (1%)',
          subtitle: `Order ${o.orderNumber || o._id || ''} · deducted from earnings`,
          amount,
          status: 'Deducted',
          statusTone: 'ok',
          at: o.updatedAt || o.createdAt ? new Date(o.updatedAt || o.createdAt) : null,
          download: () => {
            downloadSimplePdf(
              `japto-invoice-fee-${String(o.orderNumber || o._id || 'order').slice(-8)}.pdf`,
              {
                title: 'Invoice / Receipt — Platform fee',
                lines: [
                  `Order: ${o.orderNumber || String(o._id)}`,
                  `Type: Platform fee (1%)`,
                  `Gross / items: ${moneyInr(o.itemsTotal ?? o.grandTotal)}`,
                  `Platform fee: ${moneyInr(amount)}`,
                  `Seller earning: ${moneyInr(o.sellerEarning)}`,
                  `Date: ${
                    o.updatedAt || o.createdAt
                      ? new Date(o.updatedAt || o.createdAt).toLocaleString('en-IN')
                      : '—'
                  }`,
                  '',
                  'This is a system-generated receipt from Japto.in.'
                ]
              }
            );
          }
        });
      });

    return list.sort((a, b) => (b.at?.getTime?.() || 0) - (a.at?.getTime?.() || 0));
  }, [store, supportList, orders]);

  const visible = useMemo(() => {
    const fromMs = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null;
    const toMs = dateTo ? new Date(`${dateTo}T23:59:59`).getTime() : null;
    const min = priceMin !== '' && Number.isFinite(Number(priceMin)) ? Number(priceMin) : null;
    const max = priceMax !== '' && Number.isFinite(Number(priceMax)) ? Number(priceMax) : null;

    return rows.filter((r) => {
      const t = r.at?.getTime?.() || 0;
      if (fromMs != null && t < fromMs) return false;
      if (toMs != null && t > toMs) return false;
      const amt = Number(r.amount) || 0;
      if (min != null && amt < min) return false;
      if (max != null && amt > max) return false;
      return true;
    });
  }, [rows, dateFrom, dateTo, priceMin, priceMax]);

  const toneCls = {
    ok: 'bg-emerald-50 text-emerald-800 border-emerald-100',
    bad: 'bg-rose-50 text-rose-800 border-rose-100',
    pending: 'bg-amber-50 text-amber-900 border-amber-100'
  };

  const clearFilters = () => {
    setDateFrom('');
    setDateTo('');
    setPriceMin('');
    setPriceMax('');
  };

  return (
    <div className="space-y-4 max-w-3xl">
      <div>
        <h2 className="font-black text-slate-900 text-xl">Payment history</h2>
        <p className="text-[12px] font-semibold text-slate-600 mt-1">
          Saari expenditures vertically — date / price se filter karein. Click par PDF invoice /
          receipt download.
        </p>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-3 grid sm:grid-cols-2 gap-2 text-xs">
        <label className="block font-bold text-slate-600">
          Date from
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="mt-1 w-full rounded-xl border border-slate-200 px-2.5 py-2 font-semibold text-slate-800"
          />
        </label>
        <label className="block font-bold text-slate-600">
          Date to
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="mt-1 w-full rounded-xl border border-slate-200 px-2.5 py-2 font-semibold text-slate-800"
          />
        </label>
        <label className="block font-bold text-slate-600">
          Min price (₹)
          <input
            type="number"
            min={0}
            value={priceMin}
            onChange={(e) => setPriceMin(e.target.value)}
            placeholder="0"
            className="mt-1 w-full rounded-xl border border-slate-200 px-2.5 py-2 font-semibold text-slate-800"
          />
        </label>
        <label className="block font-bold text-slate-600">
          Max price (₹)
          <input
            type="number"
            min={0}
            value={priceMax}
            onChange={(e) => setPriceMax(e.target.value)}
            placeholder="Any"
            className="mt-1 w-full rounded-xl border border-slate-200 px-2.5 py-2 font-semibold text-slate-800"
          />
        </label>
        {(dateFrom || dateTo || priceMin || priceMax) && (
          <button
            type="button"
            onClick={clearFilters}
            className="sm:col-span-2 text-[11px] font-bold text-indigo-700 underline text-left"
          >
            Clear date / price filters
          </button>
        )}
      </div>

      <div className="flex flex-col gap-2">
        {visible.length ? (
          visible.map((row) => (
            <button
              key={row.id}
              type="button"
              onClick={() => {
                row.download?.();
                onNotify?.('PDF invoice / receipt download ho rahi hai');
              }}
              className="w-full text-left rounded-2xl border border-slate-200 bg-white hover:border-orange-300 hover:bg-orange-50/30 px-4 py-3 transition"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 mb-1">
                    <span className="text-[9px] font-black uppercase tracking-wide px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-600">
                      {kindLabel[row.kind] || row.kind}
                    </span>
                    <span
                      className={`text-[9px] font-black uppercase tracking-wide px-1.5 py-0.5 rounded-md border ${
                        toneCls[row.statusTone] || toneCls.pending
                      }`}
                    >
                      {row.status}
                    </span>
                  </div>
                  <p className="text-sm font-black text-slate-900">{row.title}</p>
                  <p className="text-[11px] font-semibold text-slate-500 mt-0.5">{row.subtitle}</p>
                  <p className="text-[10px] font-semibold text-slate-400 mt-1">
                    {row.at ? row.at.toLocaleString('en-IN') : '—'}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-lg font-black text-orange-700">{moneyInr(row.amount)}</p>
                  <p className="text-[10px] font-bold text-indigo-600 mt-2">PDF invoice ↓</p>
                </div>
              </div>
            </button>
          ))
        ) : (
          <div className="rounded-2xl border border-dashed border-slate-200 bg-white px-4 py-10 text-center">
            <p className="text-sm font-black text-slate-700">No records</p>
            <p className="text-[11px] font-semibold text-slate-500 mt-1">
              Filters badal kar dekhein, ya naya payment submit karein.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

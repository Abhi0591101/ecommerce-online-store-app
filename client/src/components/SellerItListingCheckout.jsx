import { useMemo, useState } from 'react';
import UploadLimitHint from './UploadLimitHint';
import {
  IT_LISTING_BULK,
  IT_LISTING_FREE,
  IT_LISTING_MONTHLY,
  IT_LISTING_NEW,
  IT_LISTING_UPDATES,
  moneyInr
} from '../constants/itListingPackages';
import { createSupportRequest, uploadPublicFile } from '../services/api';
import { prepareUploadFile } from '../utils/imageCompress';

const mediaSrc = (url) => {
  const raw = String(url || '').trim();
  if (!raw || raw.startsWith('data:') || /^https?:\/\//i.test(raw)) return raw;
  const apiBase = import.meta.env.VITE_API_URL || 'http://127.0.0.1:5000/api';
  const origin = String(apiBase).replace(/\/api\/?$/, '');
  return `${origin}${raw.startsWith('/') ? raw : `/${raw}`}`;
};

/**
 * IT-team product listing price list + PhonePe QR checkout (amount on top).
 * Payment history lives in Seller → Payments tab.
 */
export default function SellerItListingCheckout({ storeId, onNotify, onSubmitted }) {
  const [section, setSection] = useState('bulk');
  const [selected, setSelected] = useState(null);
  const [qty, setQty] = useState(1);
  const [note, setNote] = useState('');
  const [paymentProofUrl, setPaymentProofUrl] = useState('');
  const [paymentProofName, setPaymentProofName] = useState('');
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [successBanner, setSuccessBanner] = useState('');

  const amount = useMemo(() => {
    if (!selected) return 0;
    const unit = Number(selected.amount || 0);
    if (selected.category === 'new' || selected.category === 'update') {
      return unit * Math.max(1, Number(qty) || 1);
    }
    return unit;
  }, [selected, qty]);

  const pick = (category, item) => {
    setSelected({ category, ...item });
    setQty(1);
    setPaymentProofUrl('');
    setPaymentProofName('');
  };

  const onPaymentProof = async (file) => {
    if (!file) return;
    setUploading(true);
    try {
      const ready = await prepareUploadFile(file);
      const res = await uploadPublicFile(ready, { folder: 'it-listing-payments' });
      setPaymentProofUrl(res.url);
      setPaymentProofName(file.name || 'payment-proof');
      onNotify?.('Payment screenshot uploaded');
    } catch (err) {
      onNotify?.(err.message || 'Upload failed — max 500 KB');
    } finally {
      setUploading(false);
    }
  };

  const submitOrder = async () => {
    if (!storeId || !selected) {
      onNotify?.('Pehle package / service select karein');
      return;
    }
    if (!paymentProofUrl) {
      onNotify?.('PhonePe payment screenshot upload karein');
      return;
    }
    setSubmitting(true);
    try {
      const qtyUsed =
        selected.category === 'new' || selected.category === 'update'
          ? Math.max(1, Number(qty) || 1)
          : 1;
      const labelParts = [selected.label];
      if (selected.products) labelParts.push(`${selected.products} products`);
      if (selected.unit) labelParts.push(`× ${qtyUsed}`);
      else if (selected.category === 'new' || selected.category === 'update') {
        labelParts.push(`× ${qtyUsed}`);
      }

      const message = [
        `IT Product Listing order: ${labelParts.join(' · ')}`,
        `Amount: ${moneyInr(amount)}`,
        note.trim() ? `Note: ${note.trim()}` : null
      ]
        .filter(Boolean)
        .join('\n');

      await createSupportRequest({
        storeId,
        type: 'it_listing',
        message,
        attachments: [paymentProofUrl],
        requestedChanges: {
          packageCategory: selected.category,
          packageId: selected.id,
          packageLabel: selected.label,
          quantity: qtyUsed,
          products: selected.products || null,
          amount,
          paymentProofUrl,
          paymentMode: 'PHONEPE_QR',
          sellerNote: note.trim() || ''
        }
      });

      const okMsg =
        'Payment submit ho gaya. Apna email check karein — order details bhej di gayi hain. IT team aapse contact karegi.';
      setSuccessBanner(okMsg);
      onNotify?.(okMsg);
      setSelected(null);
      setQty(1);
      setNote('');
      setPaymentProofUrl('');
      setPaymentProofName('');
      onSubmitted?.();
    } catch (err) {
      onNotify?.(err.message || 'Could not submit IT listing order');
    } finally {
      setSubmitting(false);
    }
  };

  const tabBtn = (id, label) => (
    <button
      key={id}
      type="button"
      onClick={() => setSection(id)}
      aria-pressed={section === id}
      className={`px-3 py-1.5 rounded-xl font-bold text-[11px] whitespace-nowrap ${section === id ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600'
        }`}
    >
      {label}
    </button>
  );

  return (
    <div className="space-y-4">
      {successBanner ? (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900 space-y-1">
          <p className="font-black text-emerald-800">✓ Order submitted</p>
          <p>{successBanner}</p>
          <p className="text-[11px] font-bold text-emerald-800">
            Poori history Seller → Payments tab mein milegi.
          </p>
          <button
            type="button"
            onClick={() => setSuccessBanner('')}
            className="text-[11px] font-bold text-emerald-700 underline"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      <div className="rounded-3xl border border-indigo-100 bg-white p-4 space-y-3">
        <div>
          <p className="text-[10px] font-black uppercase tracking-wide text-indigo-600">
            JAPTO.IN
          </p>
          <h3 className="font-black text-slate-900 text-base leading-tight">
            Product Listing & Management Services
          </h3>
          <p className="text-[11px] font-semibold text-slate-500 mt-0.5">
            Seller & Store Owner Price List — IT team ke through listing. Package select karke
            PhonePe se pay karein.
          </p>
        </div>

        <div className="flex gap-1 p-1 bg-slate-100 rounded-2xl overflow-x-auto">
          {tabBtn('new', 'New listing')}
          {tabBtn('update', 'Updates')}
          {tabBtn('bulk', 'Bulk packages')}
          {tabBtn('monthly', 'Monthly')}
          {tabBtn('free', 'Free (Self)')}
        </div>

        {section === 'new' && (
          <div className="space-y-2">
            {IT_LISTING_NEW.map((row) => (
              <div
                key={row.id}
                className={`w-full flex items-center justify-between rounded-2xl border px-3 py-2.5 text-left text-xs transition ${selected?.id === row.id && selected?.category === 'new'
                  ? 'border-indigo-500 bg-indigo-50 ring-2 ring-indigo-500/20'
                  : 'border-slate-200'
                  }`}
              >
                <span className="font-bold text-slate-800">{row.label}</span>
                <span className="font-black text-indigo-700">
                  {moneyInr(row.amount)}
                  <span className="text-[10px] font-semibold text-slate-500">{row.unit}</span>
                </span>
                <button type="button" className="admin-btn admin-btn-compact" onClick={() => pick('new', row)}>
                  {selected?.category === 'new' && selected.id === row.id ? 'Selected' : 'Select'}
                </button>
              </div>
            ))}
          </div>
        )}

        {section === 'update' && (
          <div className="space-y-2">
            {IT_LISTING_UPDATES.map((row) => (
              <div
                key={row.id}
                className={`w-full flex items-center justify-between rounded-2xl border px-3 py-2.5 text-left text-xs transition ${selected?.id === row.id && selected?.category === 'update'
                  ? 'border-indigo-500 bg-indigo-50 ring-2 ring-indigo-500/20'
                  : 'border-slate-200'
                  }`}
              >
                <span className="font-bold text-slate-800">{row.label}</span>
                <span className="font-black text-indigo-700">
                  {moneyInr(row.amount)}
                  <span className="text-[10px] font-semibold text-slate-500">/Product</span>
                </span>
                <button type="button" className="admin-btn admin-btn-compact" onClick={() => pick('update', row)}>
                  {selected?.category === 'update' && selected.id === row.id ? 'Selected' : 'Select'}
                </button>
              </div>
            ))}
          </div>
        )}

        {section === 'bulk' && (
          <div className="overflow-x-auto rounded-2xl border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-slate-50 text-[10px] uppercase font-black text-slate-500 border-b">
                  <th className="px-3 py-2">Package</th>
                  <th className="px-3 py-2">Products</th>
                  <th className="px-3 py-2">Total</th>
                  <th className="px-3 py-2">Action</th>
                </tr>
              </thead>
              <tbody>
                {IT_LISTING_BULK.map((row) => (
                  <tr
                    key={row.id}
                    className={`border-b border-slate-50 ${selected?.id === row.id && selected?.category === 'bulk'
                      ? 'bg-indigo-50'
                      : ''
                      }`}
                  >
                    <td className="px-3 py-2.5 font-bold text-slate-800">{row.label}</td>
                    <td className="px-3 py-2.5 text-slate-600">
                      {row.products.toLocaleString('en-IN')}
                    </td>
                    <td className="px-3 py-2.5 font-black text-indigo-700">
                      {moneyInr(row.amount)}
                    </td>
                    <td className="px-3 py-2">
                      <button type="button" className="admin-btn admin-btn-compact" onClick={() => pick('bulk', row)}>
                        {selected?.category === 'bulk' && selected.id === row.id ? 'Selected' : 'Select'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {section === 'monthly' && (
          <div className="overflow-x-auto rounded-2xl border border-slate-200">
            <table className="w-full text-left text-[11px] min-w-[480px]">
              <thead>
                <tr className="bg-slate-50 text-[10px] uppercase font-black text-slate-500 border-b">
                  <th className="px-3 py-2">Services</th>
                  {IT_LISTING_MONTHLY.map((p) => (
                    <th key={p.id} className="px-3 py-2 text-center">
                      {p.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="font-semibold text-slate-700">
                <tr className="border-b border-slate-50">
                  <td className="px-3 py-2">New Product Listings</td>
                  {IT_LISTING_MONTHLY.map((p) => (
                    <td key={p.id} className="px-3 py-2 text-center">
                      {p.listings}
                    </td>
                  ))}
                </tr>
                <tr className="border-b border-slate-50">
                  <td className="px-3 py-2">Stock/Price Updates</td>
                  {IT_LISTING_MONTHLY.map((p) => (
                    <td key={p.id} className="px-3 py-2 text-center">
                      {p.stockPriceUpdates.toLocaleString('en-IN')}
                    </td>
                  ))}
                </tr>
                <tr className="border-b border-slate-50">
                  <td className="px-3 py-2">Product Details Updates</td>
                  {IT_LISTING_MONTHLY.map((p) => (
                    <td key={p.id} className="px-3 py-2 text-center">
                      {p.detailUpdates}
                    </td>
                  ))}
                </tr>
                <tr className="border-b border-slate-50 bg-indigo-50/40">
                  <td className="px-3 py-2 font-black">Monthly Charges</td>
                  {IT_LISTING_MONTHLY.map((p) => (
                    <td key={p.id} className="px-3 py-2 text-center">
                      <button
                        type="button"
                        onClick={() => pick('monthly', p)}
                        className={`font-black px-2 py-1 rounded-lg ${selected?.id === p.id && selected?.category === 'monthly'
                          ? 'bg-indigo-600 text-white'
                          : 'text-indigo-700 hover:bg-indigo-100'
                          }`}
                      >
                        {moneyInr(p.amount)}
                      </button>
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        )}

        {section === 'free' && (
          <div className="rounded-2xl border border-emerald-100 bg-emerald-50/60 p-3 space-y-1.5">
            <p className="text-[11px] font-black text-emerald-800 uppercase tracking-wide">
              Free Seller Services (Self listing)
            </p>
            <ul className="text-xs font-semibold text-emerald-900 space-y-1">
              {IT_LISTING_FREE.map((item) => (
                <li key={item}>• {item}</li>
              ))}
            </ul>
            <p className="text-[10px] font-semibold text-emerald-700 pt-1">
              In services ke liye Self listing mode choose karein — koi charge nahi.
            </p>
          </div>
        )}

        <p className="text-[10px] font-semibold text-slate-500 leading-relaxed">
          T&amp;C: Product images/info seller provide karega · Charges advance · Packages =
          basic listing · Monthly 30 days, unused limit carry forward nahi · Photography
          alag · GST extra wherever applicable.
        </p>
      </div>

      {selected ? (
        <div className="space-y-3 rounded-3xl border border-purple-100 bg-purple-50/50 p-4 text-center text-xs">
          <p className="text-[10px] font-black uppercase tracking-wide text-purple-600">
            Checkout · IT team listing
          </p>
          <p className="text-sm font-black text-slate-900">{selected.label}</p>
          {(selected.category === 'new' || selected.category === 'update') && (
            <label className="form-field block text-left mx-auto max-w-[180px]">
              <span className="form-field-label">Quantity</span>
              <input
                type="number"
                min={1}
                max={5000}
                value={qty}
                onChange={(e) => setQty(Math.max(1, Number(e.target.value) || 1))}
                className="w-full rounded-xl border border-slate-200 px-2 py-1.5 text-center font-black"
              />
            </label>
          )}
          {selected.products ? (
            <p className="text-[11px] font-semibold text-slate-600">
              {selected.products.toLocaleString('en-IN')} products included
            </p>
          ) : null}

          <p className="text-base font-black text-slate-900">कृपया service charge जमा करें</p>
          <p className="text-4xl sm:text-5xl font-black text-purple-700 tracking-tight leading-none py-1">
            {moneyInr(amount)}
          </p>
          <p className="text-[11px] font-semibold text-slate-600">
            PhonePe app se QR scan karke exactly yahi amount pay karein, phir payment screenshot
            upload karein — tabhi Submit chalega.
          </p>

          <div className="mx-auto max-w-[280px] rounded-2xl bg-white border border-slate-200 p-3 shadow-sm">
            <img
              src="/phonepe-qr-it.jpg"
              alt="PhonePe QR — ABHISHEK K DEB"
              className="w-full h-auto rounded-xl object-contain"
            />
          </div>

          <div className="text-left space-y-2 pt-1">
            <label className="form-field block">
              <span className="form-field-label">Optional note for IT team</span>
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={2}
                placeholder="Product list / Excel / Google Drive link, brand names, etc."
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-[11px] font-semibold"
              />
            </label>

            <label className="font-bold text-slate-700 block">Payment screenshot upload *</label>
            <input
              type="file"
              accept="image/*,.pdf"
              disabled={uploading || submitting}
              onChange={(e) => onPaymentProof(e.target.files?.[0])}
              className="w-full text-[11px] font-semibold file:mr-3 file:rounded-lg file:border-0 file:bg-purple-600 file:px-3 file:py-2 file:text-white file:font-bold"
            />
            <UploadLimitHint />
            {paymentProofUrl ? (
              <div className="rounded-xl border border-emerald-200 bg-white p-3 space-y-2">
                <p className="text-[10px] font-bold text-emerald-700">
                  ✓ Uploaded{paymentProofName ? `: ${paymentProofName}` : ''}
                </p>
                {/\.pdf($|\?)/i.test(paymentProofUrl) ? (
                  <p className="text-[11px] font-semibold text-slate-600">
                    PDF uploaded —{' '}
                    <a
                      href={mediaSrc(paymentProofUrl)}
                      target="_blank"
                      rel="noreferrer"
                      className="underline text-indigo-700"
                    >
                      open file
                    </a>
                  </p>
                ) : (
                  <img
                    src={mediaSrc(paymentProofUrl)}
                    alt="Payment proof preview"
                    className="mx-auto max-h-48 w-auto rounded-lg border border-slate-200 object-contain"
                  />
                )}
              </div>
            ) : (
              <p className="text-[10px] font-semibold text-slate-500">
                PhonePe success screen screenshot lagayein
              </p>
            )}
          </div>

          <button
            type="button"
            disabled={submitting || uploading || !paymentProofUrl}
            onClick={submitOrder}
            className="w-full py-3.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-2xl font-black text-sm"
          >
            {submitting ? 'Submitting…' : `Submit order · ${moneyInr(amount)}`}
          </button>

          <button
            type="button"
            disabled={submitting}
            onClick={() => {
              setSelected(null);
              setPaymentProofUrl('');
              setPaymentProofName('');
            }}
            className="text-xs font-bold text-slate-600 underline"
          >
            ← Change package
          </button>
        </div>
      ) : null}
    </div>
  );
}

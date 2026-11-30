import { useEffect, useState } from 'react';
import { getFranchisePublicInfo } from '../services/api';
import { franchiseRegisterUrl } from '../utils/publicRoutes';

const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

const defaults = {
  franchiseFeeMin: 200000,
  franchiseFeeMax: 500000,
  franchiseFeeNote: '₹2,00,000 से ₹5,00,000 तक, शहर के अनुसार।',
  gstNote: 'GST फ्रेंचाइज़ी फीस से अलग लगेगा।',
  refundPolicy: 'फ्रेंचाइज़ी फीस Non-Refundable होगी।',
  agreementPeriod: '5 वर्ष'
};

/**
 * Intro popup before opening Franchise Registration form.
 */
export default function FranchiseIntroModal({ open, onClose, onContinue }) {
  const [info, setInfo] = useState(defaults);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    getFranchisePublicInfo()
      .then((r) => {
        if (!cancelled) setInfo({ ...defaults, ...(r?.data || r || {}) });
      })
      .catch(() => {
        if (!cancelled) setInfo(defaults);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center px-4 bg-slate-950/55 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="franchise-intro-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-gradient-to-br from-teal-800 to-emerald-600 px-5 py-4">
          <p className="text-[10px] font-black uppercase tracking-wide text-teal-100">Japto.in™</p>
          <h2 id="franchise-intro-title" className="text-lg font-black text-white mt-1">
            Franchise Registration
          </h2>
        </div>

        <div className="px-5 py-4 space-y-3 text-sm font-semibold text-slate-700">
          <p className="text-slate-600 font-medium leading-relaxed">
            Japto.in फ्रेंचाइज़ी आवेदन से पहले ये बातें ध्यान से पढ़ें:
          </p>
          <div className="rounded-xl border border-slate-100 bg-slate-50 px-3 py-3 space-y-2">
            <p>
              <span className="text-[10px] font-black uppercase text-slate-500 block">Franchise fee</span>
              {money(info.franchiseFeeMin)} – {money(info.franchiseFeeMax)}
              {info.franchiseFeeNote ? (
                <span className="block text-xs text-slate-500 mt-0.5 font-medium">{info.franchiseFeeNote}</span>
              ) : null}
            </p>
            <p>
              <span className="text-[10px] font-black uppercase text-slate-500 block">GST / Tax</span>
              {info.gstNote || defaults.gstNote}
            </p>
            <p>
              <span className="text-[10px] font-black uppercase text-slate-500 block">Refund</span>
              {info.refundPolicy || defaults.refundPolicy}
            </p>
            <p>
              <span className="text-[10px] font-black uppercase text-slate-500 block">Agreement</span>
              {info.agreementPeriod || defaults.agreementPeriod}
            </p>
          </div>
        </div>

        <div className="px-5 pb-5 space-y-2">
          <p className="text-[10px] font-semibold text-slate-500 break-all">
            Share link: <span className="font-mono text-emerald-800">{franchiseRegisterUrl()}</span>
          </p>
          <button
            type="button"
            onClick={onContinue}
            className="w-full rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black py-3 text-sm"
          >
            Registration Form खोलें
          </button>
          <button
            type="button"
            onClick={onClose}
            className="w-full rounded-xl border border-slate-200 bg-white text-slate-600 font-bold py-2.5 text-xs"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

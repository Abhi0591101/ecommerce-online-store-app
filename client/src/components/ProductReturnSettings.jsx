import { useState } from 'react';
import { updateProduct } from '../services/api';
import {
  RETURN_WINDOWS,
  draftFromProduct,
  returnSettingsPayload
} from '../utils/returnPolicyUi';

const selectCls = 'w-full border rounded-xl px-3 py-2 text-xs font-semibold';

export function ReturnSettingsFields({
  value,
  onChange,
  showLock = false,
  disabled = false,
  inputClassName = selectCls
}) {
  const perishable = value.perishable === 'yes';
  const set = (patch) => onChange({ ...value, ...patch });

  return (
    <div className="sm:col-span-2 grid sm:grid-cols-2 gap-2">
      <label className="block">
        <span className="font-bold text-slate-700 block mb-1 text-[11px]">Perishable *</span>
        <select
          className={inputClassName}
          value={value.perishable}
          disabled={disabled}
          onChange={(e) => {
            const next = e.target.value;
            set({
              perishable: next,
              returnEligible: next === 'yes' ? 'no' : value.returnEligible,
              returnWindow: next === 'yes' ? '' : value.returnWindow
            });
          }}
        >
          <option value="">Select</option>
          <option value="no">No</option>
          <option value="yes">Yes</option>
        </select>
      </label>
      <label className="block">
        <span className="font-bold text-slate-700 block mb-1 text-[11px]">Normal returns *</span>
        <select
          className={inputClassName}
          value={perishable ? 'no' : value.returnEligible}
          disabled={disabled || perishable}
          onChange={(e) => {
            const next = e.target.value;
            set({
              returnEligible: next,
              returnWindow: next === 'yes' ? value.returnWindow : ''
            });
          }}
        >
          <option value="">Select</option>
          <option value="no">No</option>
          <option value="yes">Yes</option>
        </select>
      </label>
      <label className="block sm:col-span-2">
        <span className="font-bold text-slate-700 block mb-1 text-[11px]">
          Return window from confirmed delivery
        </span>
        <select
          className={inputClassName}
          value={perishable || value.returnEligible !== 'yes' ? '' : value.returnWindow}
          disabled={disabled || perishable || value.returnEligible !== 'yes'}
          onChange={(e) => set({ returnWindow: e.target.value })}
        >
          <option value="">Select</option>
          {RETURN_WINDOWS.map((row) => (
            <option key={row.value} value={row.value}>
              {row.label}
            </option>
          ))}
        </select>
      </label>
      <p className="sm:col-span-2 text-[10px] font-semibold text-slate-500">
        Perishable products cannot be returned. Damaged, wrong, or defective items can still be reported.
        The window starts when delivery is confirmed.
      </p>
      {showLock ? (
        <label className="sm:col-span-2 flex items-center gap-2 text-[11px] font-bold text-slate-700">
          <input
            type="checkbox"
            checked={value.returnPolicyLocked === true}
            disabled={disabled}
            onChange={(e) => set({ returnPolicyLocked: e.target.checked })}
          />
          Sellers cannot change these return settings
        </label>
      ) : null}
      {disabled ? (
        <p className="sm:col-span-2 text-[10px] font-bold text-amber-800">
          An admin locked these settings. A seller cannot override them.
        </p>
      ) : null}
    </div>
  );
}

export function ProductReturnSettingsEditor({ product, allowLock = false, onSaved, onError }) {
  const locked = product?.returnPolicyLocked === true && !allowLock;
  const [draft, setDraft] = useState(() => draftFromProduct(product));
  const [saving, setSaving] = useState(false);

  const save = async () => {
    const built = returnSettingsPayload(draft, { includeLock: allowLock });
    if (!built.ok) {
      onError?.(built.message);
      return;
    }
    setSaving(true);
    try {
      const res = await updateProduct(product._id, built.payload);
      onSaved?.(res.data || res);
    } catch (err) {
      onError?.(err.message || 'Could not save return settings');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
      <p className="text-[10px] font-black uppercase tracking-wide text-slate-400">Return settings</p>
      <ReturnSettingsFields
        value={draft}
        onChange={setDraft}
        showLock={allowLock}
        disabled={locked || saving}
      />
      {locked ? null : (
        <button
          type="button"
          disabled={saving}
          onClick={save}
          className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-[11px] font-bold disabled:opacity-60"
        >
          {saving ? 'Please wait…' : 'Save return settings'}
        </button>
      )}
    </div>
  );
}

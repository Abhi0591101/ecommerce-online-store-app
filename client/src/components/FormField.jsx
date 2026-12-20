export function openPanelDatePicker({ target }) {
  if (target.tagName !== 'INPUT' || target.type !== 'date' || target.disabled || target.readOnly) return;
  try {
    target.showPicker?.();
  } catch {
    // Keep native date entry available when the browser blocks the picker.
  }
}

/** Visible field label — use instead of relying on input placeholders as the only name. */
export default function FormField({ label, children, className = '', hint = '' }) {
  return (
    <label className={`form-field block space-y-1 min-w-0 ${className}`}>
      <span className="form-field-label text-[10px] font-black uppercase tracking-wide text-slate-500">
        {label}
      </span>
      {children}
      {hint ? (
        <span className="block text-[10px] font-semibold text-slate-400">{hint}</span>
      ) : null}
    </label>
  );
}

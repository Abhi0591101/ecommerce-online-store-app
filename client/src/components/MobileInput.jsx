import { sanitizeIndianMobile } from '../utils/inputSanitize';

/**
 * Indian mobile field with fixed +91 prefix.
 * Value stored/submitted is always 10 digits (no country code).
 */
export default function MobileInput({
  value,
  defaultValue,
  onChange,
  onBlur,
  name,
  id,
  required,
  disabled,
  className = '',
  inputClassName = '',
  placeholder = '10-digit mobile',
  autoComplete = 'tel',
  title = '10-digit Indian mobile (starts with 6–9)'
}) {
  const controlled = value !== undefined;

  const handleChange = (e) => {
    const next = sanitizeIndianMobile(e.target.value);
    if (!controlled) e.target.value = next;
    onChange?.(next, e);
  };

  return (
    <div
      className={`flex items-stretch overflow-hidden rounded-xl border border-slate-200 bg-white focus-within:ring-2 focus-within:ring-emerald-500/30 focus-within:border-emerald-500 ${className}`}
    >
      <span className="shrink-0 px-3 flex items-center bg-slate-50 border-r border-slate-200 text-sm font-black text-slate-700 select-none">
        +91
      </span>
      <input
        id={id}
        name={name}
        type="tel"
        inputMode="numeric"
        autoComplete={autoComplete}
        pattern="[6-9][0-9]{9}"
        title={title}
        maxLength={10}
        required={required}
        disabled={disabled}
        placeholder={placeholder}
        className={`min-w-0 flex-1 border-0 bg-transparent px-3 py-2 outline-none text-sm font-semibold text-slate-800 ${inputClassName}`}
        {...(controlled ? { value: value ?? '' } : { defaultValue: defaultValue ?? '' })}
        onChange={handleChange}
        onBlur={onBlur}
      />
    </div>
  );
}

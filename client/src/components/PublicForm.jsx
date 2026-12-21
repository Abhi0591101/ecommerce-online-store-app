import { useId, useState } from 'react';
import PasswordStrengthMeter from './PasswordStrengthMeter';
import { JAPTO_LOGO_SRC } from '../brandAssets';
import './public-forms.css';

export function PublicFormPage({
  brand = 'Japto.in', title, onBack, backLabel = 'Back to login', action, children, account = false
}) {
  return (
    <div className={account ? 'public-form-page japto-account' : 'public-form-page'}>
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white px-4 py-3 flex flex-wrap gap-2 justify-between items-center">
        <div className="flex items-center gap-2">
          {brand === 'Japto.in' && <img src={JAPTO_LOGO_SRC} alt="Japto.in" className="size-14 object-contain" />}
          <div>
            {!account && <p className="text-[11px] font-semibold tracking-wide uppercase text-violet-700">{brand}</p>}
            <h1 className="text-lg font-semibold text-slate-900">{title}</h1>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {onBack && (
            <button type="button" onClick={onBack} className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 bg-white">
              {backLabel}
            </button>
          )}
          {action && (
            <button type="button" onClick={action.onClick} className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 text-white">
              {action.label}
            </button>
          )}
        </div>
      </header>
      <main className="max-w-3xl mx-auto px-4 py-8">{children}</main>
    </div>
  );
}

export function Field({ label, required, children, className = '', hint, name, type = 'text', textarea }) {
  return (
    <label className={`public-field ${className}`}>
      <span>{label}{required ? ' *' : ''}</span>
      {children ?? (textarea
        ? <textarea name={name} required={required} placeholder=" " rows={3} />
        : <input name={name} type={type} required={required} placeholder=" " />)}
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function PasswordField({ label = 'Password', value, onChange, current = false, hint, ...props }) {
  const [visible, setVisible] = useState(false);
  const id = useId();
  return (
    <div className="min-w-0">
      <div className="relative">
        <Field label={label} required className="public-password">
          <input {...props} id={id} type={visible ? 'text' : 'password'} placeholder=" "
            value={value} onChange={onChange} required minLength={current ? undefined : 6}
            autoComplete={current ? 'current-password' : 'new-password'} />
        </Field>
        <button type="button" aria-controls={id} aria-pressed={visible}
          className="absolute right-1 inset-y-0 px-2 text-xs font-semibold text-violet-700"
          onClick={() => setVisible((v) => !v)}>
          {visible ? 'Hide' : 'Show'}
        </button>
      </div>
      {!current && <PasswordStrengthMeter password={value} />}
      {hint && <small>{hint}</small>}
    </div>
  );
}

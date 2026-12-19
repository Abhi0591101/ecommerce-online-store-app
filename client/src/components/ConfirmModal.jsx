import { useEffect } from 'react';
import { confirmAction } from '../utils/sellerFulfillmentConfirm';

const btnBase =
  'px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition disabled:opacity-40 disabled:cursor-not-allowed disabled:pointer-events-none';

function ModalBtn({ children, onClick, variant = 'default', disabled }) {
  const styles =
    variant === 'danger'
      ? 'bg-rose-600 text-white border-rose-700 hover:bg-rose-700'
      : variant === 'ok'
        ? 'bg-emerald-600 text-white border-emerald-700 hover:bg-emerald-700'
        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50';
  return (
    <button type="button" disabled={disabled} onClick={onClick} className={`${btnBase} ${styles}`}>
      {children}
    </button>
  );
}

/**
 * Same shell as the previous Admin confirm dialog.
 * Defaults stay OK / Cancel. Seller passes Yes / No.
 * Escape, backdrop, and No never call onYes.
 */
export default function ConfirmModal({
  open,
  title,
  message,
  onYes,
  onNo,
  confirmLabel = 'OK',
  cancelLabel = 'Cancel',
  danger,
  busy = false
}) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      if (confirmAction('escape', busy) === 'dismiss') onNo?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onNo]);

  if (!open) return null;

  const dismiss = (source) => {
    if (confirmAction(source, busy) !== 'dismiss') return;
    onNo?.();
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/40"
      onClick={() => dismiss('backdrop')}
      role="presentation"
    >
      <div
        className="w-full max-w-sm rounded-2xl bg-white border border-slate-200 shadow-xl p-5 space-y-4"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
      >
        <div>
          <h3 id="confirm-title" className="font-black text-slate-900 text-sm">
            {title || 'Are you sure?'}
          </h3>
          <p className="mt-1.5 text-xs font-semibold text-slate-600 leading-relaxed">{message}</p>
        </div>
        <div className="flex justify-end gap-2">
          <ModalBtn onClick={() => dismiss('no')} disabled={busy}>
            {cancelLabel}
          </ModalBtn>
          <ModalBtn
            variant={danger ? 'danger' : 'ok'}
            onClick={() => {
              if (confirmAction('yes', busy) === 'mutate') onYes?.();
            }}
            disabled={busy}
          >
            {busy ? 'Please wait…' : confirmLabel}
          </ModalBtn>
        </div>
      </div>
    </div>
  );
}

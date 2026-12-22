import { useEffect, useId, useRef } from 'react';
import usePanelLook from '../hooks/usePanelLook';
import '../panel-shell.css';

export default function CustomerOrderDialog({ title, subtitle, onClose, children, actions, overlay, id }) {
  const { panelTheme, panelLookStyle } = usePanelLook();
  const dialogRef = useRef(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      id={id}
      ref={dialogRef}
      aria-labelledby={titleId}
      className={`admin-shell panel-shell customer-order-dialog ${panelTheme === 'dark' ? 'admin-dark' : ''}`}
      style={panelLookStyle}
      onCancel={(e) => {
        e.preventDefault();
        if (!overlay) onClose();
      }}
      onClick={(e) => {
        if (!overlay && e.target === e.currentTarget) onClose();
      }}
    >
      <div className="admin-product-modal" inert={!!overlay}>
        <div className="admin-product-modal-body">
          <div className="admin-product-modal-head no-print">
            <div className="min-w-0">
              {subtitle && <p className="admin-detail-label">{subtitle}</p>}
              <h3 id={titleId}>{title}</h3>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              {actions}
              <button type="button" className="admin-product-modal-close" onClick={onClose}>Close</button>
            </div>
          </div>
          {children}
        </div>
      </div>
      {overlay}
    </dialog>
  );
}

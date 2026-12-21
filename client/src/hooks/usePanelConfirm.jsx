import { useEffect, useRef, useState } from 'react';
import ConfirmModal from '../components/ConfirmModal';

export default function usePanelConfirm() {
  const [dialog, setDialog] = useState(null);
  const pending = useRef(null);

  useEffect(() => () => {
    pending.current?.(false);
    pending.current = null;
  }, []);

  const askConfirm = (title, message, danger = false) => {
    if (pending.current) return Promise.resolve(false);
    return new Promise((resolve) => {
      pending.current = resolve;
      setDialog({ title, message, danger });
    });
  };

  const finish = (yes) => {
    const resolve = pending.current;
    pending.current = null;
    setDialog(null);
    resolve?.(yes);
  };

  const confirmation = (
    <ConfirmModal
      open={!!dialog}
      {...dialog}
      confirmLabel="Yes"
      cancelLabel="No"
      onNo={() => finish(false)}
      onYes={() => finish(true)}
    />
  );
  return { askConfirm, confirmation };
}

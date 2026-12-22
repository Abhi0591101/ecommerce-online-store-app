import { useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { NotificationRows } from '../components/NotificationBell';
import NoticeAttachmentPreview from '../components/NoticeAttachmentPreview';

const keyOf = (item) => item._id || item.id;
const dateOf = (item) => item.createdAt ? new Date(item.createdAt).toLocaleString() : '';

export default function useNotificationPages({ items, markRead, refresh, notify, hindi, sent, action }) {
  const [selected, setSelected] = useState(null);
  const pending = useRef(new Set());
  const reset = () => setSelected(null);
  const label = sent ? 'Sent notifications' : hindi ? 'सूचनाएँ' : 'Notifications';

  // Only an explicit row activation acknowledges a notification. Polling never does.
  const open = async (item) => {
    setSelected(item);
    const id = keyOf(item);
    if (sent || item.read || pending.current.has(id)) return;
    pending.current.add(id);
    try {
      await markRead(id);
      await refresh(id);
    } catch (error) {
      notify(error.message || 'Could not update notification status', 'error');
    } finally {
      pending.current.delete(id);
    }
  };

  const page = selected ? (
    <article className="min-w-0 space-y-4 [overflow-wrap:anywhere]">
      <button type="button" className="admin-btn" onClick={reset} autoFocus>
        <ArrowLeft size={16} aria-hidden="true" /> {label}
      </button>
      <h2 className="text-lg font-semibold">{selected.title || label}</h2>
      <p className="text-slate-500">
        {sent ? `${selected.audience} · ${selected.sentCount} sent · ` : selected.type ? `${selected.type} · ` : ''}
        {dateOf(selected)}
      </p>
      <NoticeAttachmentPreview notification={selected} />
      {action?.(selected)}
    </article>
  ) : <NotificationRows items={items} onOpen={open} sent={sent} hindi={hindi} />;

  return { page, bell: { items, label, hindi, open }, reset };
}

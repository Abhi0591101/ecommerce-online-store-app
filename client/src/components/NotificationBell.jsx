import { ChevronRight } from 'lucide-react';

export function NotificationRows({ items, onOpen, sent, hindi }) {
  if (!items.length) return <p className="p-3">{hindi ? 'कोई सूचना नहीं' : 'No notifications'}</p>;
  return (
    <ul className="grid gap-1">
      {items.map((item) => (
        <li className="panel-notification-item grid min-w-0" key={item._id || item.id}>
          <button type="button" className="panel-plain-btn" onClick={() => onOpen(item)}>
            <span className="panel-notice-row">
              <span className="min-w-0">
                <strong>{item.title || (hindi ? 'सूचना' : 'Notification')}</strong>
                <time>{item.createdAt && new Date(item.createdAt).toLocaleString()}</time>
              </span>
              {sent ? <span>{item.audience} · {item.sentCount} sent</span> : (
                <span className={item.read ? '' : 'is-unread'}>
                  {item.read ? (hindi ? 'पढ़ी गई' : 'Read') : (hindi ? 'अपठित' : 'Unread')}
                </span>
              )}
              <ChevronRight size={16} aria-hidden="true" />
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export default function NotificationBell({ items, label, hindi, navigate, open }) {
  return (
    <div className="admin-bell-panel">
      <div className="admin-bell-head">
        <p>{label}</p>
        <button type="button" onClick={navigate}>{hindi ? 'सभी देखें' : 'View all'}</button>
      </div>
      <div className="admin-bell-list">
        <NotificationRows items={items} hindi={hindi} onOpen={(item) => { navigate(); open(item); }} />
      </div>
    </div>
  );
}

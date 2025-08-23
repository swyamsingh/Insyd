import { useState } from 'react';
import { useNotifications } from '../hooks/useNotifications';

export default function NotificationsBell() {
  const { items, unreadCount, markAllRead, refresh } = useNotifications();
  const [open, setOpen] = useState(false);
  const latest = items.slice(0, 5);

  return (
    <div className="relative">
      <button
        onClick={() => { setOpen(v => !v); refresh(); }}
        className="relative inline-flex items-center justify-center rounded-full border bg-white p-2 hover:bg-gray-50"
        aria-haspopup="true"
        aria-expanded={open}
        aria-label="Notifications"
      >
        <span role="img" aria-label="notifications">🔔</span>
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 inline-flex items-center justify-center rounded-full bg-red-600 text-white text-[10px] min-w-[18px] h-[18px] px-1">
            {unreadCount}
          </span>
        )}
      </button>
      {open && (
        <div
          className="absolute right-0 mt-2 w-80 rounded-md border bg-white shadow-lg z-20"
          onMouseLeave={() => setOpen(false)}
        >
          <div className="p-2 flex items-center justify-between">
            <div className="text-sm font-medium">Notifications</div>
            <button onClick={markAllRead} className="text-xs text-blue-600 hover:underline">Mark all read</button>
          </div>
          <ul className="max-h-80 overflow-auto divide-y">
            {latest.length === 0 && (
              <li className="p-3 text-sm text-gray-500">You're all caught up.</li>
            )}
            {latest.map(n => (
              <li key={n.id} className={`p-3 ${!n.read_at ? 'bg-blue-50/50' : ''}`}>
                <div className="text-sm font-medium truncate">{n.title}</div>
                {n.body && <div className="text-xs text-gray-600 line-clamp-2">{n.body}</div>}
                <div className="mt-1 text-[11px] text-gray-500">{new Date(n.created_at).toLocaleString()}</div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

import { useNotifications } from '../hooks/useNotifications';

export default function NotificationsList() {
  const { items, markRead, markAllRead } = useNotifications();

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="sr-only">Notifications</h2>
        <button onClick={markAllRead} className="text-sm text-blue-600 hover:underline">Mark all as read</button>
      </div>
      <ul className="space-y-2">
        {items.map((n: any) => (
          <li key={n.id} className={`rounded border p-3 ${n.read_at ? 'bg-gray-50' : 'bg-blue-50/50'}`}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="font-medium">{n.title}</div>
                {n.body && <p className="mt-1 text-sm text-gray-700">{n.body}</p>}
                <div className="mt-2 text-xs text-gray-500">Type: {n.type} • Created: {new Date(n.created_at).toLocaleString()}</div>
              </div>
              {!n.read_at && <button onClick={() => markRead(n.id)} className="text-xs rounded border px-2 py-1 hover:bg-white">Mark read</button>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

import NotificationsBell from '../components/NotificationsBell'; // deploy-trigger: 2025-08-23
import NotificationsList from '../components/NotificationsList';
import { useState } from 'react';
import { apiFetch } from '../lib/api';
import { useNotifications } from '../hooks/useNotifications';

export default function Home() {
  const { refresh } = useNotifications();
  const [title, setTitle] = useState('Hello from Insyd');
  const [body, setBody] = useState('This is a demo notification');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function createNotification() {
    setLoading(true);
    setError(null);
    try {
      await apiFetch('/v1/notifications', {
        method: 'POST',
        body: JSON.stringify({
          user_id: '11111111-1111-1111-1111-111111111111',
          title,
          body,
          type: 'system'
        })
      });
  // Trigger a refresh so the list and bell update instantly
  refresh();
    } catch (e: any) {
      setError(e?.message || 'Failed to create');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <div className="lg:col-span-2 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-semibold">Notifications</h2>
          <NotificationsBell />
        </div>
        <div className="bg-white rounded-lg shadow-sm border">
          <div className="p-4">
            <NotificationsList />
          </div>
        </div>
      </div>
      <div className="space-y-4">
        <div className="bg-white rounded-lg shadow-sm border">
          <div className="p-4 space-y-3">
            <h3 className="font-medium">Create notification</h3>
            <input className="w-full rounded border px-3 py-2" value={title} onChange={e => setTitle(e.target.value)} placeholder="Title" />
            <textarea className="w-full rounded border px-3 py-2" value={body} onChange={e => setBody(e.target.value)} placeholder="Body" />
            {error && <p className="text-sm text-red-600">{error}</p>}
            <button className="inline-flex items-center justify-center rounded bg-blue-600 px-3 py-2 text-white hover:bg-blue-700 disabled:opacity-50" onClick={createNotification} disabled={loading}>{loading ? 'Creating…' : 'Create'}</button>
          </div>
        </div>
        <div className="text-xs text-gray-500">
          The demo uses a fixed user id and polls every few seconds.
        </div>
      </div>
    </div>
  );
}

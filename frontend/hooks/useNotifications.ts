import useSWR, { useSWRConfig } from 'swr';
import { apiFetch } from '../lib/api';

export type NotificationItem = {
  id: string;
  user_id: string;
  title: string;
  body?: string | null;
  type?: string | null;
  data?: any;
  created_at: string;
  read_at?: string | null;
  dedupe_key?: string | null;
};

type ListResponse = {
  items: NotificationItem[];
  next_cursor?: string | null;
};

const KEY = '/v1/notifications?limit=50';

export function useNotifications() {
  const { mutate: globalMutate } = useSWRConfig();
  const swr = useSWR<ListResponse>(KEY, apiFetch, { refreshInterval: 10000 });

  const items = swr.data?.items ?? [];
  const unreadCount = items.filter(n => !n.read_at).length;

  async function refresh() {
    await swr.mutate();
  }

  async function markRead(id: string) {
    const prev = swr.data;
    if (prev) {
      const optimistic: ListResponse = {
        ...prev,
        items: prev.items.map(n => (n.id === id ? { ...n, read_at: new Date().toISOString() } : n)),
      };
      // Optimistically update without revalidation
      globalMutate(KEY, optimistic, false);
    }
    try {
      await apiFetch(`/v1/notifications/${id}/read`, { method: 'POST' });
    } finally {
      // Revalidate to ensure consistency
      swr.mutate();
    }
  }

  async function markAllRead() {
    const prev = swr.data;
    if (prev) {
      const now = new Date().toISOString();
      const optimistic: ListResponse = {
        ...prev,
        items: prev.items.map(n => (n.read_at ? n : { ...n, read_at: now })),
      };
      globalMutate(KEY, optimistic, false);
    }
    try {
      await apiFetch(`/v1/notifications/read_all`, { method: 'POST' });
    } finally {
      swr.mutate();
    }
  }

  return {
    ...swr,
    items,
    unreadCount,
    markRead,
    markAllRead,
    refresh,
    key: KEY,
  };
}

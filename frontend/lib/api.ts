function detectCodespacesBackendOrigin(): string | null {
  if (typeof window === 'undefined') return null;
  const { protocol, host } = window.location;
  // Match e.g. probable-telegram-...-3000.app.github.dev -> replace 3000 with 4000
  const m = host.match(/^(.*-)(\d+)(\.app\.github\.dev)$/);
  if (m) {
    return `${protocol}//${m[1]}4000${m[3]}`;
  }
  // Fallback: if localhost-style, swap port 3000->4000
  try {
    const url = new URL(window.location.href);
    if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') {
      url.port = '4000';
      return `${url.protocol}//${url.host}`;
    }
  } catch {}
  return null;
}

export function getApiBase(): string {
  const envUrl = process.env.NEXT_PUBLIC_API_URL;
  if (envUrl && envUrl.trim().length > 0) return envUrl;
  const detected = detectCodespacesBackendOrigin();
  if (detected) return detected;
  return 'http://localhost:4000';
}

export async function apiFetch(path: string, opts: RequestInit = {}) {
  // Use same-origin Next.js API proxy to avoid CORS/public-port issues in Codespaces
  const proxyPath = `/api/notify${path}`;
  const res = await fetch(proxyPath, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      'x-user-id': '11111111-1111-1111-1111-111111111111',
      ...(opts.headers || {})
    },
    cache: 'no-store'
  });
  if (!res.ok) {
    const ct = res.headers.get('content-type') || '';
    let message = `HTTP ${res.status}`;
    // Only include body when it's likely readable text/JSON; avoid dumping HTML error pages
    if (/json|text\/plain/i.test(ct)) {
      try {
        const text = await res.text();
        message = `${message}: ${text}`;
      } catch {}
    }
    throw new Error(message);
  }
  return res.json();
}

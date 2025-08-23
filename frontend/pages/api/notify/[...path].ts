import type { NextApiRequest, NextApiResponse } from 'next';

// Resolve backend URL for dev vs. containerized environments
// Use 127.0.0.1 in dev to avoid IPv6 (::1) localhost resolution issues
const defaultBackend = process.env.NODE_ENV === 'development' ? 'http://127.0.0.1:4000' : 'http://backend:4000';
const BACKEND_URL = process.env.BACKEND_URL || process.env.NEXT_PUBLIC_API_URL || defaultBackend;

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  try {
    const path = Array.isArray(req.query.path) ? '/' + req.query.path.join('/') : '/';
    const url = new URL(BACKEND_URL + path + (req.url?.includes('?') ? '?' + req.url?.split('?')[1] : ''));

    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (typeof v === 'string') headers[k] = v;
    }
    // ensure JSON content-type by default for POST/PUT/PATCH
    if (!headers['content-type']) headers['content-type'] = 'application/json';
    delete headers['host'];

    const init: RequestInit = {
      method: req.method,
      headers,
    };
    if (req.method && !['GET', 'HEAD'].includes(req.method)) {
      init.body = (req as any).body && typeof (req as any).body === 'string' ? (req as any).body : JSON.stringify((req as any).body || {});
    }

    const upstream = await fetch(url.toString(), init);
    const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
    res.status(upstream.status);
    res.setHeader('content-type', contentType);
    const buffer = Buffer.from(await upstream.arrayBuffer());
    res.send(buffer);
  } catch (e: any) {
    // surface some context in dev logs
    console.error('Proxy error ->', {
      target: BACKEND_URL,
      path: req.url,
      method: req.method,
      error: e?.message
    });
    res.status(502).json({ error: 'proxy_error', message: e?.message || 'failed to proxy' });
  }
}

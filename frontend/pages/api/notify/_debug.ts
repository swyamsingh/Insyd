import type { NextApiRequest, NextApiResponse } from 'next';

// Keep logic in sync with [...path].ts
const defaultBackend = process.env.NODE_ENV === 'development' ? 'http://127.0.0.1:4000' : 'http://backend:4000';
const BACKEND_URL = process.env.BACKEND_URL || process.env.NEXT_PUBLIC_API_URL || defaultBackend;

export default function handler(_req: NextApiRequest, res: NextApiResponse) {
  res.status(200).json({
    ok: true,
    backend_url: BACKEND_URL,
    node_env: process.env.NODE_ENV,
    has_public_api_url: Boolean(process.env.NEXT_PUBLIC_API_URL),
  });
}

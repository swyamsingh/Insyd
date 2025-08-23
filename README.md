# Insyd

Minimal notifications system scaffold

- Frontend: Next.js (pages router), SWR polling
- Backend: Node.js + Express + Postgres
- Infra: docker-compose with Postgres

Run locally

1. Build and start services
	- docker compose up --build
2. Visit frontend at http://localhost:3000
3. Backend API at http://localhost:4000 (requires x-user-id header)

Notes

- Database is ephemeral unless you keep the named volume.
- The frontend uses NEXT_PUBLIC_API_URL to talk to the backend.
	- Additionally, the frontend exposes a same-origin proxy at `/api/notify/*` that forwards to the backend inside Docker (`http://backend:4000`). This avoids CORS/domain issues in Codespaces.

Environment variables

- backend
	- PORT (default 4000)
	- DATABASE_URL (default postgres://postgres:postgres@db:5432/postgres)
	- LOG_LEVEL (info)
	- CORS_ORIGIN (default true)
- frontend
	- NEXT_PUBLIC_API_URL (default http://localhost:4000)

OpenAPI

- See `backend/openapi.yaml` for the API contract.

Seed data

- To seed sample notifications inside the running backend container:
	- docker compose exec backend node seed.js

---

## Deploy (fast path): Railway (API) + Neon (DB) + Vercel (Web)

1) Database (Neon)
- Create a Neon Postgres and copy the connection string (DATABASE_URL).
- Apply schema (backend auto-creates tables on first start).

2) Backend API (Railway)
- Create a Railway service from `backend/` (Dockerfile build is fine).
- Set env vars:
	- `DATABASE_URL` = your Neon connection string
	- `PORT` = 4000
	- `LOG_LEVEL` = info
	- `CORS_ORIGIN` = https://<your-vercel-domain>.vercel.app[,https://<another>.vercel.app]
- Health check: `/health`.
- Deploy and note the public URL, e.g. `https://insyd-api.up.railway.app`.

3) Frontend (Vercel)
- Import project and set root to `frontend/`.
- Set env var:
	- `BACKEND_URL` = `https://insyd-api.up.railway.app`
- Deploy; share the Vercel URL, e.g. `https://insyd.vercel.app`.

Notes
- The Next.js app calls a same-origin proxy (`/api/notify/*`) which forwards server-side to `BACKEND_URL` in production; no browser CORS needed.
- To allow multiple frontends, set `CORS_ORIGIN` as a comma-separated list.
- You do not need `NEXT_PUBLIC_API_URL` in production; the server proxy uses `BACKEND_URL`.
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
	- CORS_ORIGIN (default true) — set to your frontend origins in prod, e.g. `https://insyd.vercel.app[,https://staging-insyd.vercel.app]`
- frontend
	- NEXT_PUBLIC_API_URL (default http://localhost:4000 for dev only)
	- BACKEND_URL (prod only) — full origin of the backend, no trailing slash, e.g. `https://insyd-backend-xxxx.onrender.com`

OpenAPI

- See `backend/openapi.yaml` for the API contract.

Seed data

- To seed sample notifications inside the running backend container:
	- docker compose exec backend node seed.js

---

## Deploy (fast path): Render (API) + Neon (DB) + Vercel (Web)

1) Database (Neon)
- Create a Neon Postgres and copy the connection string (DATABASE_URL).
- Apply schema (backend auto-creates tables on first start).

2) Backend API (Render)
- Create a Render Web Service from this repo. It will auto-detect `render.yaml` (root) or you can choose:
	- Root directory: `backend`
	- Build: `npm ci`
	- Start: `node server.js`
- Set env vars:
	- `DATABASE_URL` = your Neon connection string
	- `PORT` = 4000
	- `LOG_LEVEL` = info
	- `CORS_ORIGIN` = https://<your-vercel-domain>.vercel.app[,https://<another>.vercel.app]
- Health check: `/health`.
- Deploy and note the public URL, e.g. `https://insyd-backend-xxxx.onrender.com`.

3) Frontend (Vercel)
- Import project and set root to `frontend/`.
- Set env var:
	- `BACKEND_URL` = `https://insyd-backend-xxxx.onrender.com`
- Deploy; share the Vercel URL, e.g. `https://insyd.vercel.app`.

Notes
- The Next.js app calls a same-origin proxy (`/api/notify/*`) which forwards server-side to `BACKEND_URL` in production; no browser CORS needed.
- To allow multiple frontends, set `CORS_ORIGIN` as a comma-separated list.
- You do not need `NEXT_PUBLIC_API_URL` in production; the server proxy uses `BACKEND_URL`.
- Tip: Render supports blueprint deploys via `render.yaml` (included). It pins rootDir to `backend` and sets health check.

---

## Deploy (alt): Render (API) + Neon (DB) + Vercel (Web)

1) Database (Neon)
- Create a Neon Postgres and copy the connection string (DATABASE_URL). Prefer the pooler URL with `sslmode=require`.
- Backend will auto-create schema on first start, or apply `db/init/001_notifications.sql` manually.

2) Backend API (Render)
- Connect repo on Render. It will detect `render.yaml` at root and set up the service with `rootDir: backend`.
- Set env:
	- `DATABASE_URL` = your Neon connection string (keep `sslmode=require`)
	- `PORT` = 4000
	- `LOG_LEVEL` = info
	- `CORS_ORIGIN` = `https://<your-vercel-domain>.vercel.app`[,comma-separated]
- Health check: `/health`
- Deploy and note backend URL, e.g. `https://insyd-backend-xxxx.onrender.com`.

3) Frontend (Vercel)
- Root = `frontend/`.
- Env:
	- `BACKEND_URL` = `https://insyd-backend-xxxx.onrender.com` (no trailing slash)
- Set in both Production (live) and Preview (pre-prod) scopes. Redeploy.

Order of operations: Database → Backend → Frontend.

---

## Troubleshooting

- HTTP 500 on frontend calls
	- Ensure Vercel has `BACKEND_URL` set (Production/Preview) and redeploy.
	- No trailing slash in `BACKEND_URL`.
	- Check proxy health: `GET https://<vercel-app>.vercel.app/api/notify/health`.
	- Backend direct health: `GET https://<backend>.onrender.com/health`.
	- CORS note: CORS does not affect the proxy path (server-side). It only matters for direct browser calls to the backend.

- Backend fails to start on Render
	- Verify `DATABASE_URL` is your Neon URL (not a placeholder like `postgresql` host) and includes `sslmode=require`.
	- Rotate DB credentials if leaked; use strong password.

- Massive pending changes in Git
	- `.gitignore` and `.gitattributes` are included to ignore build artifacts and normalize line endings. If noisy diffs persist, run `git rm -r --cached` on tracked build folders.
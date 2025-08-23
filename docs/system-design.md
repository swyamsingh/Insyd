# Insyd Notifications System Design

## 1) Project Context

- Objective: Insyd notification system for 100 DAUs scaling to 1M DAUs.
- Current status: Functional MVP with in-app notifications, polling UI, CRUD-lite API, and Postgres storage.
- Non-goals (MVP): No real auth, no multi-channel delivery, no global multi-region, no background workers.

## 2) Architecture Overview

High-level components and interactions:

```
+-----------+        same-origin proxy        +-----------------------+      SQL (TCP)       +-------------+
|  Browser  |  /api/notify/* (Next.js API) -> |  Backend API (Express)|  ->  PostgreSQL  ->  |  Storage    |
|  (Next.js)| ------------------------------> |  /v1/* endpoints       |                     |  (Postgres)  |
+-----------+                                 +-----------------------+                     +-------------+
     ^                                                |
     |                                                | logs/metrics
     |                                                v
     |                                         +----------------+
     |                                         | Observability  |
     |                                         | (logs today)   |
     |                                         +----------------+

Social events (POC additions):
- POST /v1/social/follow (A follows B) → notify B ("New follower").
- POST /v1/content (author creates a post) → fan-out notifications to the author’s followers.
- POST /v1/content/:id/like (actor likes content) → notify author; relationship classified as following/follower/organic.

Future (dashed):
  Browser  <---- SSE/WebSocket ----  Realtime Gateway  ---->  Backend API
                                        |
                                        +---- Queue/Workers (email/SMS/push)
                                        |
                                        +---- Cache (Redis)
```

## 3) Components

- Frontend (Next.js)
  - Pages router, SWR-based polling for notifications and unread counts.
  - Same-origin API proxy at `pages/api/notify/[...path].ts` forwards to backend.
  - Config via `NEXT_PUBLIC_API_URL` and `BACKEND_URL` (for container envs).

- Backend API (Node.js + Express)
  - Endpoints: `/`, `/openapi`, `/health`, `/v1/notifications` (GET/POST), `/v1/notifications/:id/read` (POST), `/v1/notifications/read_all` (POST).
  - Validation: Zod; Logging: pino/pino-http; CORS configurable via `CORS_ORIGIN`.
  - Simple auth placeholder: `x-user-id` header populates `req.userId`.

- Database (PostgreSQL)
  - Table `notifications` with fields: `id`, `user_id`, `title`, `body`, `type`, `data` (JSONB), `channel`, `priority`, `read_at`, `created_at`, `dedupe_key`, `tenant_id`.
  - Indexes:
    - Hot-path read: `(user_id, created_at DESC, id DESC)`.
    - Dedupe: partial unique `(user_id, dedupe_key) WHERE dedupe_key IS NOT NULL`.
    - Unread filter: partial index on `user_id WHERE read_at IS NULL`.

- API Contract & Tooling
  - `backend/openapi.yaml` publishes API contract (served at `/openapi`).
  - `backend/seed.js` seeds demo data.

- Infra
  - Dockerfiles for backend/frontend; `docker-compose.yml` for local dev with Postgres.
  - Dev runs: Postgres in Docker; backend (port 4000) and Next.js (port 3000) run locally.

- Observability
  - Structured logs (pino) with request context.
  - Future: metrics (Prometheus + exporters), tracing (OpenTelemetry), centralized log shipping.

- Optional/Future Services
  - Queue + Workers (Kafka/RabbitMQ/SQS) for multi-channel outbound delivery with retries and DLQ.
  - Cache (Redis) for recent per-user feed windows and rate limiting.
  - Realtime (SSE/WebSockets) for push updates.

## 4) Data Model

- Table: `notifications`
  - Primary key: `id` (UUID); `created_at` default `NOW()`.
  - Ownership: `user_id` (UUID). Tenant-aware via optional `tenant_id`.
  - Dedupe: `dedupe_key` optional; when set, UPSERT on `(user_id, dedupe_key)` updates existing record.
  - Read tracking: `read_at` nullable.
  - Query strategy: order by `(created_at DESC, id DESC)`; cursor uses `created_at|id` to avoid OFFSET.

## 5) API Surface

- Auth placeholder: `x-user-id: <uuid>` header on all user-scoped endpoints.
- Endpoints (subset):
  - `GET /health` → `{ ok: true }`.
  - `GET /v1/notifications?limit=&cursor=` → `{ items, next_cursor }`.
  - `POST /v1/notifications` → create/UPSERT notification; returns created/updated row.
  - `POST /v1/notifications/:id/read` → set `read_at` if owned by user.
  - `POST /v1/notifications/read_all` → mark all for user as read.
  - `GET /openapi` → OpenAPI YAML.

## 6) Execution Flows

### A) Create Notification (admin/server → user)
1. Client or service POSTs to `/v1/notifications` with `user_id`, `title`, optional `dedupe_key`.
2. Backend validates (Zod) and executes UPSERT:
   - `ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO UPDATE ...`.
3. Row returned; logs emitted; 201 on create or 200-like semantics via 201 with updated row.

### B) Retrieve Feed (browser)
1. Browser calls Next.js proxy `/api/notify/v1/notifications?limit=...` with `x-user-id`.
2. Proxy forwards to backend; backend queries index `(user_id, created_at, id)` with limit+1.
3. Response includes items and `next_cursor` for subsequent page.

### C) Mark-as-Read (single/all)
1. Browser POSTs to `/api/notify/v1/notifications/:id/read` or `/api/notify/v1/notifications/read_all`.
2. Backend updates rows with `read_at = NOW()` scoped to `user_id`.
3. UI revalidates SWR keys; unread count and list refresh.

### D) Future: Outbound Channels
1. Create triggers enqueue event `{ user_id, payload }` to Kafka/SQS.
2. Workers consume; deliver via SES/Twilio/FCM; update delivery status; retry with backoff; DLQ on exhaust.

## 7) Scaling Strategy (100 DAUs → 1M DAUs)

- 100 DAUs
  - Single region Postgres; 1–2 API replicas; SWR polling at 15–30s; no cache.
- 10k DAUs
  - Add PgBouncer; 4–6 API replicas; Redis cache for hot-user feeds; queue + worker for channels.
- 100k DAUs
  - Partition notifications (time or hash by `user_id`); read replicas for GETs; move to SSE/WebSockets.
- 1M DAUs
  - Shard or adopt distributed SQL (e.g., CockroachDB); global edge for realtime; Kafka backbone; ML-based ranking.

## 8) Performance & SLOs

- Latency targets (in-region): list/mark-read p50 < 50ms, p95 < 150ms.
- Throughput: stateless API; DB is primary bottleneck. Cursor pagination avoids heavy OFFSET scans.
- Resource: keep rows small; offload large bodies to object storage via URLs in `data`.
- Fault tolerance: UPSERT dedupe avoids duplicates; idempotent create can be enhanced with `idempotency_key` header.
- Backpressure: queues for non-critical delivery; per-user/tenant rate limits to protect downstreams.

## 9) Security, Tenancy, Compliance

- Authentication/Authorization: placeholder `x-user-id`; integrate OIDC/JWT for prod.
- Multi-tenancy: `tenant_id` column reserved; add RLS or scoped queries with strict tests.
- PII/Retention: add TTL/archive policies; encryption at rest (DB) and in-transit (TLS).

## 10) Limitations & Trade-offs

- Polling inefficiency at scale; realtime recommended beyond 10k–100k DAUs.
- Single-region assumptions; multi-region needs data topology and consistency decisions.
- No native idempotency key today (beyond dedupe); add for create robustness.
- Delivery channels not implemented; require queue + provider integrations and DLQ.
- No tests/SLIs/alerts in repo; add CI, synthetic checks, budgets.

## 11) Operations & Runbook (dev)

- Ports: frontend 3000 (Next.js), backend 4000 (Express), Postgres 5432 (Docker).
- Env: `.env` files per service; `DATABASE_URL` points to localhost Postgres in dev.
- Start dev: DB via Docker; run backend and frontend locally; Next.js proxy hides cross-origin.

## 12) Appendix

- OpenAPI served at `/openapi` (backend). Source: `backend/openapi.yaml`.
- Seed script: `backend/seed.js` (uses `SEED_USER_ID`).

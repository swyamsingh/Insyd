require('dotenv').config();
const express = require('express');
const cors = require('cors');
const pino = require('pino');
const pinoHttp = require('pino-http');
const { Pool } = require('pg');
const { z } = require('zod');
// deploy-trigger: 2025-08-23 (no-op change)

// --- config ---
const PORT = process.env.PORT || 4000;
const DATABASE_URL = process.env.DATABASE_URL || 'postgres://postgres:postgres@db:5432/postgres';
const logger = pino({ level: process.env.LOG_LEVEL || 'info' });

// --- db: [TOOLS] db.read, db.write ---
const pool = new Pool({ connectionString: DATABASE_URL, max: 10, idleTimeoutMillis: 30000 });
const db = {
  read: (text, params) => pool.query(text, params),
  write: (text, params) => pool.query(text, params)
};

// --- bootstrap migrations (simple) ---
async function ensureSchema() {
  await db.write(
    `CREATE EXTENSION IF NOT EXISTS pgcrypto;`
  );
  await db.write(
    `CREATE TABLE IF NOT EXISTS notifications (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL,
      title text NOT NULL CHECK (char_length(title) <= 200),
      body text,
      type text NOT NULL CHECK (type IN ('system','reminder','message','promo')),
      data jsonb NOT NULL DEFAULT '{}'::jsonb,
      channel text NOT NULL DEFAULT 'in_app' CHECK (channel IN ('in_app','email','sms','push')),
      priority smallint NOT NULL DEFAULT 3 CHECK (priority BETWEEN 1 AND 5),
      read_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      dedupe_key text,
      tenant_id uuid
    );`
  );
  // In case an older schema created a DEFERRABLE unique constraint, drop it
  await db.write(`DO $$ BEGIN
    IF EXISTS (
      SELECT 1 FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      WHERE t.relname = 'notifications' AND c.conname = 'notifications_dedupe'
    ) THEN
      ALTER TABLE notifications DROP CONSTRAINT notifications_dedupe;
    END IF;
  END $$;`);
  // Create a partial unique index to support ON CONFLICT (..) WHERE dedupe_key IS NOT NULL
  await db.write(`CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_user_dedupe
                  ON notifications (user_id, dedupe_key)
                  WHERE dedupe_key IS NOT NULL;`);
  await db.write(`CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications (user_id, created_at DESC, id DESC);`);
  await db.write(`CREATE INDEX IF NOT EXISTS idx_notifications_user_unread ON notifications (user_id) WHERE read_at IS NULL;`);
  await db.write(`CREATE INDEX IF NOT EXISTS idx_notifications_dedupe ON notifications (dedupe_key) WHERE dedupe_key IS NOT NULL;`);
}

// --- api: [TOOLS] api.register ---
function createApp() {
  const app = express();
  const corsEnv = process.env.CORS_ORIGIN;
  const corsOrigin = corsEnv === '*' || !corsEnv
    ? true
    : function (origin, callback) {
        if (!origin) return callback(null, true);
        const allowed = corsEnv.split(',').map(s => s.trim());
        if (allowed.includes(origin)) return callback(null, true);
        // support app.github.dev wildcard
        if (/\.app\.github\.dev$/.test(origin) && allowed.some(a => a.endsWith('.app.github.dev'))) {
          return callback(null, true);
        }
        callback(new Error('Not allowed by CORS'));
      };
  app.use(cors({ origin: corsOrigin, credentials: true }));
  app.use(express.json());
  app.use(pinoHttp({ logger }));

  // simple auth: x-user-id
  app.use((req, _res, next) => {
    req.userId = req.headers['x-user-id'] || null;
    next();
  });

  const isUuid = (s) => typeof s === 'string' && /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(s);

  function apiRegister(method, path, handlers) {
    const h = Array.isArray(handlers) ? handlers : [handlers];
    app[method](path, ...h);
  }

  // root: helpful message
  apiRegister('get', '/', (_req, res) =>
    res.json({
      service: 'insyd-notifications-backend',
      status: 'ok',
      docs: '/health, /v1/notifications',
      openapi: '/openapi',
    })
  );

  // health
  apiRegister('get', '/health', (_req, res) => res.json({ ok: true }));

  // serve openapi yaml (read-only convenience)
  apiRegister('get', '/openapi', (_req, res) => {
    res.type('text/yaml');
    res.send(require('fs').readFileSync(require('path').join(__dirname, 'openapi.yaml'), 'utf8'));
  });

  // validation schemas
  const createSchema = z.object({
    user_id: z.string().uuid(),
    title: z.string().min(1).max(200),
    body: z.string().max(2000).optional(),
    type: z.enum(['system','reminder','message','promo']).default('system'),
    data: z.record(z.any()).optional(),
    channel: z.enum(['in_app','email','sms','push']).default('in_app'),
    priority: z.number().int().min(1).max(5).default(3),
    dedupe_key: z.string().max(200).optional(),
    tenant_id: z.string().uuid().optional()
  });

  // list notifications (cursor pagination)
  apiRegister('get', '/v1/notifications', async (req, res) => {
    try {
  if (!req.userId) return res.status(401).json({ error: 'unauthorized' });
  if (!isUuid(req.userId)) return res.status(400).json({ error: 'invalid_user_id' });
      const limit = Math.min(parseInt(req.query.limit) || 20, 100);
  const cursor = req.query.cursor || null; // format: created_at_iso|id_uuid
      let where = 'user_id = $1';
      const params = [req.userId, limit + 1];
      if (cursor) {
        const [createdAt, id] = String(cursor).split('|');
        const t = new Date(createdAt);
        const validDate = !isNaN(t.getTime());
        const validId = /^[0-9a-fA-F-]{36}$/.test(id || '');
        if (validDate && validId) {
          where += ' AND (created_at, id) < ($3::timestamptz, $4::uuid)';
          params.push(t.toISOString(), id);
        }
      }
      const q = `SELECT id, user_id, title, body, type, data, channel, priority, read_at, created_at
                 FROM notifications
                 WHERE ${where}
                 ORDER BY created_at DESC, id DESC
                 LIMIT $2`;
      const { rows } = await db.read(q, params);
      const hasMore = rows.length > limit;
      const items = hasMore ? rows.slice(0, limit) : rows;
      const last = items[items.length - 1];
      const nextCursor = hasMore && last ? `${last.created_at.toISOString()}|${last.id}` : null;
      res.json({ items, next_cursor: nextCursor });
    } catch (e) {
      req.log?.error?.(e) || logger.error(e);
      res.status(500).json({ error: 'internal_error' });
    }
  });

  // create notification (server-side/admin usage)
  apiRegister('post', '/v1/notifications', async (req, res) => {
    try {
      const parsed = createSchema.parse(req.body || {});
      const q = `INSERT INTO notifications (user_id, title, body, type, data, channel, priority, dedupe_key, tenant_id)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
                 ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO UPDATE
                 SET title = EXCLUDED.title, body = EXCLUDED.body, type = EXCLUDED.type, data = EXCLUDED.data, channel = EXCLUDED.channel, priority = EXCLUDED.priority
                 RETURNING *`;
      const { rows } = await db.write(q, [
        parsed.user_id,
        parsed.title,
        parsed.body || null,
        parsed.type,
        parsed.data || {},
        parsed.channel,
        parsed.priority,
        parsed.dedupe_key || null,
        parsed.tenant_id || null
      ]);
      res.status(201).json(rows[0]);
    } catch (e) {
      req.log?.error?.(e) || logger.error(e);
      const status = e.name === 'ZodError' ? 400 : 500;
      res.status(status).json({ error: e.message || 'internal_error' });
    }
  });

  // mark one as read (user-owned)
  apiRegister('post', '/v1/notifications/:id/read', async (req, res) => {
    try {
  if (!req.userId) return res.status(401).json({ error: 'unauthorized' });
  if (!isUuid(req.userId)) return res.status(400).json({ error: 'invalid_user_id' });
      const { id } = req.params;
      const { rowCount, rows } = await db.write(
        'UPDATE notifications SET read_at = NOW() WHERE id = $1 AND user_id = $2 AND read_at IS NULL RETURNING *',
        [id, req.userId]
      );
      if (!rowCount) return res.status(404).json({ error: 'not_found' });
      res.json(rows[0]);
    } catch (e) {
      req.log?.error?.(e) || logger.error(e);
      res.status(500).json({ error: 'internal_error' });
    }
  });

  // mark all read
  apiRegister('post', '/v1/notifications/read_all', async (req, res) => {
    try {
  if (!req.userId) return res.status(401).json({ error: 'unauthorized' });
  if (!isUuid(req.userId)) return res.status(400).json({ error: 'invalid_user_id' });
      const { rowCount } = await db.write(
        'UPDATE notifications SET read_at = NOW() WHERE user_id = $1 AND read_at IS NULL',
        [req.userId]
      );
      res.json({ updated: rowCount });
    } catch (e) {
      req.log?.error?.(e) || logger.error(e);
      res.status(500).json({ error: 'internal_error' });
    }
  });

  return app;
}

(async () => {
  try {
    await ensureSchema();
    createApp().listen(PORT, () => {
      logger.info({ port: PORT }, 'notifications backend listening');
    });
  } catch (e) {
    logger.error(e, 'failed to start');
    process.exit(1);
  }
})();

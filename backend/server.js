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

  // Social graph: follows (follower -> followee)
  await db.write(
    `CREATE TABLE IF NOT EXISTS follows (
      follower_id uuid NOT NULL,
      followee_id uuid NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (follower_id, followee_id)
    );`
  );
  await db.write(`CREATE INDEX IF NOT EXISTS idx_follows_followee ON follows (followee_id);`);

  // Minimal content table for demo events
  await db.write(
    `CREATE TABLE IF NOT EXISTS content (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      author_id uuid NOT NULL,
      title text NOT NULL CHECK (char_length(title) <= 200),
      created_at timestamptz NOT NULL DEFAULT now()
    );`
  );
  await db.write(`CREATE INDEX IF NOT EXISTS idx_content_author ON content (author_id, created_at DESC);`);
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

  // --- Social schemas ---
  const followSchema = z.object({
    follower_id: z.string().uuid(),
    followee_id: z.string().uuid()
  }).refine(v => v.follower_id !== v.followee_id, { message: 'cannot_follow_self' });

  const contentSchema = z.object({
    author_id: z.string().uuid(),
    title: z.string().min(1).max(200)
  });

  const likeSchema = z.object({
    actor_id: z.string().uuid()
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

  // --- Social: follow ---
  apiRegister('post', '/v1/social/follow', async (req, res) => {
    try {
      const parsed = followSchema.parse(req.body || {});
      // Insert follow relation idempotently
      await db.write(
        `INSERT INTO follows (follower_id, followee_id)
         VALUES ($1, $2)
         ON CONFLICT (follower_id, followee_id) DO NOTHING`,
        [parsed.follower_id, parsed.followee_id]
      );
      // Notify followee about new follower (idempotent via dedupe_key)
      const dedupe = `follow:${parsed.follower_id}->${parsed.followee_id}`;
      await db.write(
        `INSERT INTO notifications (user_id, title, body, type, data, channel, priority, dedupe_key)
         VALUES ($1, $2, $3, $4, $5::jsonb, 'in_app', 3, $6)
         ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO UPDATE
         SET title = EXCLUDED.title, body = EXCLUDED.body, data = EXCLUDED.data`,
        [
          parsed.followee_id,
          'New follower',
          `User ${parsed.follower_id} followed you`,
          'system',
          JSON.stringify({ event: 'follow', follower_id: parsed.follower_id }),
          dedupe
        ]
      );
      res.status(201).json({ ok: true });
    } catch (e) {
      req.log?.error?.(e) || logger.error(e);
      const status = e.name === 'ZodError' ? 400 : 500;
      res.status(status).json({ error: e.message || 'internal_error' });
    }
  });

  // --- Social: create content and fan-out to followers ---
  apiRegister('post', '/v1/content', async (req, res) => {
    try {
      const parsed = contentSchema.parse(req.body || {});
      const { rows: contentRows } = await db.write(
        `INSERT INTO content (author_id, title)
         VALUES ($1, $2)
         RETURNING id, author_id, title, created_at`,
        [parsed.author_id, parsed.title]
      );
      const content = contentRows[0];
      // Fan-out notifications to followers of author
      await db.write(
        `INSERT INTO notifications (user_id, title, body, type, data, channel, priority, dedupe_key)
         SELECT f.follower_id,
                'New post from ' || $1::text,
                $2::text,
                'system',
                jsonb_build_object('event','new_post','author_id',$1,'content_id',$3),
                'in_app',
                3,
                'new_post:' || $1::text || ':' || $3::text
         FROM follows f
         WHERE f.followee_id = $1
         ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`,
        [content.author_id, content.title, content.id]
      );
      res.status(201).json(content);
    } catch (e) {
      req.log?.error?.(e) || logger.error(e);
      const status = e.name === 'ZodError' ? 400 : 500;
      res.status(status).json({ error: e.message || 'internal_error' });
    }
  });

  // --- Social: like content (classify relationship and notify author) ---
  apiRegister('post', '/v1/content/:id/like', async (req, res) => {
    try {
      const contentId = req.params.id;
      const parsed = likeSchema.parse(req.body || {});
      // Fetch content
      const { rows: crows } = await db.read('SELECT id, author_id, title FROM content WHERE id = $1', [contentId]);
      if (crows.length === 0) return res.status(404).json({ error: 'content_not_found' });
      const content = crows[0];
      if (content.author_id === parsed.actor_id) return res.status(400).json({ error: 'cannot_like_own_content' });
      // Relationship classification
      const { rows: rel } = await db.read(
        `SELECT
           EXISTS (SELECT 1 FROM follows WHERE follower_id = $1 AND followee_id = $2) AS actor_follows_author,
           EXISTS (SELECT 1 FROM follows WHERE follower_id = $2 AND followee_id = $1) AS author_follows_actor`,
        [parsed.actor_id, content.author_id]
      );
      const r = rel[0];
      let relationship = 'organic';
      if (r.actor_follows_author) relationship = 'following'; // actor is following the author
      else if (r.author_follows_actor) relationship = 'follower'; // author follows the actor
      const dedupe = `like:${content.id}:${parsed.actor_id}`;
      await db.write(
        `INSERT INTO notifications (user_id, title, body, type, data, channel, priority, dedupe_key)
         VALUES ($1, $2, $3, 'system', $4::jsonb, 'in_app', 3, $5)
         ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`,
        [
          content.author_id,
          'New like on your post',
          `User ${parsed.actor_id} liked "${content.title}"`,
          JSON.stringify({ event: 'like', actor_id: parsed.actor_id, content_id: content.id, relationship }),
          dedupe
        ]
      );
      res.status(201).json({ ok: true, relationship });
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

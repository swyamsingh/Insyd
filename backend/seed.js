require('dotenv').config();
const { Pool } = require('pg');

(async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/postgres' });
  const userId = process.env.SEED_USER_ID || '11111111-1111-1111-1111-111111111111';
  const items = [
    { title: 'Welcome to Insyd', body: 'Thanks for trying notifications!', type: 'system' },
    { title: 'Reminder', body: 'Daily summary is ready.', type: 'reminder' },
    { title: 'Message', body: 'You have a new message.', type: 'message' }
  ];
  for (const it of items) {
    await pool.query(
      `INSERT INTO notifications (user_id, title, body, type) VALUES ($1,$2,$3,$4)`,
      [userId, it.title, it.body, it.type]
    );
  }
  console.log('Seeded notifications for', userId);
  await pool.end();
})();

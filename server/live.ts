import { createHash } from 'node:crypto';
import { neon } from '@neondatabase/serverless';
import { createLeaderboard } from './leaderboard.js';

let live: ReturnType<typeof createLeaderboard> | null = null;

/** The real leaderboard, on Neon. Vercel provides DATABASE_URL. */
export function leaderboard() {
  if (live) return live;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  const sql = neon(url);
  live = createLeaderboard({
    query: (text, params) => sql.query(text, params),
    // Derived from the database password, so there is no second secret to manage.
    secret: createHash('sha256').update(`2048 tickets ${url}`).digest('hex'),
  });
  return live;
}

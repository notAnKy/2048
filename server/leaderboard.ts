import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { canMove, replay } from '../src/engine.js';
import { checkName, isClean } from './names.js';

/**
 * The leaderboard server. It never trusts a score sent by a browser:
 *
 * 1. `start` hands out a random seed inside a signed ticket.
 * 2. The browser plays and sends back the ticket and its list of moves.
 * 3. `save` replays those moves and stores the score it worked out itself.
 */

export type Row = Record<string, unknown>;
export type Query = (text: string, params?: unknown[]) => Promise<Row[]>;

export interface Backend {
  query: Query;
  /** Signs tickets. Anyone who knows it could choose their own seed. */
  secret: string;
}

const MAX_MOVES = 50_000;
/** Faster than any pair of hands can keep up for a whole game. */
const MIN_MS_PER_MOVE = 40;

const SCHEMA = [
  `create table if not exists scores (
    game_id uuid primary key,
    name text not null,
    score integer not null,
    tile integer not null,
    moves integer not null,
    created_at timestamptz not null default now()
  )`,
  `create index if not exists scores_best_by_name on scores (lower(name), score desc, created_at)`,
];

/** Each name appears once, with its best score. */
const TOP = `
  select name, score, tile from (
    select distinct on (lower(name)) name, score, tile, created_at
    from scores
    order by lower(name), score desc, created_at
  ) best
  order by score desc, created_at
  limit 50`;

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });

const refuse = (status: number, error: string) => json({ error }, status);

interface Ticket {
  id: string;
  seed: number;
  startedAt: number;
}

export function createLeaderboard({ query, secret }: Backend) {
  const sign = (text: string) => createHmac('sha256', secret).update(text).digest('base64url');

  function readTicket(token: string): Ticket | null {
    const [id, seed, startedAt, signature, ...rest] = token.split('~');
    if (!id || !seed || !startedAt || !signature || rest.length) return null;
    const expected = Buffer.from(sign(`${id}~${seed}~${startedAt}`));
    const given = Buffer.from(signature);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
    return { id, seed: Number(seed), startedAt: Number(startedAt) };
  }

  /** The public list. Names are checked again here, so a word added to the filter later hides old rows. */
  const topScores = async () => (await query(TOP)).filter((row) => isClean(String(row.name)));

  let ready: Promise<void> | null = null;

  /** Creates the table the first time it is needed. */
  function prepare(): Promise<void> {
    ready ??= (async () => {
      for (const statement of SCHEMA) await query(statement);
    })().catch((error) => {
      ready = null; // try again on the next request
      throw error;
    });
    return ready;
  }

  /** Runs a handler and hides database errors from players. */
  async function guard(handler: () => Promise<Response>): Promise<Response> {
    try {
      return await handler();
    } catch (error) {
      console.error(error);
      return refuse(500, 'The leaderboard is not available right now. Try again in a moment.');
    }
  }

  return {
    async start(): Promise<Response> {
      const seed = randomInt(-(2 ** 31), 2 ** 31);
      const ticket = `${randomUUID()}~${seed}~${Date.now()}`;
      return json({ seed, token: `${ticket}~${sign(ticket)}` });
    },

    top: () =>
      guard(async () => {
        await prepare();
        // Vercel may reuse this answer for a few seconds, which lets the database sleep.
        return json({ scores: await topScores() }, 200, {
          'Cache-Control': 'public, max-age=0, s-maxage=10, stale-while-revalidate=30',
        });
      }),

    save: (request: Request) =>
      guard(async () => {
        const body = (await request.json().catch(() => null)) as Row | null;
        const { token, moves, name: typedName } = body ?? {};
        if (typeof token !== 'string' || typeof moves !== 'string' || typeof typedName !== 'string') {
          return refuse(400, 'Something is missing from this score.');
        }

        const { name, error } = checkName(typedName);
        if (error !== undefined) return refuse(400, error);

        const ticket = readTicket(token);
        if (!ticket || moves.length > MAX_MOVES) return refuse(422, 'This game could not be checked.');
        if (Date.now() - ticket.startedAt < moves.length * MIN_MS_PER_MOVE) {
          return refuse(422, 'This game was played too fast to count.');
        }
        const game = replay(ticket.seed, moves);
        if (!game) return refuse(422, 'This game could not be checked.');
        if (canMove(game.tiles)) return refuse(422, 'Finish the game before saving your score.');

        const tile = Math.max(...game.tiles.map((t) => t.value));
        await prepare();
        // A game counts once. Sending it again, after a lost connection, is harmless.
        await query(
          `insert into scores (game_id, name, score, tile, moves) values ($1, $2, $3, $4, $5)
           on conflict (game_id) do nothing`,
          [ticket.id, name, game.score, tile, moves.length],
        );
        const [place] = await query(
          `with mine as (
             select name, (select max(score) from scores where lower(name) = lower(s.name)) as best
             from scores s where game_id = $1
           )
           select mine.name, mine.best, (
             select count(distinct lower(name)) + 1 from scores where score > mine.best
           )::int as rank
           from mine`,
          [ticket.id],
        );
        return json({ ...place, scores: await topScores() });
      }),
  };
}

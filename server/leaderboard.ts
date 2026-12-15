import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { canMove, replay } from '../src/engine.js';
import { createLimiter, networkOf } from './limiter.js';
import { checkName, isClean, nameKey } from './names.js';
import { checkPace } from './pace.js';
import { createPlayers, PLAYERS_SCHEMA } from './players.js';

/**
 * The leaderboard server. It never trusts a score sent by a browser:
 *
 * 1. `start` hands out a random seed inside a signed ticket.
 * 2. The browser plays and sends back the ticket and its list of moves.
 * 3. `save` replays those moves and stores the score it worked out itself.
 *
 * There are no accounts; players.ts explains how names work instead.
 */

export type Row = Record<string, unknown>;
export type Query = (text: string, params?: unknown[]) => Promise<Row[]>;

export interface Backend {
  query: Query;
  /** Signs tickets. Anyone who knows it could choose their own seed. */
  secret: string;
}

const MAX_MOVES = 50_000;
const MAX_BODY = 500_000;
const PLAYER_KEY = /^[0-9a-f]{64}$/;

// Limits per network address. Generous, because a school or a whole mobile
// network can share one address.
const STARTS_PER_MINUTE = 30;
const SAVES_PER_MINUTE = 20;
const READS_PER_MINUTE = 60;
const PROFILE_PER_MINUTE = 20;
const CODES_PER_MINUTE = 5;
const SAVED_PER_HOUR = 60;

/** Safe to run any number of times, also by several servers at once. Upgrades older versions of the tables. */
const SCHEMA = `do $$ begin
  perform pg_advisory_xact_lock(2048);
  create table if not exists scores (
    game_id uuid primary key,
    name text not null,
    score integer not null,
    tile integer not null,
    moves integer not null,
    created_at timestamptz not null default now()
  );
  alter table scores add column if not exists name_key text;
  drop index if exists scores_best_by_name;
  create index if not exists scores_by_player on scores (name_key, score desc, created_at);
  create index if not exists scores_by_date on scores (created_at);
  ${PLAYERS_SCHEMA}
  create table if not exists saves_per_hour (
    address text not null,
    hour bigint not null,
    hits integer not null,
    primary key (address, hour)
  );
end $$`;

/** Each player appears once, with their best score since $1. */
const TOP = `
  select name, score, tile from (
    select distinct on (name_key) name, score, tile, created_at
    from scores
    where created_at >= $1::timestamptz
    order by name_key, score desc, created_at
  ) best
  order by score desc, created_at
  limit 50`;

/** A player's best score since $2, and where that puts them. */
const PLACE = `
  with mine as (
    select max(score) as best from scores where name_key = $1 and created_at >= $2::timestamptz
  )
  select mine.best, (
    select count(distinct name_key) + 1 from scores
    where score > mine.best and created_at >= $2::timestamptz
  )::int as rank
  from mine where mine.best is not null`;

const ALWAYS = '-infinity';

/** Months follow UTC, so everyone's race starts at the same moment. */
function monthStart(): string {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });

const refuse = (status: number, error: string) => json({ error }, status);
const slowDown = () => refuse(429, 'Too many requests. Wait a minute and try again.');

/** Browsers say when a request was made by another website's page. */
const fromElsewhere = (request: Request) =>
  !['same-origin', 'none', null].includes(request.headers.get('sec-fetch-site'));

/** Reads a JSON object, or null if it is broken or far bigger than any real game. */
async function readBody(request: Request): Promise<Row | null> {
  if (Number(request.headers.get('content-length')) > MAX_BODY) return null;
  const text = await request.text();
  if (text.length > MAX_BODY) return null;
  try {
    const body: unknown = JSON.parse(text);
    return typeof body === 'object' ? (body as Row | null) : null;
  } catch {
    return null;
  }
}

interface Ticket {
  id: string;
  seed: number;
  startedAt: number;
}

export function createLeaderboard({ query, secret }: Backend) {
  const sign = (text: string) => createHmac('sha256', secret).update(text).digest('base64url');
  const withinLimit = createLimiter();
  const players = createPlayers(query);

  /** Vercel sets this header itself, so visitors cannot fake it. */
  const addressOf = (request: Request) => request.headers.get('x-real-ip') ?? 'unknown';

  function readTicket(token: string): Ticket | null {
    const [id, seed, startedAt, signature, ...rest] = token.split('~');
    if (!id || !seed || !startedAt || !signature || rest.length) return null;
    const expected = Buffer.from(sign(`${id}~${seed}~${startedAt}`));
    const given = Buffer.from(signature);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
    return { id, seed: Number(seed), startedAt: Number(startedAt) };
  }

  async function setUp(): Promise<void> {
    await query(SCHEMA);
    // Scores saved before names had keys.
    for (const row of await query('select game_id, name from scores where name_key is null')) {
      await query('update scores set name_key = $2 where game_id = $1', [row.game_id, nameKey(String(row.name))]);
    }
    await players.forget();
  }

  let ready: Promise<void> | null = null;

  /** Prepares the tables the first time they are needed. */
  function prepare(): Promise<void> {
    // Two servers setting up at once can trip over each other; the second try then finds it done.
    ready ??= setUp()
      .catch(setUp)
      .catch((error) => {
        ready = null; // try again on the next request
        throw error;
      });
    return ready;
  }

  /** Names are checked again here, so a word added to the filter later hides old rows. */
  const topSince = async (since: string) =>
    (await query(TOP, [since])).filter((row) => isClean(String(row.name)));

  async function boards() {
    const [month, all] = await Promise.all([topSince(monthStart()), topSince(ALWAYS)]);
    return { month, all };
  }

  async function placement(name: string, key: string) {
    const [[month], [all]] = await Promise.all([query(PLACE, [key, monthStart()]), query(PLACE, [key, ALWAYS])]);
    return { name, month: month ?? null, all };
  }

  /** Counts saved scores per address. Addresses are stored scrambled and only for an hour or two. */
  async function withinHourlyLimit(address: string): Promise<boolean> {
    const hour = Math.floor(Date.now() / 3_600_000);
    const [row] = await query(
      `insert into saves_per_hour (address, hour, hits) values ($1, $2, 1)
       on conflict (address, hour) do update set hits = saves_per_hour.hits + 1
       returning hits`,
      [sign(`address ${networkOf(address)}`), hour],
    );
    if (row?.hits === 1) await query('delete from saves_per_hour where hour < $1', [hour - 1]);
    return Number(row?.hits) <= SAVED_PER_HOUR;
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
    async start(request: Request): Promise<Response> {
      if (fromElsewhere(request)) return refuse(403, 'Play on the game’s own site.');
      if (!withinLimit(addressOf(request), 'start', STARTS_PER_MINUTE)) return slowDown();
      // A returning player says hello about once a day. The game starts even if this fails.
      const { player } = (await readBody(request)) ?? {};
      if (typeof player === 'string' && PLAYER_KEY.test(player)) {
        await prepare()
          .then(() => players.markSeen(player))
          .catch(console.error);
      }
      const seed = randomInt(-(2 ** 31), 2 ** 31);
      const ticket = `${randomUUID()}~${seed}~${Date.now()}`;
      return json({ seed, token: `${ticket}~${sign(ticket)}` });
    },

    top: (request: Request) =>
      guard(async () => {
        if (!withinLimit(addressOf(request), 'top', READS_PER_MINUTE)) return slowDown();
        await prepare();
        // Vercel may reuse this answer for a few seconds, which lets the database sleep.
        return json(await boards(), 200, {
          'Cache-Control': 'public, max-age=0, s-maxage=10, stale-while-revalidate=30',
        });
      }),

    save: (request: Request) =>
      guard(async () => {
        const address = addressOf(request);
        if (fromElsewhere(request)) return refuse(403, 'Play on the game’s own site.');
        if (!withinLimit(address, 'save', SAVES_PER_MINUTE)) return slowDown();

        const { token, moves, gaps, name: typedName, player, rename } = (await readBody(request)) ?? {};
        if (typeof token !== 'string' || typeof moves !== 'string' || typeof typedName !== 'string') {
          return refuse(400, 'Something is missing from this score.');
        }
        if (typeof player !== 'string' || !PLAYER_KEY.test(player)) {
          return refuse(400, 'The game was updated. Refresh the page and save again.');
        }

        const { name, error } = checkName(typedName);
        if (error !== undefined) return refuse(400, error);

        const ticket = readTicket(token);
        if (!ticket || moves.length > MAX_MOVES) return refuse(422, 'This game could not be checked.');
        const oddPace = checkPace(gaps, moves.length, Date.now() - ticket.startedAt);
        if (oddPace) return refuse(422, oddPace);
        const game = replay(ticket.seed, moves);
        if (!game) return refuse(422, 'This game could not be checked.');
        if (canMove(game.tiles)) return refuse(422, 'Finish the game before saving your score.');

        await prepare();

        // A game counts once. Sending it again, after a lost connection, only repeats the answer.
        const saved = 'select name, name_key from scores where game_id = $1';
        let [row] = await query(saved, [ticket.id]);
        if (!row) {
          if (!(await withinHourlyLimit(address))) return slowDown();
          const outcome = await players.settle(player, name, rename === true);
          if (outcome.problem !== undefined) return json({ error: outcome.problem, from: outcome.from }, 409);
          await query(
            `insert into scores (game_id, name, name_key, score, tile, moves) values ($1, $2, $3, $4, $5, $6)
             on conflict (game_id) do nothing`,
            [ticket.id, name, outcome.key, game.score, Math.max(...game.tiles.map((t) => t.value)), moves.length],
          );
          [row] = await query(saved, [ticket.id]);
        }

        const [place, lists] = await Promise.all([
          placement(String(row!.name), String(row!.name_key)),
          boards(),
        ]);
        return json({ placement: place, boards: lists });
      }),

    /** Everything about a player's own name: asking for it, changing it, and recovery codes. */
    profile: (request: Request) =>
      guard(async () => {
        const address = addressOf(request);
        if (fromElsewhere(request)) return refuse(403, 'Play on the game’s own site.');
        if (!withinLimit(address, 'profile', PROFILE_PER_MINUTE)) return slowDown();
        const { player, action, name: typedName, code } = (await readBody(request)) ?? {};
        if (typeof player !== 'string' || !PLAYER_KEY.test(player)) return refuse(400, 'Refresh the page and try again.');
        await prepare();

        if (action === 'rename' && typeof typedName === 'string') {
          const { name, error } = checkName(typedName);
          if (error !== undefined) return refuse(400, error);
          if (!(await players.find(player))) return refuse(409, 'Save a ranked score first to get a name.');
          const outcome = await players.settle(player, name, true);
          if (outcome.problem !== undefined) return refuse(409, outcome.problem);
          return json({ name, boards: await boards() });
        }
        if (action === 'new-code') {
          const fresh = await players.newCode(player);
          return fresh ? json({ code: fresh }) : refuse(409, 'Save a ranked score first to get a name.');
        }
        if (action === 'use-code' && typeof code === 'string') {
          // Guessing a code is hopeless anyway; this keeps the attempts from costing anything.
          if (!withinLimit(address, 'code', CODES_PER_MINUTE)) return slowDown();
          if (!(await players.useCode(player, code))) {
            return refuse(404, 'That code doesn’t work. Check it, or make a new one on your other device.');
          }
          return json({ name: (await players.find(player))!.name, boards: await boards() });
        }
        const me = await players.find(player);
        return json({ name: me?.name ?? null });
      }),
  };
}

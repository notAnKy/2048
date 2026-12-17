import type { Cell, Direction, Twist } from '../src/engine.js';

/**
 * The Daily Challenge: every day (UTC) everyone is dealt the same game with the
 * same twist, and each browser gets one try. Both come from a secret, so nobody
 * can know them before the day starts.
 *
 * - `daily_starts` remembers when each browser started today's game, so asking
 *   again gives back the same ticket instead of a second try.
 * - `daily_scores` keeps one score per player per day. It belongs to the player,
 *   so name changes and the three-month cleanup carry over by themselves.
 */

/** Safe to run any number of times. Needs the players table. */
export const DAILY_SCHEMA = `
  create table if not exists daily_scores (
    day date not null,
    name_key text not null references players (name_key) on update cascade on delete cascade,
    name text not null,
    game_id uuid not null,
    score integer not null,
    tile integer not null,
    moves integer not null,
    created_at timestamptz not null default now(),
    primary key (day, name_key)
  );
  create index if not exists daily_by_score on daily_scores (day, score desc, created_at);
  create table if not exists daily_starts (
    day date not null,
    browser text not null,
    started_at bigint not null,
    primary key (day, browser)
  );`;

/** How long daily boards are kept. */
export const KEEP_DAYS = 31;

/** A day's game may still be saved the day after, for games that run past midnight. */
export const GRACE_DAYS = 1;

/** The name shown is the one from the player's latest ranked score, if any, as names can be restyled there. */
const SHOWN_NAME = `coalesce(
  (select s.name from scores s where s.name_key = d.name_key order by s.created_at desc limit 1),
  d.name
)`;

/** Today's top 50. */
export const DAILY_TOP = `
  select ${SHOWN_NAME} as name, d.score, d.tile
  from daily_scores d
  where d.day = $1::date
  order by d.score desc, d.created_at
  limit 50`;

/** A player's score on a day, and their place. */
export const DAILY_PLACE = `
  select d.score as best, (
    select count(*) + 1 from daily_scores o where o.day = d.day and o.score > d.score
  )::int as rank, ${SHOWN_NAME} as name
  from daily_scores d
  where d.day = $1::date and d.name_key = $2`;

const DAY_MS = 86_400_000;

/** "2026-12-17" for a moment in time, in UTC. */
export const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Days between two "YYYY-MM-DD" days. */
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

/** A stable id per browser and day, so the same game is never stored twice. */
export function gameIdFor(hash: string): string {
  const hex = hash.slice(0, 32).split('');
  hex[12] = '4';
  hex[16] = '8';
  const id = hex.join('');
  return `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20, 32)}`;
}

/** The kinds of twist, in the order they are dealt out. */
const KINDS = ['shark', 'rock', 'no-arrow', 'golden'] as const;
const NOT_CORNERS: Cell[] = [
  { row: 0, col: 1 }, { row: 0, col: 2 },
  { row: 1, col: 0 }, { row: 1, col: 1 }, { row: 1, col: 2 }, { row: 1, col: 3 },
  { row: 2, col: 0 }, { row: 2, col: 1 }, { row: 2, col: 2 }, { row: 2, col: 3 },
  { row: 3, col: 1 }, { row: 3, col: 2 },
];
const ARROWS: Direction[] = ['up', 'down', 'left', 'right'];

/** Twists are counted from this day, so every day can look at the one before it. */
const FIRST_TWIST_DAY = '2026-12-01';

/**
 * The day's twist, picked from secret random bytes so it cannot be known in
 * advance. Two days in a row never get the same kind.
 */
export function twistFor(day: string, bytes: (label: string) => Uint8Array): Twist {
  const pick = (d: string) => KINDS[bytes(`twist ${d}`)[0]! % KINDS.length]!;
  let kind = pick(day);
  if (day > FIRST_TWIST_DAY) {
    // Walk from the first day to this one: each day takes its pick, or the next kind if yesterday had it.
    kind = pick(FIRST_TWIST_DAY);
    for (let ms = Date.parse(FIRST_TWIST_DAY) + DAY_MS; ms <= Date.parse(day); ms += DAY_MS) {
      const picked = pick(dayOf(ms));
      kind = picked === kind ? KINDS[(KINDS.indexOf(picked) + 1) % KINDS.length]! : picked;
    }
  }
  const n = bytes(`twist details ${day}`)[0]!;
  if (kind === 'shark') return { kind, every: 8 + (n % 5) };
  if (kind === 'rock') return { kind, ...NOT_CORNERS[n % NOT_CORNERS.length]! };
  if (kind === 'no-arrow') return { kind, direction: ARROWS[n % ARROWS.length]! };
  return { kind, every: 6 + (n % 4) };
}

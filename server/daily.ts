/**
 * The Daily Challenge: every day (UTC) everyone is dealt the same game, and each
 * browser gets one try. Today's game comes from a secret, so nobody can know it
 * before the day starts.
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

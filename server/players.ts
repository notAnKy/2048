import { createHash, randomInt } from 'node:crypto';
import type { Query } from './leaderboard.js';
import { nameKey } from './names.js';

/**
 * Who is who, without accounts. A browser holds a secret key and is one player,
 * with one name at a time. Scores follow the player when the name changes.
 *
 * - `players.owner` is a hash of the key of the browser that started the player.
 * - `devices` lists other browsers that joined with a recovery code.
 * - `held_names` keeps a name nobody may take yet, because it was just given up.
 */

const RENAME_WAIT = "interval '7 days'";

/** Safe to run any number of times. */
export const PLAYERS_SCHEMA = `
  create table if not exists players (
    name_key text primary key,
    owner text not null,
    created_at timestamptz not null default now()
  );
  alter table players add column if not exists last_seen timestamptz not null default now();
  alter table players add column if not exists renamed_at timestamptz;
  alter table players add column if not exists recovery text;
  create table if not exists devices (
    key text primary key,
    name_key text not null references players (name_key) on update cascade on delete cascade
  );
  create index if not exists devices_by_name on devices (name_key);
  create table if not exists held_names (
    name_key text primary key,
    until timestamptz not null
  );

  -- Browsers used to be able to own several names. Join those into the newest one.
  with ranked as (
    select name_key, first_value(name_key) over (partition by owner order by created_at desc, name_key) as keep
    from players
  ), moved as (
    update scores set
      name_key = ranked.keep,
      name = coalesce(
        (select s.name from scores s where s.name_key = ranked.keep order by s.created_at desc limit 1),
        ranked.keep
      )
    from ranked
    where scores.name_key = ranked.name_key and ranked.name_key <> ranked.keep
  )
  delete from players using ranked
  where players.name_key = ranked.name_key and ranked.name_key <> ranked.keep;

  drop index if exists players_by_owner;
  create unique index if not exists players_one_per_browser on players (owner);`;

/** Forgets players who have been away for three months, with their scores, and unlocks old names. */
const FORGET = `
  with gone as (
    delete from players where last_seen < now() - interval '3 months' returning name_key
  ), unlocked as (
    delete from held_names where until < now()
  )
  delete from scores
  where name_key in (select name_key from gone)
    or (created_at < now() - interval '3 months'
      and not exists (select 1 from players where players.name_key = scores.name_key))`;

const FIND = `
  select p.name_key as key,
    coalesce(
      (select s.name from scores s where s.name_key = p.name_key order by s.created_at desc limit 1),
      (select d.name from daily_scores d where d.name_key = p.name_key order by d.created_at desc limit 1),
      p.name_key
    ) as name,
    case when p.renamed_at > now() - ${RENAME_WAIT} then p.renamed_at + ${RENAME_WAIT} end as locked_until
  from players p
  where p.owner = $1 or p.name_key in (select d.name_key from devices d where d.key = $1)`;

/** Changes the name everywhere at once, unless it was already changed this week. */
const RENAME = `
  with moved as (
    update players set name_key = $2, renamed_at = now(), last_seen = now()
    where name_key = $1 and (renamed_at is null or renamed_at <= now() - ${RENAME_WAIT})
    returning 1
  ), held as (
    insert into held_names (name_key, until)
    select $1, now() + ${RENAME_WAIT} where exists (select 1 from moved)
    on conflict (name_key) do update set until = excluded.until
  ), followed as (
    update scores set name_key = $2, name = $3
    where name_key = $1 and exists (select 1 from moved)
  )
  select count(*)::int as moved from moved`;

// No lookalikes (0/O, 1/I/L, 2/Z, 5/S, 8/B), so a code survives being written on paper.
const CODE_LETTERS = '23456789ACDEFGHJKMNPQRTUVWXY';
const CODE_LENGTH = 12;

export interface Player {
  key: string;
  name: string;
  /** Set while the name cannot be changed again yet. */
  locked_until: Date | string | null;
}

/**
 * Keeps one game per player per month: the best one. That is all the boards
 * ever show. Pass a name, or null to tidy everyone.
 */
const KEEP_BEST = `
  delete from scores using (
    select game_id, row_number() over (
      partition by name_key, date_trunc('month', created_at at time zone 'utc')
      order by score desc, created_at
    ) as place
    from scores where $1::text is null or name_key = $1
  ) ranked
  where scores.game_id = ranked.game_id and ranked.place > 1`;

export type Outcome = { key: string; problem?: undefined } | { problem: string; from?: string };

const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const day = (date: unknown) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(date as string));

const TOO_MANY = 'Too many new names from your connection today. Your game is kept, so you can save it tomorrow.';
const TAKEN = 'That name is taken. Pick another one.';

export function createPlayers(query: Query) {
  const forget = () => query(FORGET);
  const keepBest = (key: string | null) => query(KEEP_BEST, [key]);

  const find = async (secret: string) =>
    ((await query(FIND, [hash(secret)])) as unknown as Player[])[0] ?? null;

  /** Why a name cannot be taken right now, or null if it is free. */
  async function unavailable(key: string): Promise<string | null> {
    if ((await query('select 1 from players where name_key = $1', [key])).length) return TAKEN;
    const [held] = await query('select until from held_names where name_key = $1 and until > now()', [key]);
    return held ? `Someone just gave up that name. It is free again on ${day(held.until)}.` : null;
  }

  /** Scores left behind under a name without a player must not pass to whoever takes it next. */
  const clearLeftovers = (key: string) =>
    query('delete from scores where name_key = $1 and not exists (select 1 from players where name_key = $1)', [key]);

  /**
   * Makes sure this browser's player goes by `name`: starts a new player, keeps
   * the current one, or renames it. Renaming must be allowed explicitly, so a
   * typing mistake never changes anyone's name. `mayStart` is asked only when
   * a brand new player is about to be made.
   */
  async function settle(
    secret: string,
    name: string,
    mayRename: boolean,
    mayStart: () => Promise<boolean>,
  ): Promise<Outcome> {
    await forget();
    const key = nameKey(name);
    const me = await find(secret);

    if (me?.key === key) {
      // Same name, perhaps with other capitals or spaces.
      if (me.name !== name) {
        await query('update scores set name = $2 where name_key = $1', [key, name]);
        await query('update daily_scores set name = $2 where name_key = $1', [key, name]);
      }
      await markSeen(secret);
      return { key };
    }

    const problem = await unavailable(key);
    if (problem) return { problem };

    if (!me) {
      if (!(await mayStart())) return { problem: TOO_MANY };
      await clearLeftovers(key);
      const started = await query(
        'insert into players (name_key, owner) values ($1, $2) on conflict do nothing returning 1',
        [key, hash(secret)],
      );
      return started.length ? { key } : { problem: TAKEN };
    }

    if (me.locked_until) {
      return { problem: `You can change your name again on ${day(me.locked_until)}. Until then you are ${me.name}.` };
    }
    if (!mayRename) {
      return { problem: `You already play as ${me.name}. Refresh the page to change your name.`, from: me.name };
    }
    await clearLeftovers(key);
    try {
      const [result] = await query(RENAME, [me.key, key, name]);
      if (!result?.moved) return { problem: 'Your name was just changed. Try again in a moment.' };
      // The key itself followed along with the player; this is just how the name looks.
      await query('update daily_scores set name = $2 where name_key = $1', [key, name]);
      return { key };
    } catch (error) {
      if ((error as { code?: string }).code === '23505') return { problem: TAKEN }; // someone was a moment faster
      throw error;
    }
  }

  /** Playing keeps a player alive. */
  const markSeen = (secret: string) =>
    query(
      `update players set last_seen = now()
       where owner = $1 or name_key in (select d.name_key from devices d where d.key = $1)`,
      [hash(secret)],
    );

  /** Makes a one-time code for joining from another device. Any earlier code stops working. */
  async function newCode(secret: string): Promise<string | null> {
    const me = await find(secret);
    if (!me) return null;
    const code = Array.from({ length: CODE_LENGTH }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('');
    await query('update players set recovery = $2 where name_key = $1', [me.key, hash(code)]);
    return code.replace(/(.{4})(?=.)/g, '$1-');
  }

  /**
   * Lets this browser play as the player the code belongs to. If it already was
   * someone else, that player's scores move along. The code is used up last, so
   * it can be entered again if the connection drops halfway.
   */
  async function useCode(secret: string, typed: string): Promise<boolean> {
    const code = typed.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== CODE_LENGTH) return false;
    const [target] = await query('select name_key from players where recovery = $1', [hash(code)]);
    if (!target) return false;

    const key = target.name_key as string;
    const me = hash(secret);
    const before = (await query(FIND, [me])) as unknown as Player[];
    if (!before.some((player) => player.key === key)) {
      await query(
        'insert into devices (key, name_key) values ($1, $2) on conflict (key) do update set name_key = excluded.name_key',
        [me, key],
      );
    }
    for (const old of before) {
      if (old.key === key) continue;
      await query('update devices set name_key = $2 where name_key = $1', [old.key, key]);
      await query(
        `insert into devices (key, name_key) select owner, $2 from players where name_key = $1
         on conflict (key) do update set name_key = excluded.name_key`,
        [old.key, key],
      );
      // Daily scores move too. If both played the same day, the score of the player kept stays.
      await query(
        `delete from daily_scores d where d.name_key = $1
         and exists (select 1 from daily_scores t where t.name_key = $2 and t.day = d.day)`,
        [old.key, key],
      );
      await query('update daily_scores set name_key = $2 where name_key = $1', [old.key, key]);
      await query(
        `with moved as (
           update scores set name_key = $2, name = coalesce(
             (select s.name from scores s where s.name_key = $2 order by s.created_at desc limit 1), $2)
           where name_key = $1
         ), held as (
           insert into held_names (name_key, until) values ($1, now() + ${RENAME_WAIT})
           on conflict (name_key) do update set until = excluded.until
         )
         delete from players where name_key = $1`,
        [old.key, key],
      );
    }
    await keepBest(key);
    await query('update players set recovery = null, last_seen = now() where name_key = $1', [key]);
    return true;
  }

  return { forget, keepBest, find, settle, markSeen, newCode, useCode };
}

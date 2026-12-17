import { PGlite } from '@electric-sql/pglite';
import { createHmac } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { canMove, move, newGame, type Direction } from '../src/engine';
import { createLeaderboard } from './leaderboard';

const DIRECTIONS: Direction[] = ['left', 'down', 'right', 'up'];

/** Plays a seed to the end with a simple fixed strategy. */
function finish(seed: number) {
  let state = newGame(seed);
  while (canMove(state.tiles)) {
    state = DIRECTIONS.map((d) => move(state, d)).find((r) => r !== null)!.state;
  }
  return state;
}

/** The secret key a browser would keep. */
const browser = (digit: string) => digit.repeat(64);
const ANA = browser('a');
const BEN = browser('b');

let board: ReturnType<typeof createLeaderboard>;
let db: PGlite;

const create = () =>
  createLeaderboard({
    query: async (text, params) => (await db.query<Record<string, unknown>>(text, params)).rows,
    secret: 'test',
  });

const request = (body?: unknown, ip = '1.1.1.1', headers: Record<string, string> = {}) =>
  new Request('http://test/', {
    method: 'POST',
    headers: { 'x-real-ip': ip, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body ?? {}),
  });

const save = async (body: unknown, ip?: string) => {
  const response = await board.save(request(body, ip));
  return { status: response.status, body: await response.json() };
};
const start = async (player = ANA): Promise<{ seed: number; token: string }> =>
  (await board.start(request({ player }))).json();
/** A request to start a game, as any browser would send it. */
const knock = (ip?: string, headers?: Record<string, string>) => board.start(request({ player: ANA }, ip, headers));
const top = async () => (await board.top(request())).json();

/** Uneven gaps between moves, like a person's. */
const human = (moves: string) => Array.from(moves, (_, i) => 120 + ((i * 37) % 90));

/** Plays a whole game, taking a believable ten minutes. */
async function finishedGame(player = ANA) {
  const { seed, token } = await start(player);
  const game = finish(seed);
  vi.setSystemTime(Date.now() + 10 * 60_000);
  return { game, token, moves: game.moves, gaps: human(game.moves) };
}

async function playAndSave(name: string, player: string, rename?: boolean) {
  const { game, token, moves, gaps } = await finishedGame(player);
  return { game, token, gaps, result: await save({ token, moves, gaps, name, player, rename }) };
}

const profile = async (player: string, body: object = {}, ip?: string) => {
  const response = await board.profile(request({ player, ...body }, ip));
  return { status: response.status, body: await response.json() };
};
const names = async () => (await top()).all.map((row: { name: string }) => row.name).sort();

beforeAll(async () => {
  db = await PGlite.create();
}, 60_000);
afterAll(() => db.close());

beforeEach(async () => {
  await db.exec('drop table if exists daily_scores, daily_starts, scores, devices, held_names, players, saves_per_hour, counters');
  vi.useFakeTimers({ toFake: ['Date'] });
  board = create();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('saving a score', () => {
  it('stores the score it replays, not one it is told', async () => {
    const { game, token, moves, gaps } = await finishedGame();
    const { status, body } = await save({ token, moves, gaps, name: ' Mo  Ali ', player: ANA, score: 999999 });
    expect(status).toBe(200);
    const place = { best: game.score, rank: 1 };
    expect(body.placement).toEqual({ name: 'Mo Ali', month: place, all: place });
    const row = { name: 'Mo Ali', score: game.score, tile: Math.max(...game.tiles.map((t) => t.value)) };
    expect(await top()).toMatchObject({ month: [row], all: [row], today: [] });
  });

  it('keeps one row per player, with their best score', async () => {
    const scores = { ana: [] as number[], ben: [] as number[] };
    for (const who of ['ana', 'ben', 'ana', 'ben', 'ana'] as const) {
      scores[who].push((await playAndSave(who, who === 'ana' ? ANA : BEN)).game.score);
    }
    const { all } = await top();
    const best = [Math.max(...scores.ana), Math.max(...scores.ben)];
    expect(all.map((row: { score: number }) => row.score)).toEqual(best.sort((a, b) => b - a));
  });

  it('counts a game once, even when it is sent twice', async () => {
    const { game, token, gaps } = await playAndSave('Ana', ANA);
    const again = await save({ token, moves: game.moves, gaps, name: 'Other', player: ANA });
    expect(again.status).toBe(200);
    expect(again.body.placement.name).toBe('Ana');
    expect((await top()).all).toHaveLength(1);
  });

  it('lets only the browser that started a game save it', async () => {
    const { token, moves, gaps } = await finishedGame(ANA);
    expect((await save({ token, moves, gaps, name: 'Ben', player: BEN })).status).toBe(422);
    expect((await save({ token, moves, gaps, name: 'Ana', player: ANA })).status).toBe(200);
  });

  it('still accepts games that were started before that rule', async () => {
    const { seed } = await start();
    const { moves, score } = finish(seed);
    const ticket = `00000000-0000-4000-8000-000000000001~${seed}~${Date.now()}`;
    const token = `${ticket}~${createHmac('sha256', 'test').update(ticket).digest('base64url')}`;
    vi.setSystemTime(Date.now() + 10 * 60_000);
    const { status, body } = await save({ token, moves, gaps: human(moves), name: 'Ana', player: ANA });
    expect(status).toBe(200);
    expect(body.placement.all.best).toBe(score);
  });

  it('keeps only the best game of each month', async () => {
    const played: number[] = [];
    for (let i = 0; i < 4; i++) played.push((await playAndSave('Ana', ANA)).game.score);
    await playAndSave('Ben', BEN);
    const mine = async () =>
      (await db.query<{ score: number }>("select score from scores where name_key = 'ana' order by score")).rows.map((r) => r.score);
    expect(await mine()).toEqual([Math.max(...played)]);

    await db.exec(`update scores set created_at = created_at - interval '40 days'`); // an earlier month
    const { game } = await playAndSave('Ana', ANA);
    expect(await mine()).toEqual([Math.max(...played), game.score].sort((a, b) => a - b));
  });

  it('refuses cheating', async () => {
    const { seed, token } = await start();
    const { moves } = finish(seed);
    const rest = { name: 'Ana', player: ANA, gaps: human(moves) };
    expect((await save({ token, moves, ...rest })).status).toBe(422); // finished in no time
    vi.setSystemTime(Date.now() + 10 * 60_000);

    const [id, , startedAt, signature] = token.split('~');
    const otherSeed = `${id}~1~${startedAt}~${signature}`;
    expect((await save({ token: otherSeed, moves: finish(1).moves, ...rest, gaps: human(finish(1).moves) })).status).toBe(422);
    expect((await save({ token: 'nonsense', moves, ...rest })).status).toBe(422);
    expect((await save({ token, moves: moves.slice(0, -1), ...rest, gaps: rest.gaps.slice(1) })).status).toBe(422); // not finished
    expect((await save({ token, moves: `${moves}l`, ...rest, gaps: [...rest.gaps, 150] })).status).toBe(422); // impossible move
    expect((await save({ token, moves: 'l'.repeat(50_001), ...rest })).status).toBe(422);
    expect((await top()).all).toEqual([]);
  });

  it('refuses bad nicknames and broken requests', async () => {
    const { token, moves, gaps } = await finishedGame();
    for (const name of ['', 'a', 'x'.repeat(17), '<b>hi</b>', 'admin']) {
      expect((await save({ token, moves, gaps, name, player: ANA })).status, name).toBe(400);
    }
    expect((await save('not json')).status).toBe(400);
    expect((await save({ token, moves, gaps, name: 'Ana' })).status).toBe(400); // no player key
    expect((await save({ token, moves, gaps, name: 'محمد', player: ANA })).status).toBe(200);
  });
});

describe('names', () => {
  it('belong to the browser that saved them first', async () => {
    await playAndSave('Mo Ali', ANA);
    for (const copy of ['Mo Ali', 'mo ali', 'MO_ALI', 'Mó Ali', 'MoAli']) {
      const { result } = await playAndSave(copy, BEN);
      expect(result.status, copy).toBe(409);
    }
    expect((await playAndSave('mo ali', ANA)).result.status).toBe(200);
    expect((await top()).all).toHaveLength(1);
  });

  it('can be retried with another name after being refused', async () => {
    await playAndSave('Ana', ANA);
    const { token, moves, gaps } = await finishedGame(BEN);
    expect((await save({ token, moves, gaps, name: 'Ana', player: BEN })).status).toBe(409);
    expect((await save({ token, moves, gaps, name: 'Ben', player: BEN })).status).toBe(200);
  });

  it('are freed after three months away, scores included', async () => {
    await playAndSave('Ana', ANA);
    await playAndSave('Ben', BEN);
    await db.exec(`update scores set created_at = now() - interval '100 days';
      update players set last_seen = now() - interval '100 days' where name_key = 'ana';
      update players set last_seen = now() - interval '80 days' where name_key = 'ben'`);

    const cara = browser('c');
    const { result, game } = await playAndSave('Ana', cara);
    expect(result.status).toBe(200);
    expect(result.body.placement.all.best).toBe(game.score); // nothing inherited
    expect((await playAndSave('Ben', browser('d'))).result.status).toBe(409); // only 80 days: still taken
    expect((await top()).all).toHaveLength(2);
  });

  it('stay alive while their owner plays, even without saving', async () => {
    await playAndSave('Ana', ANA);
    await db.exec(`update scores set created_at = now() - interval '200 days';
      update players set last_seen = now() - interval '80 days'`);
    expect((await board.start(request({ player: ANA, hello: true }))).status).toBe(200);
    await db.exec(`update players set last_seen = last_seen - interval '80 days'`);
    board = create(); // starting up also clears away old players
    expect((await top()).all).toHaveLength(1);
  });

  it('never store the secret key itself', async () => {
    await playAndSave('Ana', ANA);
    const { rows } = await db.query<{ owner: string }>('select owner from players');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.owner).not.toContain(ANA);
  });
});

describe('one name per browser', () => {
  it('asks before changing a name, then moves the scores along', async () => {
    const first = await playAndSave('Kiwi', ANA);
    const { token, moves, gaps, game } = await finishedGame();
    const body = { token, moves, gaps, name: 'Mo Ali', player: ANA };

    const asked = await save(body);
    expect(asked.status).toBe(409);
    expect(asked.body.from).toBe('Kiwi');
    expect(await names()).toEqual(['Kiwi']); // nothing has changed yet

    const done = await save({ ...body, rename: true });
    expect(done.status).toBe(200);
    expect(done.body.placement.all.best).toBe(Math.max(first.game.score, game.score));
    expect(await names()).toEqual(['Mo Ali']);
  });

  it('still refuses a name that exists, and says so before asking', async () => {
    await playAndSave('Ana', ANA);
    await playAndSave('Ben', BEN);
    for (const rename of [false, true]) {
      const { result } = await playAndSave('BEN', ANA, rename);
      expect(result.status).toBe(409);
      expect(result.body.error).toMatch(/taken/);
      expect(result.body.from).toBeUndefined();
    }
    expect((await profile(ANA, { action: 'rename', name: 'b-e-n' })).status).toBe(409);
    expect(await names()).toEqual(['Ana', 'Ben']);
  });

  it('allows one change a week and locks the old name for that week', async () => {
    await playAndSave('Ana', ANA);
    expect((await profile(ANA, { action: 'rename', name: 'Anna B' })).body.name).toBe('Anna B');
    const again = await profile(ANA, { action: 'rename', name: 'Third' });
    expect(again.status).toBe(409);
    expect(again.body.error).toMatch(/again on \d+ \w+\. Until then you are Anna B/);

    const thief = await playAndSave('Ana', BEN);
    expect(thief.result.status).toBe(409);
    expect(thief.result.body.error).toMatch(/free again on/);

    await db.exec(`update players set renamed_at = now() - interval '8 days';
      update held_names set until = now() - interval '1 day'`);
    expect((await playAndSave('Ana', BEN)).result.status).toBe(200);
    expect((await profile(ANA, { action: 'rename', name: 'Third' })).status).toBe(200);
    expect(await names()).toEqual(['Ana', 'Third']);
  });

  it('lets players restyle the same name freely', async () => {
    await playAndSave('mo ali', ANA);
    expect((await playAndSave('Mo_Ali', ANA)).result.status).toBe(200);
    expect((await profile(ANA, { action: 'rename', name: 'MO ALI' })).status).toBe(200);
    expect(await names()).toEqual(['MO ALI']);
  });

  it('filters new names and needs a first score', async () => {
    expect((await profile(ANA, { action: 'rename', name: 'Ana' })).status).toBe(409);
    await playAndSave('Ana', ANA);
    expect((await profile(ANA, { action: 'rename', name: 'hitler' })).status).toBe(400);
    expect((await profile(ANA)).body).toEqual({ name: 'Ana' });
    expect((await profile(BEN)).body).toEqual({ name: null });
    expect((await profile('nonsense')).status).toBe(400);
  });

  it('never hands old scores to the next owner of a name', async () => {
    await playAndSave('Ana', ANA);
    await db.exec('update scores set score = 900000; delete from players');
    const { result, game } = await playAndSave('Ana', BEN);
    expect(result.body.placement.all.best).toBe(game.score);
  });

  it('joins names that one browser collected before this rule', async () => {
    await db.exec(`
      create table scores (game_id uuid primary key, name text not null, score integer not null, tile integer not null,
        moves integer not null, created_at timestamptz not null default now(), name_key text);
      create table players (name_key text primary key, owner text not null,
        created_at timestamptz not null default now(), last_seen timestamptz not null default now());
      create index players_by_owner on players (owner);
      insert into players (name_key, owner, created_at) values
        ('dear', 'o1', now() - interval '3 hours'), ('kiwi', 'o2', now() - interval '2 hours'),
        ('moaliiscute', 'o2', now() - interval '1 hour'), ('anky', 'o3', now());
      insert into scores values
        (gen_random_uuid(), 'deaR', 6492, 512, 300, now(), 'dear'),
        (gen_random_uuid(), 'Kiwi', 2872, 256, 200, now(), 'kiwi'),
        (gen_random_uuid(), 'mo-ali is cute', 3092, 256, 200, now(), 'moaliiscute'),
        (gen_random_uuid(), 'anky', 1800, 128, 150, now(), 'anky'),
        (gen_random_uuid(), 'anky', 2680, 256, 190, now(), 'anky')`);
    const expected = [
      { name: 'deaR', score: 6492, tile: 512 },
      { name: 'mo-ali is cute', score: 3092, tile: 256 },
      { name: 'anky', score: 2680, tile: 256 },
    ];
    expect((await top()).all).toEqual(expected);
    await Promise.all([create(), create(), create()].map((server) => server.top(request()))); // starting again changes nothing
    expect((await top()).all).toEqual(expected);
    const { rows } = await db.query('select * from scores');
    expect(rows).toHaveLength(3); // each player's best game
    expect((await playAndSave('Kiwi', BEN)).result.status).toBe(200); // the spare name is free
  });
});

describe('recovery codes', () => {
  const PHONE = browser('e');
  const newCode = async (player: string) => (await profile(player, { action: 'new-code' })).body.code as string;

  it('let a new device play as the same player', async () => {
    const pc = await playAndSave('Ana', ANA);
    const code = await newCode(ANA);
    expect(code).toMatch(/^[2-9A-Z]{4}-[2-9A-Z]{4}-[2-9A-Z]{4}$/);

    const joined = await profile(PHONE, { action: 'use-code', code: ` ${code.toLowerCase().replaceAll('-', ' ')} ` });
    expect(joined.body.name).toBe('Ana');
    const phone = await playAndSave('Ana', PHONE);
    expect(phone.result.body.placement.all.best).toBe(Math.max(pc.game.score, phone.game.score));
    expect((await playAndSave('Ana', ANA)).result.status).toBe(200); // the first device still works
    expect(await names()).toEqual(['Ana']);
  });

  it('bring the scores of a device that already had a name', async () => {
    const pc = await playAndSave('Ana', ANA);
    const phone = await playAndSave('Ana Phone', PHONE);
    await profile(PHONE, { action: 'use-code', code: await newCode(ANA) });
    expect(await names()).toEqual(['Ana']);
    expect((await top()).all[0].score).toBe(Math.max(pc.game.score, phone.game.score));
    expect((await profile(PHONE)).body.name).toBe('Ana');
    expect((await playAndSave('Ana Phone', BEN)).result.status).toBe(409); // locked for a week
  });

  it('work once, and a newer code replaces an older one', async () => {
    await playAndSave('Ana', ANA);
    const old = await newCode(ANA);
    const code = await newCode(ANA);
    expect((await profile(PHONE, { action: 'use-code', code: old })).status).toBe(404);
    expect((await profile(PHONE, { action: 'use-code', code })).status).toBe(200);
    expect((await profile(BEN, { action: 'use-code', code })).status).toBe(404);
    expect((await profile(BEN, { action: 'use-code', code: '' })).status).toBe(404);
    const { rows } = await db.query<{ recovery: string | null }>('select recovery from players');
    expect(rows).toEqual([{ recovery: null }]);
  });

  it('are stored scrambled, and guessing is limited', async () => {
    await playAndSave('Ana', ANA);
    const code = await newCode(ANA);
    const { rows } = await db.query<{ recovery: string }>('select recovery from players');
    expect(rows[0]!.recovery).not.toContain(code.replaceAll('-', ''));
    const tries: number[] = [];
    for (let i = 0; i < 7; i++) tries.push((await profile(BEN, { action: 'use-code', code: 'AAAA-AAAA-AAAA' })).status);
    expect(tries).toEqual([404, 404, 404, 404, 404, 429, 429]);
  });

  it('keep working after a rename, on every device', async () => {
    await playAndSave('Ana', ANA);
    await profile(PHONE, { action: 'use-code', code: await newCode(ANA) });
    expect((await profile(PHONE, { action: 'rename', name: 'Nova' })).status).toBe(200);
    expect((await profile(ANA)).body.name).toBe('Nova');
    expect((await profile(PHONE)).body.name).toBe('Nova');
  });

  it('forget every device with the player after three months', async () => {
    await playAndSave('Ana', ANA);
    await profile(PHONE, { action: 'use-code', code: await newCode(ANA) });
    await db.exec(`update players set last_seen = now() - interval '100 days'`);
    board = create();
    expect((await top()).all).toEqual([]);
    expect((await db.query('select * from devices')).rows).toEqual([]);
    expect((await profile(PHONE)).body.name).toBeNull();
  });
});

describe('monthly race', () => {
  it('starts fresh each month and keeps the all-time list', async () => {
    const { game } = await playAndSave('Ana', ANA);
    await db.exec(`update scores set created_at = date_trunc('month', now() at time zone 'utc') - interval '2 days'`);
    let lists = await top();
    expect(lists.month).toEqual([]);
    expect(lists.all).toHaveLength(1);

    const { result, game: second } = await playAndSave('Ana', ANA);
    expect(result.body.placement).toEqual({
      name: 'Ana',
      month: { best: second.score, rank: 1 },
      all: { best: Math.max(game.score, second.score), rank: 1 },
    });
    lists = await top();
    expect(lists.month).toHaveLength(1);
    expect(lists.all).toHaveLength(1);
  });
});

describe('protection', () => {
  it('limits how fast one address can ask, without blocking others', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 31; i++) statuses.push((await knock()).status);
    expect(statuses.slice(0, 30).every((status) => status === 200)).toBe(true);
    expect(statuses[30]).toBe(429);
    expect((await knock('2.2.2.2')).status).toBe(200);
    vi.setSystemTime(Date.now() + 61_000);
    expect((await knock()).status).toBe(200);
  });

  it('shuts out an address that keeps hammering', async () => {
    for (let i = 0; i < 151; i++) await knock();
    vi.setSystemTime(Date.now() + 5 * 60_000);
    expect((await knock()).status).toBe(429);
    expect((await board.top(request())).status).toBe(429);
    expect((await knock('2.2.2.2')).status).toBe(200);
    vi.setSystemTime(Date.now() + 6 * 60_000);
    expect((await knock()).status).toBe(200);
  });

  it('refuses requests made by other websites', async () => {
    const from = (site: string) => knock('1.1.1.1', { 'sec-fetch-site': site });
    expect((await from('cross-site')).status).toBe(403);
    expect((await from('same-origin')).status).toBe(200);
  });

  it('refuses games bigger than any real one', async () => {
    expect((await save({ token: 'x'.repeat(600_000), moves: 'l', name: 'Ana', player: ANA })).status).toBe(400);
  });

  it('limits saved scores per hour across servers, and forgets old addresses', async () => {
    const { token, moves, gaps } = await finishedGame();
    await playAndSave('Ana', ANA);
    await db.exec('update counters set hits = 60');
    board = create(); // another copy of the server shares the count
    const body = { token, moves, gaps, name: 'Ana', player: ANA };
    expect((await save(body)).status).toBe(429);
    vi.setSystemTime(Date.now() + 25 * 3_600_000);
    expect((await save(body)).status).toBe(200);
    const { rows } = await db.query<{ key: string }>('select key from counters');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.key).not.toContain('1.1.1.1');
  });

  it('limits new names per day, without stopping existing players', async () => {
    const saveFrom = async (name: string, player: string, ip: string) => {
      const { token, moves, gaps } = await finishedGame(player);
      vi.setSystemTime(Date.UTC(2027, 0, 5, 1)); // keep every save on one day
      const body = { token, moves, gaps, name, player };
      return { status: (await save(body, ip)).status, sent: body };
    };
    vi.setSystemTime(Date.UTC(2027, 0, 5, 0));
    const key = (i: number) => i.toString(16).padStart(64, '0');
    for (let i = 0; i < 10; i++) {
      vi.setSystemTime(Date.UTC(2027, 0, 5, 0));
      expect((await saveFrom(`Player ${i}x`, key(i), '1.1.1.1')).status).toBe(200);
    }
    vi.setSystemTime(Date.UTC(2027, 0, 5, 0));
    const eleventh = await saveFrom('One More', key(99), '1.1.1.1');
    expect(eleventh.status).toBe(409);
    expect((await save(eleventh.sent, '2.2.2.2')).status).toBe(200); // another connection is fine
    vi.setSystemTime(Date.UTC(2027, 0, 5, 0));
    expect((await saveFrom('Player 3x', key(3), '1.1.1.1')).status).toBe(200); // and so are known players
  });

  it('wants to know which browser starts a game', async () => {
    expect((await board.start(request())).status).toBe(400);
  });

  it('upgrades the first version of the table without losing scores', async () => {
    await db.exec(`create table scores (
      game_id uuid primary key, name text not null, score integer not null, tile integer not null,
      moves integer not null, created_at timestamptz not null default now());
      insert into scores values (gen_random_uuid(), 'Old Ana', 900000, 512, 300)`);
    expect((await top()).all).toEqual([{ name: 'Old Ana', score: 900000, tile: 512 }]);
    const { result, game } = await playAndSave('Old Ana', ANA);
    expect(result.body.placement.all.best).toBe(game.score); // nobody owned it, so nobody inherits it
  });

  it('answers politely when the database is down', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = createLeaderboard({ query: () => Promise.reject(new Error('secret details')), secret: 'x' });
    const response = await broken.top(request());
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('secret details');
  });
});

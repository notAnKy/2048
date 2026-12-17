import { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { canMove, move, newGame, type Direction } from '../src/engine';
import { createLeaderboard } from './leaderboard';

const DIRECTIONS: Direction[] = ['left', 'down', 'right', 'up'];
/** Plays a seed to the end, preferring the moves in this order. */
function finish(seed: number, order = DIRECTIONS) {
  let state = newGame(seed);
  while (canMove(state.tiles)) state = order.map((d) => move(state, d)).find((r) => r !== null)!.state;
  return state;
}
const human = (moves: string) => Array.from(moves, (_, i) => 120 + ((i * 37) % 90));

const ANA = 'a'.repeat(64);
const BEN = 'b'.repeat(64);
const CARA = 'c'.repeat(64);
const NOON = Date.UTC(2026, 11, 17, 12);

let db: PGlite;
let board: ReturnType<typeof createLeaderboard>;
const create = (secret = 'test') =>
  createLeaderboard({ query: async (text, params) => (await db.query<Record<string, unknown>>(text, params)).rows, secret });
const post = (body: unknown) => new Request('http://test/', { method: 'POST', headers: { 'x-real-ip': '1.1.1.1' }, body: JSON.stringify(body) });
const answer = async (response: Promise<Response>) => {
  const r = await response;
  return { status: r.status, body: await r.json() };
};

const daily = async (player: string) => (await answer(board.start(post({ player, daily: true })))).body;
const save = (body: object) => answer(board.save(post(body)));
const today = async () => (await answer(board.top(post({})))).body.today as { name: string; score: number }[];

/** Starts today's challenge, plays it with a strategy, and saves it ten minutes later. */
async function playDaily(player: string, name: string, order = DIRECTIONS) {
  const { seed, token } = await daily(player);
  const game = finish(seed, order);
  vi.setSystemTime(Date.now() + 10 * 60_000);
  const result = await save({ token, moves: game.moves, gaps: human(game.moves), name, player });
  return { game, token, result };
}

beforeAll(async () => {
  db = await PGlite.create();
}, 60_000);
afterAll(() => db.close());
beforeEach(async () => {
  await db.exec('drop table if exists daily_scores, daily_starts, scores, devices, held_names, players, counters');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOON);
  board = create();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('daily challenge', () => {
  it('deals everyone the same game, and a new one each day', async () => {
    const a = await daily(ANA);
    const b = await daily(BEN);
    expect(a.day).toBe('2026-12-17');
    expect(a.seed).toBe(b.seed);
    expect(a.token).not.toBe(b.token);

    vi.setSystemTime(NOON + 86_400_000);
    expect((await daily(ANA)).seed).not.toBe(a.seed);
  });

  it('cannot be known in advance without the secret', async () => {
    const real = await daily(ANA);
    board = create('another secret');
    expect((await daily(ANA)).seed).not.toBe(real.seed);
  });

  it('gives one try: asking again returns the same game, and a saved game says how it went', async () => {
    const first = await daily(ANA);
    vi.setSystemTime(NOON + 60_000);
    expect(await daily(ANA)).toEqual(first);

    const { result, game } = await playDaily(ANA, 'Ana');
    expect(result.status).toBe(200);
    expect(result.body.placement).toEqual({ name: 'Ana', day: '2026-12-17', today: { best: game.score, rank: 1 } });
    expect((await answer(board.profile(post({ player: ANA })))).body.name).toBe('Ana'); // not "ana"
    expect(await daily(ANA)).toEqual({ day: '2026-12-17', done: result.body.placement });
  });

  it('ranks today’s players, highest first', async () => {
    const ana = await playDaily(ANA, 'Ana');
    const ben = await playDaily(BEN, 'Ben', ['right', 'up', 'left', 'down']);
    const rows = await today();
    expect(rows.map((r) => r.score)).toEqual([ana.game.score, ben.game.score].sort((x, y) => y - x));
    expect(ben.result.body.boards.today).toHaveLength(2);
  });

  it('counts a game once, also when it is sent again', async () => {
    const { token, game } = await playDaily(ANA, 'Ana');
    const again = await save({ token, moves: game.moves, gaps: human(game.moves), name: 'Ana', player: ANA });
    expect(again.status).toBe(200);
    expect(await today()).toHaveLength(1);
  });

  it('allows one score per player, even across their devices', async () => {
    const phone = await daily(CARA); // the phone starts today's game too
    const phoneGame = finish(phone.seed, ['right', 'up', 'left', 'down']);
    await playDaily(ANA, 'Ana');
    const code = (await answer(board.profile(post({ player: ANA, action: 'new-code' })))).body.code;
    await answer(board.profile(post({ player: CARA, action: 'use-code', code })));

    const second = await save({ token: phone.token, moves: phoneGame.moves, gaps: human(phoneGame.moves), name: 'Ana', player: CARA });
    expect(second.status).toBe(409);
    expect(second.body.error).toMatch(/already saved/);
    expect((await daily(CARA)).done.name).toBe('Ana'); // and asking for a game says it is done
    expect(await today()).toHaveLength(1);
  });

  it('is checked like any ranked game', async () => {
    const { seed, token } = await daily(ANA);
    const { moves } = finish(seed);
    const body = { token, moves, gaps: human(moves), name: 'Ana', player: ANA };
    expect((await save(body)).status).toBe(422); // played too fast
    vi.setSystemTime(NOON + 10 * 60_000);
    expect((await save({ ...body, player: BEN })).status).toBe(422); // another browser's game
    expect((await save({ ...body, moves: moves.slice(0, -1), gaps: body.gaps.slice(1) })).status).toBe(422); // unfinished
    const forged = token.replace('2026-12-17', '2026-12-16');
    expect((await save({ ...body, token: forged })).status).toBe(422);
    expect(await today()).toEqual([]);
  });

  it('can be saved the day after, but not later', async () => {
    const late = await daily(ANA);
    const lateGame = finish(late.seed);
    const early = await daily(BEN);
    const earlyGame = finish(early.seed);

    vi.setSystemTime(NOON + 86_400_000); // tomorrow
    expect((await save({ token: late.token, moves: lateGame.moves, gaps: human(lateGame.moves), name: 'Ana', player: ANA })).status).toBe(200);
    expect(await today()).toEqual([]); // that was yesterday's board

    vi.setSystemTime(NOON + 2 * 86_400_000);
    const tooLate = await save({ token: early.token, moves: earlyGame.moves, gaps: human(earlyGame.moves), name: 'Ben', player: BEN });
    expect(tooLate.status).toBe(422);
    expect(tooLate.body.error).toMatch(/over/);
  });

  it('keeps ranked and daily scores apart', async () => {
    const { seed, token } = (await answer(board.start(post({ player: ANA })))).body;
    const game = finish(seed);
    vi.setSystemTime(NOON + 10 * 60_000);
    expect((await save({ token, moves: game.moves, gaps: human(game.moves), name: 'Ana', player: ANA })).status).toBe(200);
    const lists = (await answer(board.top(post({})))).body;
    expect(lists.today).toEqual([]);
    expect(lists.all).toHaveLength(1);
  });

  it('uses the same names: taken names are refused, and new names are counted', async () => {
    await playDaily(ANA, 'Ana');
    const thief = await playDaily(BEN, 'ANA');
    expect(thief.result.status).toBe(409);
    expect(thief.result.body.error).toMatch(/taken/);
  });

  it('follows name changes, and is forgotten with the player', async () => {
    await playDaily(ANA, 'Ana');
    expect((await answer(board.profile(post({ player: ANA, action: 'rename', name: 'Nova' })))).status).toBe(200);
    expect((await today()).map((r) => r.name)).toEqual(['Nova']);

    await db.exec("update players set last_seen = now() - interval '100 days'");
    board = create();
    expect(await today()).toEqual([]);
  });

  it('brings daily scores along when devices join', async () => {
    await playDaily(ANA, 'Ana');
    await playDaily(BEN, 'Ben');
    const code = (await answer(board.profile(post({ player: ANA, action: 'new-code' })))).body.code;
    expect((await answer(board.profile(post({ player: BEN, action: 'use-code', code })))).status).toBe(200);
    expect((await today()).map((r) => r.name)).toEqual(['Ana']); // both played today, so the score of Ana stays
  });

  it('keeps a month of daily boards', async () => {
    await playDaily(ANA, 'Ana');
    vi.setSystemTime(NOON + 40 * 86_400_000);
    await answer(board.profile(post({ player: ANA }))); // keeps Ana around
    board = create();
    await today();
    expect((await db.query('select * from daily_scores')).rows).toEqual([]);
  });
});

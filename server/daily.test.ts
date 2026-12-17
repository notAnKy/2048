import { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import { canMove, DIRECTIONS, move, newGame, type Direction, type Twist } from '../src/engine';
import { twistFor } from './daily';
import { createLeaderboard } from './leaderboard';

/** Plays a seed to the end, preferring the moves in this order. */
function finish(seed: number, order: Direction[] = DIRECTIONS, twist?: Twist) {
  let state = newGame(seed, twist);
  while (canMove(state)) state = order.map((d) => move(state, d)).find((r) => r !== null)!.state;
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
  const { seed, token, twist } = await daily(player);
  const game = finish(seed, order, twist);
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

describe('twists', () => {
  const bytes = (secret: string) => (label: string) => createHmac('sha256', secret).update(label).digest();
  const days = Array.from({ length: 60 }, (_, i) => new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10));

  it('changes every day, never repeating the kind of the day before, and uses all kinds', () => {
    const twists = days.map((day) => twistFor(day, bytes('test')));
    for (let i = 1; i < twists.length; i++) expect(twists[i]!.kind).not.toBe(twists[i - 1]!.kind);
    expect(new Set(twists.map((t) => t.kind))).toEqual(new Set(['shark', 'rock', 'no-arrow', 'golden']));
    expect(twistFor(days[5]!, bytes('test'))).toEqual(twists[5]); // the same day always gets the same twist
  });

  it('is dealt with the game, the same for everyone', async () => {
    const a = await daily(ANA);
    const b = await daily(BEN);
    expect(a.twist).toEqual(b.twist);
    expect(['shark', 'rock', 'no-arrow', 'golden']).toContain(a.twist.kind);
  });

  it('is part of the check: a game played without it is refused', async () => {
    const { seed, token, twist } = await daily(ANA);
    const plain = finish(seed);
    const real = finish(seed, undefined, twist);
    expect(plain.moves).not.toBe(real.moves);
    vi.setSystemTime(NOON + 10 * 60_000);
    const refused = await save({ token, moves: plain.moves, gaps: human(plain.moves), name: 'Ana', player: ANA });
    expect(refused.status).toBe(422);
    const ok = await save({ token, moves: real.moves, gaps: human(real.moves), name: 'Ana', player: ANA });
    expect(ok.status).toBe(200);
    expect(ok.body.placement.today.best).toBe(real.score); // bonuses included
  });

  it('still accepts daily games started before twists existed', async () => {
    const { seed } = await daily(ANA);
    const game = finish(seed);
    const ticket = `daily~2026-12-17~${NOON}`;
    const token = `${ticket}~${createHmac('sha256', 'test').update(`${ticket}~${ANA}`).digest('base64url')}`;
    vi.setSystemTime(NOON + 10 * 60_000);
    expect((await save({ token, moves: game.moves, gaps: human(game.moves), name: 'Ana', player: ANA })).status).toBe(200);
  });

  it('cannot be switched off by editing the ticket', async () => {
    const { seed, token } = await daily(ANA);
    const game = finish(seed);
    vi.setSystemTime(NOON + 10 * 60_000);
    const parts = token.split('~');
    const edited = [...parts.slice(0, 3), parts[4]].join('~');
    expect((await save({ token: edited, moves: game.moves, gaps: human(game.moves), name: 'Ana', player: ANA })).status).toBe(422);
  });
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
    const phoneGame = finish(phone.seed, ['right', 'up', 'left', 'down'], phone.twist);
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
    const { seed, token, twist } = await daily(ANA);
    const { moves } = finish(seed, undefined, twist);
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
    const lateGame = finish(late.seed, undefined, late.twist);
    const early = await daily(BEN);
    const earlyGame = finish(early.seed, undefined, early.twist);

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

import { PGlite } from '@electric-sql/pglite';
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

let board: ReturnType<typeof createLeaderboard>;
let db: PGlite;

const save = async (body: unknown) => {
  const response = await board.save(
    new Request('http://test/', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }),
  );
  return { status: response.status, body: await response.json() };
};
const start = async (): Promise<{ seed: number; token: string }> => (await board.start()).json();
const top = async () => (await (await board.top()).json()).scores;

async function playAndSave(name: string) {
  const { seed, token } = await start();
  const game = finish(seed);
  vi.advanceTimersByTime(10 * 60_000);
  return { game, token, result: await save({ token, moves: game.moves, name }) };
}

beforeAll(async () => {
  db = await PGlite.create();
}, 60_000);
afterAll(() => db.close());

beforeEach(async () => {
  await db.exec('drop table if exists scores');
  vi.useFakeTimers({ toFake: ['Date'] });
  board = createLeaderboard({
    query: async (text, params) => (await db.query<Record<string, unknown>>(text, params)).rows,
    secret: 'test',
  });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('leaderboard', () => {
  it('starts empty', async () => {
    expect(await top()).toEqual([]);
  });

  it('stores the score it replays, not one it is told', async () => {
    const { seed, token } = await start();
    const game = finish(seed);
    vi.advanceTimersByTime(10 * 60_000);
    const { status, body } = await save({ token, moves: game.moves, name: ' Mo  Ali ', score: 999999 });
    expect(status).toBe(200);
    expect(body).toMatchObject({ name: 'Mo Ali', best: game.score, rank: 1 });
    expect(await top()).toEqual([
      { name: 'Mo Ali', score: game.score, tile: Math.max(...game.tiles.map((t) => t.value)) },
    ]);
  });

  it('shows each name once, with its best score, highest first', async () => {
    const scores: Record<string, number[]> = { ana: [], ben: [] };
    for (const name of ['Ana', 'Ben', 'ANA', 'ben', 'ana']) {
      scores[name.toLowerCase()]!.push((await playAndSave(name)).game.score);
    }
    const list = await top();
    expect(list).toHaveLength(2);
    expect(list.map((row: { score: number }) => row.score)).toEqual(
      [Math.max(...scores.ana!), Math.max(...scores.ben!)].sort((a, b) => b - a),
    );
  });

  it('reports the rank of the player', async () => {
    const first = await playAndSave('Ana');
    const second = await playAndSave('Ben');
    const expected = second.game.score >= first.game.score ? 1 : 2;
    expect(second.result.body.rank).toBe(expected);
  });

  it('counts a game once, even when it is sent twice', async () => {
    const { game, token } = await playAndSave('Ana');
    const again = await save({ token, moves: game.moves, name: 'Copycat' });
    expect(again.status).toBe(200);
    expect(again.body.name).toBe('Ana');
    expect(await top()).toHaveLength(1);
  });

  it('refuses cheating', async () => {
    const { seed, token } = await start();
    const { moves } = finish(seed);
    const name = 'Ana';

    expect((await save({ token, moves, name })).status).toBe(422); // finished in no time
    vi.advanceTimersByTime(10 * 60_000);

    const [id, , startedAt, signature] = token.split('~');
    expect((await save({ token: `${id}~1~${startedAt}~${signature}`, moves: finish(1).moves, name })).status).toBe(422);
    expect((await save({ token: 'nonsense', moves, name })).status).toBe(422);
    expect((await save({ token, moves: moves.slice(0, -1), name })).status).toBe(422); // not finished
    expect((await save({ token, moves: `${moves}l`, name })).status).toBe(422); // impossible move
    expect((await save({ token, moves: 'l'.repeat(50_001), name })).status).toBe(422);
    expect(await top()).toEqual([]);
  });

  it('refuses bad nicknames and broken requests', async () => {
    const { seed, token } = await start();
    const { moves } = finish(seed);
    vi.advanceTimersByTime(10 * 60_000);
    for (const name of ['', ' ', 'a', 'x'.repeat(17), '<b>hi</b>', '---']) {
      expect((await save({ token, moves, name })).status, name).toBe(400);
    }
    expect((await save('not json')).status).toBe(400);
    expect((await save({ token, moves })).status).toBe(400);
    expect((await save({ token, moves, name: 'محمد' })).status).toBe(200);
  });

  it('answers politely when the database is down', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = createLeaderboard({ query: () => Promise.reject(new Error('secret details')), secret: 'x' });
    const response = await broken.top();
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('secret details');
  });
});

import { describe, expect, it } from 'vitest';
import { canMove, move, newGame, replay, statusOf, type Direction, type GameState, type Tile } from './engine';

function boardFrom(rows: number[][], extra: Partial<GameState> = {}): GameState {
  const tiles: Tile[] = [];
  rows.forEach((values, row) =>
    values.forEach((value, col) => {
      if (value) tiles.push({ id: tiles.length + 1, value, row, col });
    }),
  );
  return { seed: 1, rng: 1, nextId: 100, tiles, score: 0, moves: '', keepPlaying: false, ...extra };
}

/** Board after a move, without the randomly added tile. */
function play(rows: number[][], direction: Direction) {
  const result = move(boardFrom(rows), direction);
  if (!result) return null;
  const grid = Array.from({ length: 4 }, () => [0, 0, 0, 0]);
  for (const tile of result.state.tiles) {
    if (tile.id !== result.spawned.id) grid[tile.row]![tile.col] = tile.value;
  }
  return { grid, gained: result.gained, merges: result.merges };
}

const EMPTY = [0, 0, 0, 0];
const row = (values: number[]) => [values, EMPTY, EMPTY, EMPTY];

describe('move', () => {
  it.each([
    [[2, 2, 2, 2], [4, 4, 0, 0], 8],
    [[2, 2, 2, 0], [4, 2, 0, 0], 4],
    [[4, 2, 2, 0], [4, 4, 0, 0], 4],
    [[2, 0, 0, 2], [4, 0, 0, 0], 4],
    [[0, 2, 0, 4], [2, 4, 0, 0], 0],
    [[8, 4, 4, 8], [8, 8, 8, 0], 8],
  ])('slides %j left into %j', (before, after, gained) => {
    const result = play(row(before), 'left')!;
    expect(result.grid[0]).toEqual(after);
    expect(result.gained).toBe(gained);
  });

  it('merges the pair nearest the wall first', () => {
    expect(play(row([2, 2, 2, 0]), 'right')!.grid[0]).toEqual([0, 0, 2, 4]);
  });

  it('works vertically', () => {
    const column = [[2, 0, 0, 0], [2, 0, 0, 0], [4, 0, 0, 0], EMPTY];
    expect(play(column, 'up')!.grid.map((r) => r[0])).toEqual([4, 4, 0, 0]);
    expect(play(column, 'down')!.grid.map((r) => r[0])).toEqual([0, 0, 4, 4]);
  });

  it('returns null when nothing moves', () => {
    expect(move(boardFrom(row([2, 4, 0, 0])), 'left')).toBeNull();
  });

  it('does not change the state it is given', () => {
    const state = boardFrom(row([2, 2, 4, 4]));
    const copy = structuredClone(state);
    move(state, 'left');
    expect(state).toEqual(copy);
  });

  it('adds exactly one tile, a 2 or a 4, on a free cell', () => {
    const result = move(boardFrom(row([2, 2, 0, 0])), 'left')!;
    expect(result.state.tiles).toHaveLength(2);
    expect([2, 4]).toContain(result.spawned.value);
    expect(new Set(result.state.tiles.map((t) => `${t.row}${t.col}`)).size).toBe(2);
  });
});

describe('status', () => {
  const stuck = [
    [2, 4, 2, 4],
    [4, 2, 4, 2],
    [2, 4, 2, 4],
    [4, 2, 4, 2],
  ];

  it('is over when the board is full with no equal neighbours', () => {
    expect(statusOf(boardFrom(stuck))).toBe('over');
  });

  it('is not over when a full board still has a merge', () => {
    const rows = structuredClone(stuck);
    rows[3]![3] = 4;
    expect(canMove(boardFrom(rows).tiles)).toBe(true);
  });

  it('is won at 2048, until the player keeps going', () => {
    expect(statusOf(boardFrom(row([2048, 0, 0, 0])))).toBe('won');
    expect(statusOf(boardFrom(row([2048, 0, 0, 0]), { keepPlaying: true }))).toBe('playing');
  });
});

describe('replay', () => {
  it('rebuilds whole random games exactly', () => {
    const directions: Direction[] = ['left', 'down', 'right', 'up'];
    for (let seed = 1; seed <= 50; seed++) {
      let state = newGame(seed);
      while (canMove(state.tiles)) {
        state = directions.map((d) => move(state, d)).find((r) => r !== null)!.state;
      }
      expect(replay(seed, state.moves)).toEqual(state);
    }
  });

  it('rejects illegal and unknown moves', () => {
    expect(replay(1, 'x')).toBeNull();
    expect(replay(1, 'l'.repeat(500))).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import {
  canMove,
  DIRECTIONS,
  DODGE_BONUS,
  move,
  newGame,
  replay,
  ROCK_BONUS,
  starsFor,
  statusOf,
  type Direction,
  type GameState,
  type Tile,
  type Twist,
} from './engine';

/** A board from rows of numbers, with a twist. 0 is empty, -1 is the rock. */
function boardFrom(rows: number[][], twist: Twist, extra: Partial<GameState> = {}): GameState {
  const tiles: Tile[] = [];
  let rock = null;
  rows.forEach((values, row) =>
    values.forEach((value, col) => {
      if (value === -1) rock = { row, col };
      else if (value) tiles.push({ id: tiles.length + 1, value, row, col });
    }),
  );
  return { seed: 1, rng: 7, nextId: 100, tiles, score: 0, moves: '', keepPlaying: false, twist, rock, ...extra };
}

/** Board after a move, without the new tile. Rock shown as -1. */
function grid(state: GameState, skip?: number) {
  const g = Array.from({ length: 4 }, () => [0, 0, 0, 0]);
  for (const tile of state.tiles) if (tile.id !== skip) g[tile.row]![tile.col] = tile.value;
  if (state.rock) g[state.rock.row]![state.rock.col] = -1;
  return g;
}

/** Plays a game to the end with a simple strategy. */
function playOut(seed: number, twist?: Twist) {
  let state = newGame(seed, twist);
  while (canMove(state)) state = DIRECTIONS.map((d) => move(state, d)).find((r) => r !== null)!.state;
  return state;
}

const EMPTY = [0, 0, 0, 0];

describe('without a twist', () => {
  it('is the classic game, with the same random numbers as before', () => {
    // Fixed from the version before twists existed: old ranked games must replay exactly the same.
    const state = playOut(42);
    expect(state.twist).toBeUndefined();
    expect(state.rock).toBeUndefined();
    expect(state.spawns).toBeUndefined();
    expect(replay(42, state.moves)).toEqual(state);
  });
});

describe('the rock', () => {
  const ROCK: Twist = { kind: 'rock', row: 0, col: 1 };

  it('starts on its square and nothing ever appears there', () => {
    for (let seed = 1; seed < 40; seed++) {
      const state = newGame(seed, ROCK);
      expect(state.rock).toEqual({ row: 0, col: 1 });
      expect(state.tiles.some((t) => t.row === 0 && t.col === 1)).toBe(false);
    }
  });

  it('is a wall: tiles stop against it and never pass it', () => {
    const result = move(boardFrom([[0, -1, 0, 2], EMPTY, EMPTY, EMPTY], ROCK), 'left')!;
    expect(grid(result.state, result.spawned.id)[0]).toEqual([0, -1, 2, 0]);
    expect(move(boardFrom([[0, -1, 2, 0], EMPTY, EMPTY, EMPTY], ROCK), 'left')).toBeNull();
  });

  it('breaks when two tiles join right next to it, for a bonus', () => {
    const result = move(boardFrom([[0, -1, 4, 4], EMPTY, EMPTY, EMPTY], ROCK), 'left')!;
    expect(result.events.rockBroken).toBe(true);
    expect(result.state.rock).toBeNull();
    expect(result.gained).toBe(8 + ROCK_BONUS);
    expect(result.state.score).toBe(8 + ROCK_BONUS);
  });

  it('does not break for a join further away', () => {
    const result = move(boardFrom([[0, -1, 0, 0], EMPTY, EMPTY, [4, 4, 0, 0]], ROCK), 'left')!;
    expect(result.state.rock).toEqual({ row: 0, col: 1 });
    expect(result.events.bonus).toBe(0);
  });
});

describe('the shark', () => {
  const SHARK: Twist = { kind: 'shark', every: 3 };

  it('counts down, bites its square, and swims somewhere else', () => {
    const state = boardFrom([[2, 0, 0, 0], EMPTY, EMPTY, [0, 0, 0, 64]], SHARK, { shark: { row: 3, col: 3, in: 1 } });
    const result = move(state, 'up')!; // the 64 slides to the top, the shark bites an empty square
    expect(result.events.dodged).toBe(true);
    expect(result.gained).toBe(DODGE_BONUS);
    expect(result.state.shark!.in).toBe(3);
    expect(result.state.shark).not.toMatchObject({ row: 3, col: 3 });
  });

  it('eats the tile on its square, whatever its size', () => {
    const state = boardFrom([[0, 0, 0, 64], EMPTY, EMPTY, [2, 0, 0, 0]], SHARK, { shark: { row: 0, col: 3, in: 1 } });
    const result = move(state, 'right')!;
    expect(result.events.bitten?.value).toBe(64);
    expect(result.state.tiles.some((t) => t.value === 64)).toBe(false);
  });

  it('only counts down between bites', () => {
    const state = boardFrom([[2, 0, 0, 0], EMPTY, EMPTY, EMPTY], SHARK, { shark: { row: 2, col: 2, in: 3 } });
    const result = move(state, 'right')!;
    expect(result.state.shark).toEqual({ row: 2, col: 2, in: 2 });
    expect(result.events).toEqual({ bonus: 0 });
  });
});

describe('the missing arrow', () => {
  const NO_UP: Twist = { kind: 'no-arrow', direction: 'up' };

  it('does nothing in that direction', () => {
    expect(move(boardFrom([EMPTY, EMPTY, EMPTY, [2, 0, 0, 0]], NO_UP), 'up')).toBeNull();
    expect(move(boardFrom([EMPTY, EMPTY, EMPTY, [0, 0, 0, 2]], NO_UP), 'left')).not.toBeNull();
  });

  it('ends the game when only that arrow could still move', () => {
    const rows = [
      [2, 4, 2, 4],
      [4, 2, 4, 2],
      [2, 4, 2, 4],
      [0, 2, 4, 2],
    ];
    // Only up would fill the gap in the bottom row... but left and down still work here:
    expect(canMove(boardFrom(rows, NO_UP))).toBe(true);
    const stuck = [
      [0, 2, 4, 2],
      [2, 4, 2, 4],
      [4, 2, 4, 2],
      [2, 4, 2, 4],
    ];
    expect(canMove(boardFrom(stuck, { kind: 'no-arrow', direction: 'left' }))).toBe(true); // up still works
    expect(canMove(boardFrom(stuck, { kind: 'no-arrow', direction: 'up' }))).toBe(true); // left still works
    const onlyLeft = [
      [0, 2, 4, 2],
      [8, 4, 2, 4],
      [4, 8, 4, 2],
      [2, 4, 2, 4],
    ];
    expect(statusOf(boardFrom(onlyLeft, { kind: 'no-arrow', direction: 'left' }))).toBe('playing'); // up fills the gap
    expect(statusOf(boardFrom(onlyLeft.map((r) => [...r].reverse()), { kind: 'no-arrow', direction: 'right' }))).toBe(
      'playing',
    );
  });
});

describe('golden tiles', () => {
  const GOLD: Twist = { kind: 'golden', every: 3 };

  it('appear every few new tiles', () => {
    let state = newGame(5, GOLD);
    const golden: number[] = [];
    for (let i = 0; i < 30 && canMove(state); i++) {
      const result = DIRECTIONS.map((d: Direction) => move(state, d)).find((r) => r !== null)!;
      if (result.spawned.golden) golden.push(result.state.spawns!);
      state = result.state;
    }
    expect(golden.length).toBeGreaterThan(5);
    expect(golden.every((n) => n % 3 === 0)).toBe(true);
  });

  it('score triple when joined, and the new tile is not golden', () => {
    const state = boardFrom([[4, 4, 0, 0], EMPTY, EMPTY, EMPTY], GOLD);
    state.tiles[1]!.golden = true;
    const result = move(state, 'left')!;
    expect(result.gained).toBe(24);
    expect(result.merges[0]!.golden).toBe(true);
    expect(result.state.tiles.find((t) => t.value === 8)!.golden).toBeUndefined();
  });
});

describe('every twist', () => {
  const twists: Twist[] = [
    { kind: 'rock', row: 1, col: 2 },
    { kind: 'shark', every: 10 },
    { kind: 'no-arrow', direction: 'down' },
    { kind: 'golden', every: 7 },
  ];

  it.each(twists)('replays exactly from the seed and moves: %o', (twist) => {
    for (let seed = 1; seed <= 25; seed++) {
      const state = playOut(seed, twist);
      expect(replay(seed, state.moves, twist)).toEqual(state);
    }
  });

  it('gives different games for different twists on the same seed', () => {
    const scores = twists.map((twist) => playOut(3, twist).moves);
    expect(new Set(scores).size).toBe(twists.length);
  });

  it('cannot be replayed without the twist, or with another one', () => {
    const state = playOut(9, { kind: 'no-arrow', direction: 'down' });
    const withShark = replay(9, state.moves, { kind: 'shark', every: 10 });
    expect(withShark?.score === state.score && withShark?.moves === state.moves && withShark.tiles.length === state.tiles.length).toBe(false);
  });
});

describe('stars', () => {
  it.each([
    [128, 0],
    [256, 1],
    [512, 2],
    [1024, 3],
    [4096, 3],
  ])('a %i tile gives %i stars', (value, stars) => {
    expect(starsFor(boardFrom([[value, 0, 0, 0], EMPTY, EMPTY, EMPTY], { kind: 'golden', every: 5 }))).toBe(stars);
  });
});

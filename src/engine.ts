/**
 * Pure game rules. No DOM, no storage, no Math.random.
 *
 * Every game is fully determined by its seed and its list of moves, so a score
 * can be re-checked anywhere by replaying it (see `replay`).
 */

export const SIZE = 4;
export const GOAL = 2048;

export type Direction = 'up' | 'down' | 'left' | 'right';
export type Status = 'playing' | 'won' | 'over';

export interface Tile {
  id: number;
  value: number;
  row: number;
  col: number;
}

export interface GameState {
  seed: number;
  /** Current state of the random generator. */
  rng: number;
  nextId: number;
  tiles: Tile[];
  score: number;
  /** One letter per move: u, d, l, r. */
  moves: string;
  /** True once the player chose to continue past 2048. */
  keepPlaying: boolean;
}

export interface Merge {
  /** Tile that stays on the board and doubles. */
  survivorId: number;
  /** Tile that slides into the survivor and disappears. */
  absorbedId: number;
  row: number;
  col: number;
  value: number;
}

export interface MoveResult {
  state: GameState;
  merges: Merge[];
  spawned: Tile;
  gained: number;
}

const LETTERS: Record<Direction, string> = { up: 'u', down: 'd', left: 'l', right: 'r' };
const FROM_LETTER: Record<string, Direction> = { u: 'up', d: 'down', l: 'left', r: 'right' };

/** mulberry32: returns a number in [0, 1) and the next generator state. */
function random(state: number): [value: number, next: number] {
  const next = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(next ^ (next >>> 15), 1 | next);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return [((t ^ (t >>> 14)) >>> 0) / 4294967296, next];
}

function toGrid(tiles: Tile[]): (Tile | undefined)[][] {
  const grid: (Tile | undefined)[][] = Array.from({ length: SIZE }, () => new Array(SIZE).fill(undefined));
  for (const tile of tiles) grid[tile.row]![tile.col] = tile;
  return grid;
}

/** Adds a 2 (90%) or a 4 (10%) in a random empty cell. The board must have one. */
function spawn(state: GameState): { state: GameState; tile: Tile } {
  const grid = toGrid(state.tiles);
  const empty: { row: number; col: number }[] = [];
  for (let row = 0; row < SIZE; row++) {
    for (let col = 0; col < SIZE; col++) {
      if (!grid[row]![col]) empty.push({ row, col });
    }
  }
  const [pickCell, afterCell] = random(state.rng);
  const [pickValue, rng] = random(afterCell);
  const cell = empty[Math.floor(pickCell * empty.length)]!;
  const tile: Tile = { id: state.nextId, value: pickValue < 0.9 ? 2 : 4, ...cell };
  return { state: { ...state, rng, nextId: state.nextId + 1, tiles: [...state.tiles, tile] }, tile };
}

export function newGame(seed: number): GameState {
  const empty: GameState = {
    seed,
    rng: seed | 0,
    nextId: 1,
    tiles: [],
    score: 0,
    moves: '',
    keepPlaying: false,
  };
  return spawn(spawn(empty).state).state;
}

/** Plays one move. Returns null when nothing on the board can move that way. */
export function move(state: GameState, direction: Direction): MoveResult | null {
  const grid = toGrid(state.tiles);
  const vertical = direction === 'up' || direction === 'down';
  const reversed = direction === 'right' || direction === 'down';

  // `position` 0 is the cell against the wall the tiles are sliding towards.
  const cellAt = (line: number, position: number) => {
    const p = reversed ? SIZE - 1 - position : position;
    return vertical ? { row: p, col: line } : { row: line, col: p };
  };

  const tiles: Tile[] = [];
  const merges: Merge[] = [];
  let gained = 0;
  let changed = false;

  for (let line = 0; line < SIZE; line++) {
    let target = 0;
    let previous: Tile | null = null; // last placed tile that may still merge

    for (let position = 0; position < SIZE; position++) {
      const from = cellAt(line, position);
      const tile = grid[from.row]![from.col];
      if (!tile) continue;

      if (previous && previous.value === tile.value) {
        previous.value *= 2;
        gained += previous.value;
        merges.push({
          survivorId: previous.id,
          absorbedId: tile.id,
          row: previous.row,
          col: previous.col,
          value: previous.value,
        });
        previous = null; // a tile merges at most once per move
        changed = true;
        continue;
      }

      const placed: Tile = { ...tile, ...cellAt(line, target) };
      if (target !== position) changed = true;
      tiles.push(placed);
      previous = placed;
      target++;
    }
  }

  if (!changed) return null;

  const { state: next, tile: spawned } = spawn({
    ...state,
    tiles,
    score: state.score + gained,
    moves: state.moves + LETTERS[direction],
  });
  return { state: next, merges, spawned, gained };
}

export function canMove(tiles: Tile[]): boolean {
  if (tiles.length < SIZE * SIZE) return true;
  const grid = toGrid(tiles);
  return tiles.some(
    ({ row, col, value }) => grid[row]![col + 1]?.value === value || grid[row + 1]?.[col]?.value === value,
  );
}

export function statusOf(state: GameState): Status {
  if (!state.keepPlaying && state.tiles.some((tile) => tile.value >= GOAL)) return 'won';
  return canMove(state.tiles) ? 'playing' : 'over';
}

/** Rebuilds a game from its seed and moves. Returns null if any move is illegal. */
export function replay(seed: number, moves: string): GameState | null {
  let state = newGame(seed);
  for (const letter of moves) {
    const direction = FROM_LETTER[letter];
    const result = direction && move(state, direction);
    if (!result) return null;
    state = result.state;
  }
  return state;
}

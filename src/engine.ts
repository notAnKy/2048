/**
 * Pure game rules. No DOM, no storage, no Math.random.
 *
 * Every game is fully determined by its seed, its twist and its list of moves,
 * so a score can be re-checked anywhere by replaying it (see `replay`).
 *
 * Twists change the rules for the Daily Challenge only. Without one, the game
 * is exactly classic 2048, down to the same random numbers.
 */

export const SIZE = 4;
export const GOAL = 2048;

export type Direction = 'up' | 'down' | 'left' | 'right';
export type Status = 'playing' | 'won' | 'over';

export const DIRECTIONS: Direction[] = ['up', 'down', 'left', 'right'];

export interface Cell {
  row: number;
  col: number;
}

/** The day's special rule. */
export type Twist =
  /** Every `every` moves the shark bites its square, then swims to another. */
  | { kind: 'shark'; every: number }
  /** A rock fills one square until two tiles are joined right next to it. */
  | ({ kind: 'rock' } & Cell)
  /** One arrow does nothing all day. */
  | { kind: 'no-arrow'; direction: Direction }
  /** Every `every`-th new tile is golden, and joining it scores triple. */
  | { kind: 'golden'; every: number };

/** Bonus points for beating a twist. */
export const ROCK_BONUS = 100;
export const DODGE_BONUS = 50;

export interface Tile extends Cell {
  id: number;
  value: number;
  golden?: true;
}

export interface Shark extends Cell {
  /** Moves left until it bites. */
  in: number;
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
  twist?: Twist;
  /** Where the rock still is. Null once it is broken. */
  rock?: Cell | null;
  shark?: Shark;
  /** How many tiles have appeared, for golden tiles. */
  spawns?: number;
}

export interface Merge extends Cell {
  /** Tile that stays on the board and doubles. */
  survivorId: number;
  /** Tile that slides into the survivor and disappears. */
  absorbedId: number;
  value: number;
  /** A golden tile was part of it, so it scored triple. */
  golden: boolean;
}

/** What the twist did during a move. */
export interface TwistEvents {
  /** The tile the shark ate. */
  bitten?: Tile;
  /** The shark bit an empty square. */
  dodged?: boolean;
  rockBroken?: boolean;
  /** Points from beating the twist, already in `gained`. */
  bonus: number;
}

export interface MoveResult {
  state: GameState;
  merges: Merge[];
  spawned: Tile;
  /** All points from this move, bonuses included. */
  gained: number;
  events: TwistEvents;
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

const same = (a: Cell | null | undefined, b: Cell) => !!a && a.row === b.row && a.col === b.col;
const nextTo = (a: Cell, b: Cell) => Math.abs(a.row - b.row) + Math.abs(a.col - b.col) === 1;

/** Adds a 2 (90%) or a 4 (10%) in a random empty cell. The board must have one. */
function spawn(state: GameState): { state: GameState; tile: Tile } {
  const grid = toGrid(state.tiles);
  const empty: Cell[] = [];
  for (let row = 0; row < SIZE; row++) {
    for (let col = 0; col < SIZE; col++) {
      if (!grid[row]![col] && !same(state.rock, { row, col })) empty.push({ row, col });
    }
  }
  const [pickCell, afterCell] = random(state.rng);
  const [pickValue, rng] = random(afterCell);
  const cell = empty[Math.floor(pickCell * empty.length)]!;
  const tile: Tile = { id: state.nextId, value: pickValue < 0.9 ? 2 : 4, ...cell };
  const next: GameState = { ...state, rng, nextId: state.nextId + 1, tiles: [...state.tiles, tile] };

  if (state.twist?.kind === 'golden') {
    next.spawns = (state.spawns ?? 0) + 1;
    if (next.spawns % state.twist.every === 0) tile.golden = true;
  }
  return { state: next, tile };
}

/** Sends the shark to a random square other than the one it is on. */
function swim(state: GameState, every: number): GameState {
  const [pick, rng] = random(state.rng);
  const choices: Cell[] = [];
  for (let row = 0; row < SIZE; row++) {
    for (let col = 0; col < SIZE; col++) {
      if (!same(state.shark, { row, col }) && !same(state.rock, { row, col })) choices.push({ row, col });
    }
  }
  return { ...state, rng, shark: { ...choices[Math.floor(pick * choices.length)]!, in: every } };
}

export function newGame(seed: number, twist?: Twist): GameState {
  let state: GameState = {
    seed,
    rng: seed | 0,
    nextId: 1,
    tiles: [],
    score: 0,
    moves: '',
    keepPlaying: false,
  };
  if (twist) {
    state.twist = twist;
    if (twist.kind === 'rock') state.rock = { row: twist.row, col: twist.col };
  }
  state = spawn(spawn(state).state).state;
  if (twist?.kind === 'shark') state = swim(state, twist.every);
  return state;
}

/** True when today's twist turns this arrow off. */
export const isBlocked = (state: GameState, direction: Direction) =>
  state.twist?.kind === 'no-arrow' && state.twist.direction === direction;

/** Slides and joins the tiles, without anything appearing. Null if nothing would change. */
function slide(state: GameState, direction: Direction) {
  if (isBlocked(state, direction)) return null;
  const grid = toGrid(state.tiles);
  const vertical = direction === 'up' || direction === 'down';
  const reversed = direction === 'right' || direction === 'down';

  // `position` 0 is the cell against the wall the tiles are sliding towards.
  const cellAt = (line: number, position: number): Cell => {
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
      if (same(state.rock, from)) {
        // The rock is a wall: tiles beyond it stop against it.
        target = position + 1;
        previous = null;
        continue;
      }
      const tile = grid[from.row]![from.col];
      if (!tile) continue;

      if (previous && previous.value === tile.value) {
        const golden = !!(previous.golden || tile.golden);
        previous.value *= 2;
        gained += golden ? previous.value * 3 : previous.value;
        delete previous.golden;
        merges.push({
          survivorId: previous.id,
          absorbedId: tile.id,
          row: previous.row,
          col: previous.col,
          value: previous.value,
          golden,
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
  return changed ? { tiles, merges, gained } : null;
}

/** Plays one move. Returns null when nothing on the board can move that way. */
export function move(state: GameState, direction: Direction): MoveResult | null {
  const slid = slide(state, direction);
  if (!slid) return null;

  let next: GameState = { ...state, tiles: slid.tiles, moves: state.moves + LETTERS[direction] };
  const events: TwistEvents = { bonus: 0 };

  if (state.rock && slid.merges.some((merge) => nextTo(merge, state.rock!))) {
    next.rock = null;
    events.rockBroken = true;
    events.bonus += ROCK_BONUS;
  }

  const twist = state.twist;
  if (twist?.kind === 'shark' && state.shark) {
    const shark = { ...state.shark, in: state.shark.in - 1 };
    next.shark = shark;
    if (shark.in <= 0) {
      const bitten = next.tiles.find((tile) => same(shark, tile));
      if (bitten) {
        next.tiles = next.tiles.filter((tile) => tile !== bitten);
        events.bitten = bitten;
      } else {
        events.dodged = true;
        events.bonus += DODGE_BONUS;
      }
      next = swim(next, twist.every);
    }
  }

  const gained = slid.gained + events.bonus;
  next.score = state.score + gained;
  const { state: after, tile: spawned } = spawn(next);
  return { state: after, merges: slid.merges, spawned, gained, events };
}

/**
 * True if any move is left. Give the whole state when a twist may be on;
 * a list of tiles is judged by the classic rules.
 */
export function canMove(game: GameState | Tile[]): boolean {
  if (!Array.isArray(game)) {
    if (!game.twist) return canMove(game.tiles);
    return DIRECTIONS.some((direction) => slide(game, direction) !== null);
  }
  if (game.length < SIZE * SIZE) return true;
  const grid = toGrid(game);
  return game.some(({ row, col, value }) => grid[row]![col + 1]?.value === value || grid[row + 1]?.[col]?.value === value);
}

export function statusOf(state: GameState): Status {
  if (!state.keepPlaying && state.tiles.some((tile) => tile.value >= GOAL)) return 'won';
  return canMove(state) ? 'playing' : 'over';
}

/** Stars for a Daily Challenge, from the biggest tile made: 256, 512 and 1024. */
export function starsFor(state: GameState): number {
  const top = Math.max(0, ...state.tiles.map((tile) => tile.value));
  return top >= 1024 ? 3 : top >= 512 ? 2 : top >= 256 ? 1 : 0;
}

/** Rebuilds a game from its seed, twist and moves. Returns null if any move is illegal. */
export function replay(seed: number, moves: string, twist?: Twist): GameState | null {
  let state = newGame(seed, twist);
  for (const letter of moves) {
    const direction = FROM_LETTER[letter];
    const result = direction && move(state, direction);
    if (!result) return null;
    state = result.state;
  }
  return state;
}

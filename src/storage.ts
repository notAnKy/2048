import { replay, SIZE, type GameState, type Twist } from './engine';

const PREFIX = '2048:';

export interface ClassicGame {
  state: GameState;
  history: GameState[];
}

interface Place {
  /** The player's best score in that period. */
  best: number;
  rank: number;
}

/** Where a saved score landed. Ranked scores have a month and all time; daily ones have their day. */
export interface Placement {
  name: string;
  month?: Place | null;
  all?: Place;
  today?: Place;
  day?: string;
}

/** A Ranked or Daily game, dealt by the server. */
export interface RankedGame {
  state: GameState;
  /** The day of a Daily Challenge game, as "2026-12-17". */
  day?: string;
  /** The day's twist, part of the rules the game is replayed with. */
  twist?: Twist;
  /** Signed by the server; proves which seed this game was dealt. */
  token: string;
  /** Milliseconds before each move, so the server can tell people from scripts. */
  gaps: number[];
  /** Set once the score is on the leaderboard. */
  placement: Placement | null;
}

/** Storage can be blocked or full (private windows); the game must still run. */
export function save(key: string, value: string): void {
  try {
    localStorage.setItem(PREFIX + key, value);
  } catch {
    // Nothing to do: the game simply is not remembered.
  }
}

export function load(key: string): string | null {
  try {
    return localStorage.getItem(PREFIX + key);
  } catch {
    return null;
  }
}

const isCell = (n: unknown) => Number.isInteger(n) && (n as number) >= 0 && (n as number) < SIZE;

function isGameState(value: unknown): value is GameState {
  if (typeof value !== 'object' || value === null) return false;
  const state = value as Partial<GameState>;
  if (![state.seed, state.rng, state.nextId, state.score].every(Number.isInteger)) return false;
  if (typeof state.moves !== 'string' || typeof state.keepPlaying !== 'boolean') return false;
  if (!Array.isArray(state.tiles) || state.tiles.length < 2) return false;

  const cells = new Set<number>();
  const ids = new Set<number>();
  for (const tile of state.tiles) {
    if (!tile || !isCell(tile.row) || !isCell(tile.col) || !Number.isInteger(tile.id)) return false;
    if (!Number.isInteger(tile.value) || tile.value < 2 || !Number.isInteger(Math.log2(tile.value))) return false;
    cells.add(tile.row * SIZE + tile.col);
    ids.add(tile.id);
  }
  return cells.size === state.tiles.length && ids.size === state.tiles.length;
}

export function loadClassic(): ClassicGame | null {
  try {
    const saved = JSON.parse(load('game') ?? 'null') as Partial<ClassicGame> | null;
    if (!saved || !isGameState(saved.state)) return null;
    const history = Array.isArray(saved.history) ? saved.history.filter(isGameState) : [];
    return { state: saved.state, history };
  } catch {
    return null;
  }
}

export const saveClassic = (game: ClassicGame) => save('game', JSON.stringify(game));

/**
 * The secret that proves nicknames saved from this browser are ours. It is made
 * on first use and only ever sent to our own server.
 */
export function playerKey(): string {
  const known = load('player');
  if (known && /^[0-9a-f]{64}$/.test(known)) return known;
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const key = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  save('player', key);
  return key;
}

export type Online = 'ranked' | 'daily';

/** Ranked and Daily games are rebuilt from their moves, exactly as the server will do. */
export function loadOnline(kind: Online): RankedGame | null {
  try {
    const { seed, moves, keepPlaying, token, gaps, placement, day, twist } = JSON.parse(load(kind) ?? '{}');
    if (!Number.isInteger(seed) || typeof moves !== 'string' || typeof token !== 'string') return null;
    if (!Array.isArray(gaps) || gaps.length !== moves.length) return null;
    const rules = kind === 'daily' && twist && typeof twist.kind === 'string' ? (twist as Twist) : undefined;
    const state = replay(seed, moves, rules);
    if (!state) return null;
    return {
      state: { ...state, keepPlaying: keepPlaying === true },
      token,
      gaps,
      placement: placement?.all || placement?.today ? placement : null,
      ...(kind === 'daily' && typeof day === 'string' ? { day } : {}),
      ...(rules ? { twist: rules } : {}),
    };
  } catch {
    return null;
  }
}

export function saveOnline(kind: Online, { state, token, gaps, placement, day, twist }: RankedGame): void {
  const { seed, moves, keepPlaying } = state;
  save(kind, JSON.stringify({ seed, moves, keepPlaying, token, gaps, placement, day, twist }));
}

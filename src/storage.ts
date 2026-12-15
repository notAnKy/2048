import { SIZE, type GameState } from './engine';

const PREFIX = '2048:';

export interface SavedGame {
  state: GameState;
  history: GameState[];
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

export function loadGame(): SavedGame | null {
  try {
    const saved = JSON.parse(load('game') ?? 'null') as Partial<SavedGame> | null;
    if (!saved || !isGameState(saved.state)) return null;
    const history = Array.isArray(saved.history) ? saved.history.filter(isGameState) : [];
    return { state: saved.state, history };
  } catch {
    return null;
  }
}

export const saveGame = (game: SavedGame) => save('game', JSON.stringify(game));

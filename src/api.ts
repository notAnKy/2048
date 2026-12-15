import type { Placement } from './storage';

export interface LeaderRow {
  name: string;
  score: number;
  tile: number;
}

/** Calls the server. Every failure becomes an Error with a message fit to show. */
async function call<T>(path: string, options?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, { ...options, signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new Error('Can’t reach the server. Check your connection and try again.');
  }
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) {
    throw new Error(body?.error ?? 'The leaderboard is not available right now. Try again in a moment.');
  }
  return body as T;
}

export const startRanked = () => call<{ seed: number; token: string }>('/api/start', { method: 'POST' });

/** Best scores of this month and of all time. */
export interface Boards {
  month: LeaderRow[];
  all: LeaderRow[];
}

export const fetchBoards = () => call<Boards>('/api/scores');

export const submitScore = (game: { token: string; moves: string; name: string; player: string }) =>
  call<{ placement: Placement; boards: Boards }>('/api/scores', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(game),
  });

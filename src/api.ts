import type { Twist } from './engine';
import type { Placement } from './storage';

export interface LeaderRow {
  name: string;
  score: number;
  tile: number;
}

/** A refusal from the server, with a message fit to show. */
export class ApiError extends Error {
  /** The player's current name, when the server wants to be sure about changing it. */
  readonly from: string | undefined;

  constructor(message: string, from?: string) {
    super(message);
    this.from = from;
  }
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
    throw new ApiError(
      body?.error ?? 'The leaderboard is not available right now. Try again in a moment.',
      body?.from,
    );
  }
  return body as T;
}

const post = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

/** What the server deals: a game, or for the Daily Challenge news that it was already played today. */
export interface Deal {
  twist?: Twist;
  seed?: number;
  token?: string;
  day?: string;
  done?: Placement;
}

/**
 * Asks for a new Ranked game, or today's Daily Challenge, which only this
 * browser can save. `hello` tells the server the player is still around.
 */
export const startGame = (player: string, hello: boolean, daily: boolean) =>
  call<Deal>('/api/start', post({ player, hello, daily }));

/** Best scores of today's challenge, this month and all time. */
export interface Boards {
  today?: LeaderRow[];
  month: LeaderRow[];
  all: LeaderRow[];
}

export const fetchBoards = () => call<Boards>('/api/scores');

export interface Submission {
  token: string;
  moves: string;
  /** Milliseconds before each move. */
  gaps: number[];
  name: string;
  player: string;
  /** The player has confirmed that this is their new name. */
  rename?: boolean;
}

export const submitScore = (game: Submission) =>
  call<{ placement: Placement; boards: Boards }>('/api/scores', post(game));

const profile = <T>(player: string, body: object) => call<T>('/api/player', post({ player, ...body }));

export const whoAmI = async (player: string) => (await profile<{ name: string | null }>(player, {})).name;

export const changeName = (player: string, name: string) =>
  profile<{ name: string; boards: Boards }>(player, { action: 'rename', name });

/** A one-time code for playing under the same name on another device. */
export const newCode = async (player: string) => (await profile<{ code: string }>(player, { action: 'new-code' })).code;

export const useCode = (player: string, code: string) =>
  profile<{ name: string; boards: Boards }>(player, { action: 'use-code', code });

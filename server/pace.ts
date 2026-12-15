/**
 * Refuses games played at a speed no hands can reach. It must never refuse a
 * person: someone mashing both sets of keys with two hands easily passes 20
 * moves a second, and being fast does not help anyone score.
 *
 * Rhythm is deliberately not judged. Measured in a real browser, a simple bot's
 * timing varies about as much as a very steady person's.
 *
 * Browsers report these times themselves, so a determined cheat can invent
 * them; but they must still fit in the real time since the server dealt the
 * game, which the server measures itself.
 */

/** 200 moves a second, kept up for a whole game. */
const MIN_AVERAGE_MS = 5;
const CLOCK_SLACK_MS = 2_000;

/** Returns why the pace is not believable, or null when it is. */
export function checkPace(gaps: unknown, moves: number, elapsed: number): string | null {
  const unreadable = 'This game could not be checked.';
  if (!Array.isArray(gaps) || gaps.length !== moves) return unreadable;
  if (!gaps.every((gap) => Number.isInteger(gap) && gap >= 0)) return unreadable;

  const total = (gaps as number[]).reduce((sum, gap) => sum + gap, 0);
  if (total > elapsed + CLOCK_SLACK_MS) return unreadable;
  return total < moves * MIN_AVERAGE_MS ? 'This game was played too fast to count.' : null;
}

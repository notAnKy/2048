/**
 * Checks that a game was played at the speed, and with the unevenness, of a
 * person. Browsers report these times themselves, so a determined cheat can
 * invent them; but invented times must still add up to the real time that has
 * passed since the server dealt the game, which the server measures itself.
 */

/** Over a whole game, faster than this per move is not possible by hand. */
const MIN_AVERAGE_MS = 60;
/** Short bursts may be quicker, but not for this many moves in a row. */
const BURST_MOVES = 50;
const MIN_BURST_MS = 50 * BURST_MOVES;
/** A person's rhythm always varies. A script's hardly does. */
const RHYTHM_MOVES = 100;
const MIN_VARIATION = 0.04;

const CLOCK_SLACK_MS = 2_000;

/** Returns why the pace is not believable, or null when it is. */
export function checkPace(gaps: unknown, moves: number, elapsed: number): string | null {
  const unreadable = 'This game could not be checked.';
  if (!Array.isArray(gaps) || gaps.length !== moves) return unreadable;
  if (!gaps.every((gap) => Number.isInteger(gap) && gap >= 0)) return unreadable;
  const times = gaps as number[];

  const tooFast = 'This game was played too fast to count.';
  if (elapsed < moves * MIN_AVERAGE_MS) return tooFast;
  if (times.reduce((sum, gap) => sum + gap, 0) > elapsed + CLOCK_SLACK_MS) return unreadable;

  let burst = 0;
  for (let i = 0; i < moves; i++) {
    burst += times[i]! - (i >= BURST_MOVES ? times[i - BURST_MOVES]! : 0);
    if (i >= BURST_MOVES - 1 && burst < MIN_BURST_MS) return tooFast;
  }

  if (moves >= RHYTHM_MOVES) {
    // The middle half of the gaps, so pauses to think do not hide a steady beat.
    const sorted = [...times].sort((a, b) => a - b);
    const at = (part: number) => sorted[Math.floor(moves * part)]!;
    if (at(0.75) - at(0.25) < at(0.5) * MIN_VARIATION) return 'This game doesn’t look like it was played by hand.';
  }
  return null;
}

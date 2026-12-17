/** Days follow UTC, so everyone's Daily Challenge changes at the same moment. */

const DAY_MS = 86_400_000;

/** "2026-12-17" in UTC. */
export const todayUTC = () => new Date().toISOString().slice(0, 10);

/** "A new challenge starts in 5 h 12 min." */
export function nextChallenge(): string {
  const left = DAY_MS - (Date.now() % DAY_MS);
  const hours = Math.floor(left / 3_600_000);
  const minutes = Math.max(1, Math.ceil((left % 3_600_000) / 60_000));
  const time = hours ? `${hours} h ${minutes === 60 ? 0 : minutes} min` : `${minutes} min`;
  return `A new challenge starts in ${time}.`;
}

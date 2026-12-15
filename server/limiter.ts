/**
 * A request limit kept in memory. Each running copy of the server counts on its
 * own, so it is a first line of defence that costs nothing; saved scores are
 * also counted in the database.
 */
export function createLimiter(windowMs: number) {
  let windowStart = 0;
  let hits = new Map<string, number>();

  return (key: string, max: number): boolean => {
    const now = Date.now();
    if (now - windowStart >= windowMs) {
      windowStart = now;
      hits = new Map();
    }
    const count = (hits.get(key) ?? 0) + 1;
    hits.set(key, count);
    return count <= max;
  };
}

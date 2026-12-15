const MINUTE = 60_000;
/** Asking this many times over the limit is an attack, not an impatient player. */
const ABUSE_FACTOR = 5;
const BLOCK_MS = 10 * MINUTE;
/** Keeps memory bounded if an attack comes from very many addresses. */
const MAX_TRACKED = 20_000;

/**
 * The network an address belongs to. One IPv6 customer gets a huge block of
 * addresses (a /64), so those are counted together.
 */
export function networkOf(address: string): string {
  if (!address.includes(':')) return address;
  const [head = '', tail = ''] = address.toLowerCase().split('::');
  const start = head.split(':').filter(Boolean);
  const end = tail.split(':').filter(Boolean);
  const gap = address.includes('::') ? Math.max(0, 8 - start.length - end.length) : 0;
  const groups = [...start, ...new Array<string>(gap).fill('0'), ...end];
  return groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, '')).join(':');
}

/**
 * Limits requests per minute and shuts out addresses that keep hammering. It
 * lives in memory: each running copy of the server counts on its own, which
 * costs nothing and never touches the database. Saved scores are also counted
 * there.
 */
export function createLimiter() {
  let windowStart = 0;
  let hits = new Map<string, number>();
  const blockedUntil = new Map<string, number>();

  return (address: string, action: string, max: number): boolean => {
    const now = Date.now();
    const network = networkOf(address);
    if (now - windowStart >= MINUTE) {
      windowStart = now;
      hits = new Map();
      for (const [key, until] of blockedUntil) if (until <= now) blockedUntil.delete(key);
    }
    if ((blockedUntil.get(network) ?? 0) > now) return false;

    const key = `${action} ${network}`;
    const count = (hits.get(key) ?? 0) + 1;
    if (count === 1 && hits.size >= MAX_TRACKED) return false;
    hits.set(key, count);
    if (count > max * ABUSE_FACTOR) blockedUntil.set(network, now + BLOCK_MS);
    return count <= max;
  };
}

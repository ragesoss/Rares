/** Whoever has one IPv6 address has a whole /64 of them, so that is what counts as one visitor's address. */
export function networkOf(address: string): string {
  // IPv4 is fine as it is, and so is IPv4 dressed up as ::ffff:192.0.2.1.
  if (!address.includes(':') || address.includes('.')) return address;
  const [head = '', tail] = address.split('::');
  const [start, end] = [head, tail ?? ''].map((part) => part.split(':').filter(Boolean)) as [string[], string[]];
  const zeros = tail === undefined ? [] : Array<string>(Math.max(0, 8 - start.length - end.length)).fill('0');
  return [...start, ...zeros, ...end].slice(0, 4).join(':');
}

/** A small in-memory rate limiter. Keys live only as long as their window and are never written down. */
export function createLimiter(now: () => number) {
  const windows = new Map<string, { count: number; until: number }>();
  let sweepAt = 0;
  return function allow(key: string, limit: number, windowMs: number): boolean {
    const time = now();
    if (time > sweepAt) {
      for (const [name, window] of windows) if (window.until <= time) windows.delete(name);
      sweepAt = time + 60_000;
    }
    const window = windows.get(key);
    if (!window || window.until <= time) {
      windows.set(key, { count: 1, until: time + windowMs });
      return true;
    }
    window.count++;
    return window.count <= limit;
  };
}

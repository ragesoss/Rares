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

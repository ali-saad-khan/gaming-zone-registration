/**
 * Small in-memory sliding-window limiter.
 *
 * LIMITATION: state lives in the memory of one server instance. On Vercel (serverless)
 * every instance has its own counter and instances are created and discarded at will,
 * so this slows down a casual spammer or a stuck retry loop but is NOT a global limit
 * and does not stop a determined attacker. A global limit would need shared storage
 * (for example Upstash Redis or Vercel KV), which this MVP deliberately avoids.
 */
export function createRateLimiter(limit: number, windowMs: number) {
  const hits = new Map<string, number[]>();

  return {
    /** Returns true when the request is allowed. */
    allow(key: string, now = Date.now()): boolean {
      const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
      if (recent.length >= limit) {
        hits.set(key, recent);
        return false;
      }
      recent.push(now);
      hits.set(key, recent);
      if (hits.size > 5000) {
        for (const [k, v] of hits) if (v.every((t) => now - t >= windowMs)) hits.delete(k);
      }
      return true;
    },
    reset() {
      hits.clear();
    },
  };
}

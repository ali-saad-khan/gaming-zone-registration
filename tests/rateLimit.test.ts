import { describe, expect, it } from "vitest";
import { createRateLimiter } from "@/lib/rateLimit";

describe("rate limiter", () => {
  it("blocks after the limit and recovers after the window", () => {
    const l = createRateLimiter(2, 1000);
    expect(l.allow("ip", 0)).toBe(true);
    expect(l.allow("ip", 10)).toBe(true);
    expect(l.allow("ip", 20)).toBe(false);
    expect(l.allow("other", 20)).toBe(true);
    expect(l.allow("ip", 1500)).toBe(true);
  });
});

import { vi } from "vitest";
import { randomUUID } from "node:crypto";

export const validBody = (over: Record<string, unknown> = {}) => ({
  fullName: "Alex Morgan",
  phone: "+1 555 123 4567",
  email: "Alex@Example.com",
  marketingConsent: false,
  clientToken: randomUUID(),
  ...over,
});

export function jsonRequest(body: unknown, headers: Record<string, string> = {}, raw?: string) {
  return new Request("https://zone.example/api/register", {
    method: "POST",
    headers: { "content-type": "application/json", host: "zone.example", "x-forwarded-for": "203.0.113.9", ...headers },
    body: raw ?? JSON.stringify(body),
  });
}

export function mockAppsScript(impl?: (body: Record<string, unknown>) => Response | Promise<Response>) {
  const fn = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return impl ? impl(body) : new Response(JSON.stringify({ ok: true }), { status: 200 });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

export const sentRow = (fn: ReturnType<typeof mockAppsScript>, call = 0) =>
  (JSON.parse(String(fn.mock.calls[call]?.[1]?.body)) as { row: string[]; secret: string; dedupeKey: string });

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/register/route";
import { REGISTRATION_LIMIT, registrationLimiter, SUCCESS_COOKIE } from "@/lib/limiter";
import { resetRegisterState } from "@/lib/register";
import { jsonRequest, mockAppsScript, sentRow, validBody } from "./helpers";

beforeEach(() => {
  vi.stubEnv("APPS_SCRIPT_URL", "https://script.google.com/macros/s/TEST/exec");
  vi.stubEnv("APPS_SCRIPT_SECRET", "test-secret");
  registrationLimiter.reset();
  resetRegisterState();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/register", () => {
  it("saves a valid registration as one correctly shaped row and sets the success cookie", async () => {
    const fetchMock = mockAppsScript();
    const res = await POST(jsonRequest(validBody({ marketingConsent: true })));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get("set-cookie")).toContain(`${SUCCESS_COOKIE}=1`);
    expect(res.headers.get("set-cookie")?.toLowerCase()).toContain("httponly");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const sent = sentRow(fetchMock);
    expect(sent.secret).toBe("test-secret");
    expect(sent.row).toHaveLength(6);
    expect(sent.row[0]).toMatch(/^[0-9a-f-]{36}$/); // submission id generated server-side
    expect(sent.row[1]).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/); // UTC
    expect(sent.row.slice(2)).toEqual(["Alex Morgan", "+923124875936", "alex@example.com", "Yes"]);
  });

  it("never puts personal data in the response body", async () => {
    mockAppsScript();
    const res = await POST(jsonRequest(validBody()));
    const text = await res.text();
    expect(text).not.toMatch(/Alex|0300|923124875936|example\.com/);
  });

  it("returns field errors and does not call Google for invalid input", async () => {
    const fetchMock = mockAppsScript();
    const res = await POST(jsonRequest(validBody({ email: "nope", fullName: "" })));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.fields.email).toBeTruthy();
    expect(body.fields.fullName).toBeTruthy();
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("neutralises formula-like input before it reaches the sheet", async () => {
    const fetchMock = mockAppsScript();
    const res = await POST(jsonRequest(validBody({ fullName: "=HYPERLINK(\"http://evil\")Bob", email: "-a@example.com" })));
    expect(res.status).toBe(200);
    const row = sentRow(fetchMock).row;
    expect(row[2]).toBe("'=HYPERLINK(\"http://evil\")Bob");
    expect(row[4]).toBe("'-a@example.com");
  });

  it("does NOT report success (and sets no cookie) when the sheet write is rejected", async () => {
    mockAppsScript(() => new Response(JSON.stringify({ ok: false, error: "unauthorized" }), { status: 200 }));
    const res = await POST(jsonRequest(validBody()));
    expect(res.status).toBe(502);
    expect((await res.json()).ok).toBe(false);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("does NOT report success when Google is unreachable, retrying once with the same dedupe key", async () => {
    const fetchMock = mockAppsScript(() => {
      throw new Error("network down");
    });
    const res = await POST(jsonRequest(validBody()));
    expect(res.status).toBe(502);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sentRow(fetchMock, 0).dedupeKey).toBe(sentRow(fetchMock, 1).dedupeKey);
  });

  it("recovers from one temporary Google failure", async () => {
    let n = 0;
    mockAppsScript(() => (++n === 1 ? new Response("oops", { status: 503 }) : new Response(JSON.stringify({ ok: true }), { status: 200 })));
    const res = await POST(jsonRequest(validBody()));
    expect(res.status).toBe(200);
  });

  it("does not leak secrets or internals in error responses, or log personal data", async () => {
    mockAppsScript(() => {
      throw new Error("boom with test-secret and Alex");
    });
    const res = await POST(jsonRequest(validBody()));
    const text = await res.text();
    expect(text).not.toMatch(/test-secret|boom|Alex|stack|script\.google/);
    const logged = JSON.stringify((console.error as unknown as { mock: { calls: unknown[] } }).mock.calls);
    expect(logged).not.toMatch(/test-secret|Alex|0300|923124875936|example\.com|boom/);
  });

  it("answers 503 and saves nothing when the integration is not configured", async () => {
    vi.stubEnv("APPS_SCRIPT_URL", "");
    const fetchMock = mockAppsScript();
    const res = await POST(jsonRequest(validBody()));
    expect(res.status).toBe(503);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("writes only one row when the same form is submitted twice (same token)", async () => {
    const fetchMock = mockAppsScript();
    const body = validBody();
    const a = await POST(jsonRequest(body));
    const b = await POST(jsonRequest(body));
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("answers 409 and saves nothing when the sheet says the email or phone is already registered", async () => {
    let calls = 0;
    mockAppsScript(() => {
      calls++;
      return new Response(JSON.stringify(calls === 1 ? { ok: true } : { ok: false, error: "already_registered" }), { status: 200 });
    });
    const first = await POST(jsonRequest(validBody()));
    const again = await POST(jsonRequest(validBody()));
    expect(first.status).toBe(200);
    expect(again.status).toBe(409);
    expect(again.headers.get("set-cookie")).toBeNull();
    const data = (await again.json()) as { ok: boolean; code: string; error: string };
    expect(data).toMatchObject({ ok: false, code: "already_registered" });
    expect(JSON.stringify(data)).not.toContain("alex");
    expect(calls).toBe(2); // not retried: a duplicate is a final answer
  });

  it("writes only one row for two simultaneous submissions", async () => {
    const fetchMock = mockAppsScript(async () => {
      await new Promise((r) => setTimeout(r, 20));
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    const body = validBody();
    const [a, b] = await Promise.all([POST(jsonRequest(body)), POST(jsonRequest(body))]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rate limits repeated requests from one IP", async () => {
    mockAppsScript();
    const statuses: number[] = [];
    for (let i = 0; i < REGISTRATION_LIMIT + 2; i++) {
      statuses.push((await POST(jsonRequest(validBody({ email: `u${i}@example.com`, phone: `0312${4875000 + i * 7}` })))).status);
    }
    expect(statuses.slice(0, REGISTRATION_LIMIT).every((s) => s === 200)).toBe(true);
    expect(statuses.slice(REGISTRATION_LIMIT)).toEqual([429, 429]);
  });

  it("rejects oversized, non-JSON, malformed and cross-site requests", async () => {
    const fetchMock = mockAppsScript();
    expect((await POST(jsonRequest(null, {}, "x".repeat(5000)))).status).toBe(413);
    expect((await POST(jsonRequest(validBody(), { "content-type": "text/plain" }))).status).toBe(415);
    expect((await POST(jsonRequest(null, {}, "{not json"))).status).toBe(400);
    expect((await POST(jsonRequest(validBody(), { origin: "https://evil.example" }))).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("accepts a same-origin request", async () => {
    mockAppsScript();
    expect((await POST(jsonRequest(validBody(), { origin: "https://zone.example" }))).status).toBe(200);
  });

  it("silently drops honeypot (bot) submissions without saving", async () => {
    const fetchMock = mockAppsScript();
    const res = await POST(jsonRequest(validBody({ website: "http://spam.example" })));
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

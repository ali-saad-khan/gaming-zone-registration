import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as register } from "@/app/api/register/route";
import { POST as resend } from "@/app/api/register/resend/route";
import { GET as status } from "@/app/api/register/status/route";
import { POST as verify } from "@/app/api/register/verify/route";
import { POST as ack } from "@/app/api/whatsapp/ack/route";
import { GET as outbox } from "@/app/api/whatsapp/outbox/route";
import { otpLimiter, registrationLimiter, statusLimiter, SUCCESS_COOKIE } from "@/lib/limiter";
import { resetRegisterState } from "@/lib/register";
import { createFakeScript, TOKEN_A } from "./fakeScript";
import { jsonRequest, validBody } from "./helpers";

const BRIDGE = "b".repeat(40);
let script: ReturnType<typeof createFakeScript>;

beforeEach(() => {
  vi.stubEnv("APPS_SCRIPT_URL", "https://script.google.com/macros/s/TEST/exec");
  vi.stubEnv("APPS_SCRIPT_SECRET", "s3cret");
  vi.stubEnv("VERIFICATION_MODE", "whatsapp-otp");
  vi.stubEnv("WHATSAPP_BRIDGE_TOKEN", BRIDGE);
  registrationLimiter.reset();
  statusLimiter.reset();
  otpLimiter.reset();
  resetRegisterState();
  vi.spyOn(console, "error").mockImplementation(() => {});
  script = createFakeScript();
  // The app talks to the real Code.gs, running against a fake sheet, cache and clock.
  vi.stubGlobal("fetch", async (_u: unknown, init?: RequestInit) => new Response(JSON.stringify(script.call(JSON.parse(String(init?.body)) as Record<string, unknown>)), { status: 200 }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const bridge = (method: string, path: string, body?: unknown, token = BRIDGE) =>
  new Request(`https://zone.example${path}`, { method, headers: { "x-bridge-token": token, host: "zone.example" }, body: body === undefined ? undefined : JSON.stringify(body) });
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`https://zone.example${path}`, { method: "POST", headers: { host: "zone.example", "content-type": "application/json", "x-forwarded-for": "198.51.100.7", ...headers }, body: JSON.stringify(body) });
const submit = (over: Record<string, unknown> = {}) => register(jsonRequest(validBody({ clientToken: TOKEN_A, ...over })));
const pull = async () => (await (await outbox(bridge("GET", "/api/whatsapp/outbox"))).json()) as { items: { id: string; phone: string; text: string }[] };
const codeFrom = (text: string) => /\n\n(\d{6})\n\n/.exec(text)?.[1] ?? "";
const enter = (code: string, token = TOKEN_A) => verify(post("/api/register/verify", { token, code }));

describe("WhatsApp OTP routes", () => {
  it("submitting saves nothing, sets no cookie, and queues one code for the number typed in any local format", async () => {
    const res = await submit({ phone: "0312 4875936" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, otp: { to: "+92•••••••936" } });
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(script.data).toHaveLength(0);

    const { items } = await pull();
    expect(items).toHaveLength(1);
    expect(items[0]?.phone).toBe("923124875936");
    expect(items[0]?.text).toMatch(/^Your Your Gaming Zone verification code:\n\n\d{6}\n\nIt expires in 10 minutes\./);
    expect((await pull()).items).toHaveLength(0);
  });

  it("completes the flow: code from WhatsApp -> row saved with the normalised number -> cookie for the thank-you page", async () => {
    await submit({ phone: "+92 0312 4875936" });
    const [item] = (await pull()).items;
    await ack(bridge("POST", "/api/whatsapp/ack", { id: TOKEN_A, status: "sent" }));
    expect(await (await status(new Request(`https://zone.example/api/register/status?token=${TOKEN_A}`))).json()).toMatchObject({ state: "sent" });

    const res = await enter(codeFrom(item?.text ?? ""));
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toContain(`${SUCCESS_COOKIE}=1`);
    expect(script.data).toHaveLength(1);
    expect(script.data[0]?.[3]).toBe("+923124875936");
    expect(await (await status(new Request(`https://zone.example/api/register/status?token=${TOKEN_A}`))).json()).toMatchObject({ state: "verified" });
  });

  it("a wrong code gets 422 with the tries left and no cookie; the 5th wrong code ends the registration", async () => {
    await submit();
    const [item] = (await pull()).items;
    const right = codeFrom(item?.text ?? "");
    const wrong = right === "000000" ? "111111" : "000000";
    const first = await enter(wrong);
    expect(first.status).toBe(422);
    expect(await first.json()).toMatchObject({ code: "wrong_code", attemptsLeft: 4, error: "That code isn't right. 4 tries left." });
    expect(first.headers.get("set-cookie")).toBeNull();
    for (let i = 0; i < 3; i++) await enter(wrong);
    const last = await enter(wrong);
    expect(await last.json()).toMatchObject({ code: "too_many_attempts" });
    expect((await enter(right)).status).toBe(410);
    expect(script.data).toHaveLength(0);
  });

  it("an expired code answers 410", async () => {
    await submit();
    const [item] = (await pull()).items;
    script.advance(11 * 60 * 1000);
    expect((await enter(codeFrom(item?.text ?? ""))).status).toBe(410);
    expect(script.data).toHaveLength(0);
  });

  it("resend: refused inside 60 seconds, then a new code replaces the old one", async () => {
    await submit();
    const [first] = (await pull()).items;
    const tooSoon = await resend(post("/api/register/resend", { token: TOKEN_A }));
    expect(tooSoon.status).toBe(429);
    expect(await tooSoon.json()).toMatchObject({ code: "too_soon", waitSeconds: 60 });

    script.advance(61 * 1000);
    expect((await resend(post("/api/register/resend", { token: TOKEN_A }))).status).toBe(200);
    const [second] = (await pull()).items;
    const oldCode = codeFrom(first?.text ?? "");
    const newCode = codeFrom(second?.text ?? "");
    if (oldCode !== newCode) expect((await enter(oldCode)).status).toBe(422);
    expect((await enter(newCode)).status).toBe(200);
    expect(script.data).toHaveLength(1);
  });

  it("answers 409 for an already registered email or phone, and 429 once a number was sent too many codes", async () => {
    await submit();
    const [item] = (await pull()).items;
    await enter(codeFrom(item?.text ?? ""));
    const dupEmail = await submit({ clientToken: randomUUID(), phone: "0321 8847391" });
    expect(dupEmail.status).toBe(409);
    const dupPhone = await submit({ clientToken: randomUUID(), email: "other@example.com", phone: "+92 312 4875936" });
    expect(dupPhone.status).toBe(409);
    expect(await dupPhone.json()).toMatchObject({ code: "already_registered" });

    for (let i = 0; i < 5; i++) expect((await submit({ clientToken: randomUUID(), email: `n${i}@example.com`, phone: "0345 1572233" })).status).toBe(200);
    const limited = await submit({ clientToken: randomUUID(), email: "n9@example.com", phone: "0345-1572233" });
    expect(limited.status).toBe(429);
    expect(await limited.json()).toMatchObject({ code: "rate_limited" });
  });

  it("a failed delivery reaches the page as 'failed' and the code is dead", async () => {
    await submit();
    const [item] = (await pull()).items;
    await ack(bridge("POST", "/api/whatsapp/ack", { id: TOKEN_A, status: "failed" }));
    expect(await (await status(new Request(`https://zone.example/api/register/status?token=${TOKEN_A}`))).json()).toMatchObject({ state: "failed" });
    expect((await enter(codeFrom(item?.text ?? ""))).status).toBe(410);
    expect(script.data).toHaveLength(0);
  });

  it("validates the number: local formats pass, landlines and nonsense are refused with a clear message", async () => {
    for (const phone of ["03124875936", "3124875936", "00923124875936"]) {
      script = createFakeScript();
      registrationLimiter.reset();
      expect((await submit({ phone, clientToken: randomUUID() })).status, phone).toBe(200);
    }
    for (const phone of ["042 11111111", "12345", "abc"]) {
      const res = await submit({ phone, clientToken: randomUUID() });
      expect(res.status, phone).toBe(400);
      expect(((await res.json()) as { fields: Record<string, string> }).fields.phone).toBeTruthy();
    }
  });

  it("verify and resend refuse malformed or cross-site requests", async () => {
    expect((await verify(post("/api/register/verify", { token: "nope", code: "123456" }))).status).toBe(400);
    expect((await verify(post("/api/register/verify", { token: TOKEN_A, code: "12345" }))).status).toBe(400);
    expect((await verify(post("/api/register/verify", { token: TOKEN_A, code: "123456" }, { origin: "https://evil.example" }))).status).toBe(403);
    expect((await resend(post("/api/register/resend", { token: TOKEN_A }, { origin: "https://evil.example" }))).status).toBe(403);
    expect((await resend(post("/api/register/resend", { token: "x" }))).status).toBe(400);
    expect((await enter("123456")).status).toBe(410); // nothing pending for this token
  });

  it("limits code guessing per registration", async () => {
    await submit();
    const statuses: number[] = [];
    for (let i = 0; i < 40; i++) statuses.push((await enter("000000")).status);
    expect(statuses).toContain(429);
    expect(script.data).toHaveLength(0);
  });

  it("only the bridge with the right token can pull or acknowledge", async () => {
    await submit();
    expect((await outbox(bridge("GET", "/api/whatsapp/outbox", undefined, "wrong".repeat(10)))).status).toBe(401);
    expect((await outbox(new Request("https://zone.example/api/whatsapp/outbox"))).status).toBe(401);
    expect((await ack(bridge("POST", "/api/whatsapp/ack", { id: TOKEN_A, status: "sent" }, "x".repeat(40)))).status).toBe(401);
    expect((await ack(bridge("POST", "/api/whatsapp/ack", { id: "short", status: "sent" }))).status).toBe(400);
    expect((await pull()).items).toHaveLength(1); // the refused calls took nothing
    vi.stubEnv("WHATSAPP_BRIDGE_TOKEN", "");
    expect((await outbox(bridge("GET", "/api/whatsapp/outbox"))).status).toBe(503);
    expect((await submit({ clientToken: randomUUID(), email: "x@example.com" })).status).toBe(503);
  });

  it("plain mode (none) still saves directly, with the number normalised", async () => {
    vi.stubEnv("VERIFICATION_MODE", "none");
    const res = await submit({ phone: "0312-4875936" });
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toContain(`${SUCCESS_COOKIE}=1`);
    expect(script.data[0]?.[3]).toBe("+923124875936");
  });

  it("never logs codes, numbers or names", async () => {
    vi.stubGlobal("fetch", async () => new Response("boom", { status: 500 }));
    await submit();
    await outbox(bridge("GET", "/api/whatsapp/outbox"));
    await enter("123456");
    expect(JSON.stringify((console.error as unknown as { mock: { calls: unknown[] } }).mock.calls)).not.toMatch(/123456|923124875936|0300|Alex/);
  });
});

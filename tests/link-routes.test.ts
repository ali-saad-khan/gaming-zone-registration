import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as register } from "@/app/api/register/route";
import { GET as status } from "@/app/api/register/status/route";
import { POST as ack } from "@/app/api/whatsapp/ack/route";
import { GET as outbox } from "@/app/api/whatsapp/outbox/route";
import * as verifyLinkModule from "@/app/api/verify-link/route";
import { confirmLimiter, registrationLimiter, statusLimiter, SUCCESS_COOKIE } from "@/lib/limiter";
import { resetRegisterState } from "@/lib/register";
import { firstName } from "@/lib/whatsappText";
import { createFakeScript, TOKEN_A } from "./fakeScript";
import { jsonRequest, validBody } from "./helpers";

const BRIDGE = "b".repeat(40);
let script: ReturnType<typeof createFakeScript>;

beforeEach(() => {
  vi.stubEnv("APPS_SCRIPT_URL", "https://script.google.com/macros/s/TEST/exec");
  vi.stubEnv("APPS_SCRIPT_SECRET", "s3cret");
  vi.stubEnv("VERIFICATION_MODE", "whatsapp-link");
  vi.stubEnv("WHATSAPP_BRIDGE_TOKEN", BRIDGE);
  registrationLimiter.reset();
  statusLimiter.reset();
  confirmLimiter.reset();
  resetRegisterState();
  vi.spyOn(console, "error").mockImplementation(() => {});
  script = createFakeScript();
  vi.stubGlobal("fetch", async (_u: unknown, init?: RequestInit) => new Response(JSON.stringify(script.call(JSON.parse(String(init?.body)) as Record<string, unknown>)), { status: 200 }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const bridge = (method: string, path: string, body?: unknown, token = BRIDGE) =>
  new Request(`https://zone.example${path}`, { method, headers: { "x-bridge-token": token, host: "zone.example" }, body: body === undefined ? undefined : JSON.stringify(body) });
const confirm = (token: string, origin = "https://zone.example") =>
  new Request("https://zone.example/api/verify-link", { method: "POST", headers: { origin, host: "zone.example", "x-forwarded-for": "198.51.100.7" }, body: JSON.stringify({ token }) });
const submit = (over: Record<string, unknown> = {}) => register(jsonRequest(validBody({ clientToken: TOKEN_A, phone: "+92 300 1234567", ...over })));
const pull = async () => (await (await outbox(bridge("GET", "/api/whatsapp/outbox"))).json()) as { items: { id: string; phone: string; text: string }[] };

describe("WhatsApp link routes", () => {
  it("submitting saves nothing, sets no cookie, and queues one message to the typed number", async () => {
    const res = await submit();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, link: { queued: true } });
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(script.data).toHaveLength(0);
    const { items } = await pull();
    expect(items).toHaveLength(1);
    expect(items[0]?.phone).toBe("923001234567");
    expect(items[0]?.text).toContain(`https://zone.example/v/${items[0]?.id}`);
    expect(items[0]?.text).toContain("Hi Alex");
    expect((await pull()).items).toHaveLength(0);
  });

  it("completes the flow: link opened -> row saved with the number it was sent to -> form page sees verified", async () => {
    await submit();
    const [item] = (await pull()).items;
    await ack(bridge("POST", "/api/whatsapp/ack", { id: item?.id, status: "sent" }));
    expect(await (await status(new Request(`https://zone.example/api/register/status?token=${TOKEN_A}`))).json()).toMatchObject({ state: "sent" });

    const res = await verifyLinkModule.POST(confirm(item?.id ?? ""));
    expect(await res.json()).toMatchObject({ ok: true, status: "verified" });
    expect(script.data).toHaveLength(1);
    expect(script.data[0]?.[3]).toBe("+923001234567");

    const done = await status(new Request(`https://zone.example/api/register/status?token=${TOKEN_A}`));
    expect(await done.json()).toMatchObject({ state: "verified" });
    expect(done.headers.get("set-cookie")).toContain(`${SUCCESS_COOKIE}=1`);
    expect(await (await verifyLinkModule.POST(confirm(item?.id ?? ""))).json()).toMatchObject({ status: "verified" }); // opened twice
    expect(script.data).toHaveLength(1);
  });

  it("merely fetching the link cannot confirm: there is no GET handler, and a cross-site POST is refused", async () => {
    await submit();
    const [item] = (await pull()).items;
    expect((verifyLinkModule as Record<string, unknown>).GET).toBeUndefined();
    expect((await verifyLinkModule.POST(confirm(item?.id ?? "", "https://evil.example"))).status).toBe(403);
    expect(script.data).toHaveLength(0);
  });

  it("only the bridge with the right token can pull or acknowledge messages", async () => {
    await submit();
    expect((await outbox(bridge("GET", "/api/whatsapp/outbox", undefined, "wrong".repeat(10)))).status).toBe(401);
    expect((await outbox(new Request("https://zone.example/api/whatsapp/outbox"))).status).toBe(401);
    expect((await ack(bridge("POST", "/api/whatsapp/ack", { id: "A".repeat(32), status: "sent" }, "x".repeat(40)))).status).toBe(401);
    expect((await ack(bridge("POST", "/api/whatsapp/ack", { id: "short", status: "sent" }))).status).toBe(400);
    expect((await pull()).items).toHaveLength(1); // the refused calls took nothing
    vi.stubEnv("WHATSAPP_BRIDGE_TOKEN", "");
    expect((await outbox(bridge("GET", "/api/whatsapp/outbox"))).status).toBe(503);
  });

  it("a failed delivery reaches the form as 'failed' and the link is dead", async () => {
    await submit();
    const [item] = (await pull()).items;
    await ack(bridge("POST", "/api/whatsapp/ack", { id: item?.id, status: "failed" }));
    expect(await (await status(new Request(`https://zone.example/api/register/status?token=${TOKEN_A}`))).json()).toMatchObject({ state: "failed" });
    expect(await (await verifyLinkModule.POST(confirm(item?.id ?? ""))).json()).toMatchObject({ status: "invalid" });
    expect(script.data).toHaveLength(0);
  });

  it("answers 409 for an already registered email and 429 once a number was messaged too often", async () => {
    await submit();
    const [item] = (await pull()).items;
    await verifyLinkModule.POST(confirm(item?.id ?? ""));
    const dup = await submit({ clientToken: randomUUID(), phone: "+1 555 000 1111" });
    expect(dup.status).toBe(409);
    expect(await dup.json()).toMatchObject({ code: "already_registered" });

    for (let i = 0; i < 3; i++) expect((await submit({ clientToken: randomUUID(), email: `n${i}@example.com`, phone: "+44 7700 900123" })).status).toBe(200);
    const limited = await submit({ clientToken: randomUUID(), email: "n9@example.com", phone: "+44 7700 900123" });
    expect(limited.status).toBe(429);
    expect(await limited.json()).toMatchObject({ code: "rate_limited" });
  });

  it("requires a valid phone number in this mode", async () => {
    const res = await submit({ phone: "abc" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { fields: Record<string, string> }).fields.phone).toBeTruthy();
    expect(script.data).toHaveLength(0);
  });

  it("builds the message from the first name only, with anything odd removed", async () => {
    expect(firstName("  Zoë-Anne   O'Neil ")).toBe("Zoë-Anne");
    expect(firstName("<b>x</b> y")).toBe("bxb");
    expect(firstName("=cmd|' /C calc'!A0")).toBe("cmd'"); // apostrophes stay (O'Neil); everything else odd goes
    expect(firstName("")).toBe("");
  });

  it("malformed or unknown link tokens are 'invalid', never an error", async () => {
    expect(await (await verifyLinkModule.POST(confirm("not-a-token"))).json()).toMatchObject({ status: "invalid" });
    expect(await (await verifyLinkModule.POST(confirm("Z".repeat(32)))).json()).toMatchObject({ status: "invalid" });
  });

  it("logs no numbers, links or names on failures", async () => {
    vi.stubGlobal("fetch", async () => new Response("boom", { status: 500 }));
    await submit();
    await outbox(bridge("GET", "/api/whatsapp/outbox"));
    expect(JSON.stringify((console.error as unknown as { mock: { calls: unknown[] } }).mock.calls)).not.toMatch(/923001234567|Alex|\/v\//);
  });
});

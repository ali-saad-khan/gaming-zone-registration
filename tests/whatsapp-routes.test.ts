import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as register } from "@/app/api/register/route";
import { GET as status } from "@/app/api/register/status/route";
import { POST as bridgeVerify } from "@/app/api/whatsapp/verify/route";
import { registrationLimiter, statusLimiter, SUCCESS_COOKIE } from "@/lib/limiter";
import { resetRegisterState } from "@/lib/register";
import { createFakeScript, TOKEN_A } from "./fakeScript";
import { jsonRequest, validBody } from "./helpers";

const BRIDGE_TOKEN = "b".repeat(40);
let script: ReturnType<typeof createFakeScript>;

beforeEach(() => {
  vi.stubEnv("APPS_SCRIPT_URL", "https://script.google.com/macros/s/TEST/exec");
  vi.stubEnv("APPS_SCRIPT_SECRET", "s3cret");
  vi.stubEnv("VERIFICATION_MODE", "whatsapp");
  vi.stubEnv("WHATSAPP_NUMBER", "+92 300 0000000");
  vi.stubEnv("WHATSAPP_BRIDGE_TOKEN", BRIDGE_TOKEN);
  registrationLimiter.reset();
  statusLimiter.reset();
  resetRegisterState();
  vi.spyOn(console, "error").mockImplementation(() => {});
  script = createFakeScript();
  // The app talks to the real Code.gs, running against a fake sheet.
  vi.stubGlobal("fetch", async (_u: unknown, init?: RequestInit) => new Response(JSON.stringify(script.call(JSON.parse(String(init?.body)) as Record<string, unknown>)), { status: 200 }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const bridgeReq = (body: unknown, token = BRIDGE_TOKEN) =>
  new Request("https://zone.example/api/whatsapp/verify", { method: "POST", headers: { "x-bridge-token": token }, body: JSON.stringify(body) });
const statusReq = (token: string) => new Request(`https://zone.example/api/register/status?token=${token}`);

describe("WhatsApp verification routes", () => {
  it("does not save on submit, returns a wa.me link with the code, and sets no cookie", async () => {
    const res = await register(jsonRequest(validBody({ phone: undefined, clientToken: TOKEN_A })));
    const data = (await res.json()) as { ok: boolean; verify: { code: string; url: string } };
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(script.data).toHaveLength(0);
    expect(data.verify.url).toBe(`https://wa.me/923000000000?text=${encodeURIComponent(`VERIFY ${data.verify.code}`)}`);
    expect(data.verify.code).toMatch(/^[A-HJKMN-Z2-9]{4}-[A-HJKMN-Z2-9]{4}$/);
  });

  it("completes the whole flow: submit, bridge verifies, page sees verified and gets the cookie", async () => {
    const sub = (await (await register(jsonRequest(validBody({ phone: undefined, clientToken: TOKEN_A })))).json()) as { verify: { code: string } };
    expect(await (await status(statusReq(TOKEN_A))).json()).toMatchObject({ state: "pending" });

    const v = await bridgeVerify(bridgeReq({ code: sub.verify.code, phone: "923001234567" }));
    expect(await v.json()).toMatchObject({ ok: true, status: "verified" });
    expect(script.data).toHaveLength(1);
    expect(script.data[0]?.[3]).toBe("+923001234567");

    const done = await status(statusReq(TOKEN_A));
    expect(await done.json()).toMatchObject({ state: "verified" });
    expect(done.headers.get("set-cookie")).toContain(`${SUCCESS_COOKIE}=1`);
  });

  it("answers 409 at submit when the email is already registered", async () => {
    const first = (await (await register(jsonRequest(validBody({ phone: undefined, clientToken: TOKEN_A })))).json()) as { verify: { code: string } };
    await bridgeVerify(bridgeReq({ code: first.verify.code, phone: "923001234567" }));
    const again = await register(jsonRequest(validBody({ phone: undefined })));
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ code: "already_registered" });
  });

  it("tells the bridge when the number is already registered or the code is invalid", async () => {
    const a = (await (await register(jsonRequest(validBody({ phone: undefined, clientToken: TOKEN_A })))).json()) as { verify: { code: string } };
    await bridgeVerify(bridgeReq({ code: a.verify.code, phone: "923001234567" }));
    const b = (await (await register(jsonRequest(validBody({ phone: undefined, email: "b@example.com" })))).json()) as { verify: { code: string } };
    expect(await (await bridgeVerify(bridgeReq({ code: b.verify.code, phone: "03001234567".replace(/^0/, "92") }))).json()).toMatchObject({ status: "already_registered" });
    expect(await (await bridgeVerify(bridgeReq({ code: "NOPE-0000", phone: "923009999999" }))).json()).toMatchObject({ status: "invalid" });
    expect(script.data).toHaveLength(1);
  });

  it("only accepts the bridge with the right token", async () => {
    expect((await bridgeVerify(bridgeReq({ code: "ABCD-2345", phone: "923001234567" }, "wrong".repeat(10)))).status).toBe(401);
    expect((await bridgeVerify(new Request("https://zone.example/api/whatsapp/verify", { method: "POST", body: "{}" }))).status).toBe(401);
    expect((await bridgeVerify(bridgeReq({ code: "x", phone: "1" }))).status).toBe(400);
  });

  it("is unavailable (503) when WhatsApp is not configured, and nothing is saved", async () => {
    vi.stubEnv("WHATSAPP_NUMBER", "");
    const res = await register(jsonRequest(validBody({ phone: undefined })));
    expect(res.status).toBe(503);
    expect(script.data).toHaveLength(0);
    expect((await bridgeVerify(bridgeReq({ code: "ABCD-2345", phone: "923001234567" }))).status).toBe(503);
  });

  it("status rejects a malformed token and reports expired for an unknown one", async () => {
    expect((await status(statusReq("nope"))).status).toBe(400);
    expect(await (await status(statusReq("33333333-3333-4333-8333-333333333333"))).json()).toMatchObject({ state: "expired" });
  });

  it("does not put the code or personal data in server logs", async () => {
    await bridgeVerify(bridgeReq({ code: "NOPE-0000", phone: "923001234567" }));
    const logged = JSON.stringify((console.error as unknown as { mock: { calls: unknown[] } }).mock.calls);
    expect(logged).not.toMatch(/NOPE|923001234567/);
  });
});

import { describe, expect, it } from "vitest";
import { createFakeScript, TOKEN_A, uuidN } from "./fakeScript";

type Script = ReturnType<typeof createFakeScript>;
const MIN = 60 * 1000;

const start = (s: Script, over: Record<string, unknown> = {}) =>
  s.call({ action: "otp_start", token: TOKEN_A, code: "482913", name: "Sara Khan", phone: "923001234567", email: "sara@example.com", consent: true, ...over });
const check = (s: Script, code: string, token = TOKEN_A) => s.call({ action: "otp_check", token, code });
const pop = (s: Script) => (s.call({ action: "outbox_pop" }) as { items: { id: string; phone: string; code: string }[] }).items;

describe("WhatsApp OTP (real Code.gs, fake sheet, cache and clock)", () => {
  it("queues the code, writes nothing until it is entered, then saves the number the code was sent to", () => {
    const s = createFakeScript();
    expect(start(s)).toMatchObject({ ok: true, state: "queued" });
    expect(s.data).toHaveLength(0);
    expect(s.call({ action: "status", token: TOKEN_A })).toMatchObject({ state: "queued" });

    expect(pop(s)).toEqual([{ id: TOKEN_A, phone: "923001234567", code: "482913" }]);
    expect(pop(s)).toEqual([]); // handed out once
    s.call({ action: "outbox_ack", id: TOKEN_A, status: "sent" });
    expect(s.call({ action: "status", token: TOKEN_A })).toMatchObject({ state: "sent" });
    expect(s.data).toHaveLength(0);

    expect(check(s, "482913")).toEqual({ ok: true });
    expect(s.data).toHaveLength(1);
    expect(s.data[0]?.slice(2)).toEqual(["Sara Khan", "+923001234567", "sara@example.com", "Yes"]);
    expect(s.call({ action: "status", token: TOKEN_A })).toMatchObject({ state: "verified" });
  });

  it("never stores the code itself, only a salted hash", () => {
    const s = createFakeScript();
    start(s);
    const record = s.cache.get("otp:" + TOKEN_A) ?? "";
    expect(record).not.toContain("482913");
    expect(JSON.parse(record)).toMatchObject({ attempts: 0, sends: 1 });
    expect(JSON.parse(record).hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("a wrong code is refused with the attempts left, and the right one still works afterwards", () => {
    const s = createFakeScript();
    start(s);
    expect(check(s, "000000")).toEqual({ ok: false, error: "wrong_code", attemptsLeft: 4 });
    expect(check(s, "111111")).toMatchObject({ attemptsLeft: 3 });
    expect(s.data).toHaveLength(0);
    expect(check(s, "482913")).toEqual({ ok: true });
    expect(s.data).toHaveLength(1);
  });

  it("the 5th wrong code kills the code: even the right one is then refused", () => {
    const s = createFakeScript();
    start(s);
    for (let i = 0; i < 4; i++) expect(check(s, "000000")).toMatchObject({ error: "wrong_code" });
    expect(check(s, "000000")).toEqual({ ok: false, error: "too_many_attempts" });
    expect(check(s, "482913")).toMatchObject({ error: "expired" });
    expect(s.data).toHaveLength(0);
  });

  it("the code expires after 10 minutes, and wrong guesses do not extend its life", () => {
    const s = createFakeScript();
    start(s);
    s.advance(9 * MIN);
    expect(check(s, "000000")).toMatchObject({ error: "wrong_code" });
    s.advance(2 * MIN); // 11 minutes after the start
    expect(check(s, "482913")).toEqual({ ok: false, error: "expired" });
    expect(s.data).toHaveLength(0);
  });

  it("entering the right code twice is still one row", () => {
    const s = createFakeScript();
    start(s);
    check(s, "482913");
    expect(check(s, "482913")).toEqual({ ok: true });
    expect(s.data).toHaveLength(1);
  });

  it("the same form sent twice sends only one code", () => {
    const s = createFakeScript();
    start(s);
    start(s, { code: "999999" });
    expect(pop(s)).toHaveLength(1);
    expect(check(s, "482913")).toEqual({ ok: true });
  });

  it("resend: 60 second wait, a new code replaces the old one, and at most 3 codes per registration", () => {
    const s = createFakeScript();
    start(s);
    pop(s);
    expect(s.call({ action: "otp_resend", token: TOKEN_A, code: "111111" })).toMatchObject({ error: "too_soon", waitSeconds: 60 });
    s.advance(61 * 1000);
    expect(s.call({ action: "otp_resend", token: TOKEN_A, code: "111111" })).toEqual({ ok: true });
    expect(pop(s)).toEqual([{ id: TOKEN_A, phone: "923001234567", code: "111111" }]);
    expect(check(s, "482913")).toMatchObject({ error: "wrong_code" }); // the old code no longer works
    s.advance(61 * 1000);
    expect(s.call({ action: "otp_resend", token: TOKEN_A, code: "222222" })).toEqual({ ok: true });
    s.advance(61 * 1000);
    expect(s.call({ action: "otp_resend", token: TOKEN_A, code: "333333" })).toMatchObject({ error: "resend_limit" });
    expect(check(s, "222222")).toEqual({ ok: true });
  });

  it("resending resets the attempts and gives a fresh 10 minutes", () => {
    const s = createFakeScript();
    start(s);
    for (let i = 0; i < 3; i++) check(s, "000000");
    s.advance(8 * MIN);
    s.call({ action: "otp_resend", token: TOKEN_A, code: "111111" });
    s.advance(8 * MIN); // 16 minutes after the start, 8 after the resend
    expect(check(s, "111111")).toEqual({ ok: true });
  });

  it("refuses an email or phone that is already registered, at the start", () => {
    const s = createFakeScript();
    start(s);
    check(s, "482913");
    expect(start(s, { token: uuidN(2), email: "SARA@example.com", phone: "923111111111" })).toMatchObject({ error: "already_registered" });
    expect(start(s, { token: uuidN(3), email: "new@example.com", phone: "03001234567" })).toMatchObject({ error: "already_registered" });
    expect(pop(s)).toEqual([]);
  });

  it("two people racing for the same email: the second is refused at the end and writes nothing", () => {
    const s = createFakeScript();
    start(s);
    start(s, { token: uuidN(2), phone: "923111111111", code: "555555" });
    expect(check(s, "482913")).toEqual({ ok: true });
    expect(check(s, "555555", uuidN(2))).toMatchObject({ error: "already_registered" });
    expect(s.data).toHaveLength(1);
  });

  it("a failed delivery marks the form failed and the code unusable", () => {
    const s = createFakeScript();
    start(s);
    pop(s);
    s.call({ action: "outbox_ack", id: TOKEN_A, status: "failed" });
    expect(s.call({ action: "status", token: TOKEN_A })).toMatchObject({ state: "failed" });
    expect(check(s, "482913")).toMatchObject({ error: "expired" });
    expect(s.data).toHaveLength(0);
  });

  it("limits how many codes one number receives, however it is written", () => {
    const s = createFakeScript();
    const formats = ["923001234567", "03001234567", "3001234567", "923001234567", "0300-1234567"];
    formats.forEach((phone, i) => expect(start(s, { token: uuidN(10 + i), phone, email: `a${i}@example.com` })).toMatchObject({ ok: true }));
    expect(start(s, { token: uuidN(99), phone: "923001234567", email: "z@example.com" })).toMatchObject({ error: "rate_limited" });
    expect(start(s, { token: uuidN(98), phone: "923009999999", email: "y@example.com" })).toMatchObject({ ok: true });
  });

  it("caps the total number of codes", () => {
    const s = createFakeScript();
    let refused = 0;
    for (let i = 1; i <= 210; i++) {
      if (start(s, { token: uuidN(i), phone: `92300${String(2000000 + i)}`, email: `u${i}@example.com` }).error === "rate_limited") refused++;
      pop(s);
    }
    expect(refused).toBe(10);
  });

  it("hands out at most 5 messages per pull and skips registrations that expired", () => {
    const s = createFakeScript();
    for (let i = 1; i <= 7; i++) start(s, { token: uuidN(i), phone: `9230010000${String(i).padStart(2, "0")}`, email: `u${i}@example.com` });
    s.cache.remove("otp:" + uuidN(2));
    expect(pop(s).map((i) => i.id)).not.toContain(uuidN(2));
    expect(pop(s)).toHaveLength(2);
  });

  it("rejects malformed input and a wrong secret", () => {
    const s = createFakeScript();
    expect(start(s, { code: "12345" })).toMatchObject({ error: "bad_request" });
    expect(start(s, { code: "abcdef" })).toMatchObject({ error: "bad_request" });
    expect(start(s, { token: "nope" })).toMatchObject({ error: "bad_request" });
    expect(start(s, { phone: "12" })).toMatchObject({ error: "bad_request" });
    expect(check(s, "12345678")).toMatchObject({ error: "bad_request" });
    expect(s.call({ action: "outbox_pop", secret: "wrong" })).toMatchObject({ error: "unauthorized" });
  });

  it("a code is only accepted for its own registration", () => {
    const s = createFakeScript();
    start(s);
    start(s, { token: uuidN(2), phone: "923111111111", email: "b@example.com", code: "654321" });
    expect(check(s, "654321", TOKEN_A)).toMatchObject({ error: "wrong_code" });
    expect(s.data).toHaveLength(0);
  });

  it("neutralises a formula-like name", () => {
    const s = createFakeScript();
    start(s, { name: "=HYPERLINK(1)" });
    check(s, "482913");
    expect(s.data[0]?.[2]).toBe("'=HYPERLINK(1)");
  });

  it("evicted state reads as expired, never as a success", () => {
    const s = createFakeScript();
    start(s);
    s.clearCache();
    expect(s.call({ action: "status", token: TOKEN_A })).toMatchObject({ state: "expired" });
    expect(check(s, "482913")).toMatchObject({ error: "expired" });
  });

  it("the plain-mode direct write still enforces uniqueness", () => {
    const s = createFakeScript();
    const row = ["id", "2026-01-01T00:00:00Z", "Alex", "+923001234567", "alex@example.com", "No"];
    expect(s.call({ dedupeKey: "k1", row })).toEqual({ ok: true });
    expect(s.call({ dedupeKey: "k2", row })).toMatchObject({ error: "already_registered" });
  });
});

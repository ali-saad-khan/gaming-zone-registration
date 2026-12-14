import { describe, expect, it } from "vitest";
import { createFakeScript, TOKEN_A, TOKEN_B } from "./fakeScript";

const start = (s: ReturnType<typeof createFakeScript>, over: Record<string, unknown> = {}) =>
  s.call({ action: "start", token: TOKEN_A, code: "ABCD-2345", name: "Sara Khan", email: "sara@example.com", consent: true, ...over });

describe("WhatsApp verification flow (real Code.gs)", () => {
  it("writes nothing until the WhatsApp message is verified, then writes the verified number", () => {
    const s = createFakeScript();
    expect(start(s)).toMatchObject({ ok: true, code: "ABCD-2345" });
    expect(s.data).toHaveLength(0);
    expect(s.call({ action: "status", token: TOKEN_A })).toMatchObject({ state: "pending" });

    expect(s.call({ action: "verify", code: "abcd-2345", phone: "923001234567" })).toEqual({ ok: true });
    expect(s.data).toHaveLength(1);
    expect(s.data[0]?.slice(2)).toEqual(["Sara Khan", "+923001234567", "sara@example.com", "Yes"]);
    expect(s.call({ action: "status", token: TOKEN_A })).toMatchObject({ state: "verified" });
  });

  it("rejects an unknown or already used code", () => {
    const s = createFakeScript();
    expect(s.call({ action: "verify", code: "NOPE-0000", phone: "923001234567" })).toMatchObject({ ok: false, error: "invalid_code" });
    start(s);
    s.call({ action: "verify", code: "ABCD-2345", phone: "923001234567" });
    expect(s.call({ action: "verify", code: "ABCD-2345", phone: "923111111111" })).toMatchObject({ error: "invalid_code" });
    expect(s.data).toHaveLength(1);
  });

  it("a retried verify from the same number after a successful write is still a success, with one row", () => {
    const s = createFakeScript();
    start(s);
    s.call({ action: "verify", code: "ABCD-2345", phone: "923001234567" });
    expect(s.call({ action: "verify", code: "ABCD-2345", phone: "+92 300 1234567" })).toEqual({ ok: true });
    expect(s.data).toHaveLength(1);
  });

  it("refuses an email that is already registered, at the start", () => {
    const s = createFakeScript();
    start(s);
    s.call({ action: "verify", code: "ABCD-2345", phone: "923001234567" });
    expect(start(s, { token: TOKEN_B, code: "WXYZ-6789", email: "SARA@example.com" })).toMatchObject({ ok: false, error: "already_registered" });
  });

  it("refuses a phone number that is already registered, at verification, and writes nothing", () => {
    const s = createFakeScript();
    start(s);
    s.call({ action: "verify", code: "ABCD-2345", phone: "923001234567" });
    start(s, { token: TOKEN_B, code: "WXYZ-6789", email: "other@example.com" });
    expect(s.call({ action: "verify", code: "WXYZ-6789", phone: "03001234567" })).toMatchObject({ ok: false, error: "already_registered" });
    expect(s.data).toHaveLength(1);
    expect(s.call({ action: "status", token: TOKEN_B })).toMatchObject({ state: "expired" });
  });

  it("the same form sent twice keeps one code", () => {
    const s = createFakeScript();
    start(s);
    expect(start(s, { code: "ZZZZ-9999" })).toMatchObject({ ok: true, code: "ABCD-2345" });
  });

  it("reports expired when the pending entry is gone", () => {
    const s = createFakeScript();
    start(s);
    s.cache.clear();
    expect(s.call({ action: "status", token: TOKEN_A })).toMatchObject({ state: "expired" });
    expect(s.call({ action: "verify", code: "ABCD-2345", phone: "923001234567" })).toMatchObject({ error: "invalid_code" });
  });

  it("neutralises a formula-like name and refuses a wrong secret or unknown action", () => {
    const s = createFakeScript();
    start(s, { name: "=HYPERLINK(1)" });
    s.call({ action: "verify", code: "ABCD-2345", phone: "923001234567" });
    expect(s.data[0]?.[2]).toBe("'=HYPERLINK(1)");
    expect(s.call({ action: "verify", code: "ABCD-2345", phone: "923001234567", secret: "wrong" })).toMatchObject({ error: "unauthorized" });
    expect(s.call({ action: "drop_table" })).toMatchObject({ error: "bad_request" });
  });

  it("the old direct-write action still enforces uniqueness", () => {
    const s = createFakeScript();
    const row = ["id", "2026-01-01T00:00:00Z", "Alex", "+15551234567", "alex@example.com", "No"];
    expect(s.call({ dedupeKey: "k1", row })).toEqual({ ok: true });
    expect(s.call({ dedupeKey: "k2", row })).toMatchObject({ error: "already_registered" });
  });
});

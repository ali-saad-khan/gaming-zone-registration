import { describe, expect, it } from "vitest";
import { createFakeScript, TOKEN_A, TOKEN_B } from "./fakeScript";

type Script = ReturnType<typeof createFakeScript>;
const LINK_A = "A".repeat(32);
const LINK_B = "B".repeat(32);
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const start = (s: Script, over: Record<string, unknown> = {}) =>
  s.call({ action: "link_start", token: TOKEN_A, link: LINK_A, name: "Sara Khan", phone: "923001234567", email: "sara@example.com", consent: true, ...over });

describe("WhatsApp link flow (real Code.gs)", () => {
  it("queues a message, writes nothing until the link is opened, then saves the typed number", () => {
    const s = createFakeScript();
    expect(start(s)).toMatchObject({ ok: true, state: "queued" });
    expect(s.data).toHaveLength(0);
    expect(s.call({ action: "status", token: TOKEN_A })).toMatchObject({ state: "queued" });

    expect(s.call({ action: "outbox_pop" })).toEqual({ ok: true, items: [{ id: LINK_A, phone: "923001234567", name: "Sara" }] });
    expect(s.call({ action: "outbox_pop" })).toEqual({ ok: true, items: [] }); // handed out once
    s.call({ action: "outbox_ack", id: LINK_A, status: "sent" });
    expect(s.call({ action: "status", token: TOKEN_A })).toMatchObject({ state: "sent" });
    expect(s.data).toHaveLength(0);

    expect(s.call({ action: "link_confirm", link: LINK_A })).toEqual({ ok: true });
    expect(s.data).toHaveLength(1);
    expect(s.data[0]?.slice(2)).toEqual(["Sara Khan", "+923001234567", "sara@example.com", "Yes"]);
    expect(s.call({ action: "status", token: TOKEN_A })).toMatchObject({ state: "verified" });
  });

  it("opening the link twice is still a success and never a second row", () => {
    const s = createFakeScript();
    start(s);
    s.call({ action: "link_confirm", link: LINK_A });
    expect(s.call({ action: "link_confirm", link: LINK_A })).toEqual({ ok: true });
    expect(s.data).toHaveLength(1);
  });

  it("the same form sent twice queues only one message", () => {
    const s = createFakeScript();
    start(s);
    start(s, { link: LINK_B });
    expect((s.call({ action: "outbox_pop" }) as { items: unknown[] }).items).toHaveLength(1);
  });

  it("refuses an email or phone that is already registered, at the start", () => {
    const s = createFakeScript();
    start(s);
    s.call({ action: "link_confirm", link: LINK_A });
    expect(start(s, { token: TOKEN_B, link: LINK_B, email: "SARA@example.com", phone: "923111111111" })).toMatchObject({ error: "already_registered" });
    expect(start(s, { token: TOKEN_B, link: LINK_B, email: "new@example.com", phone: "03001234567" })).toMatchObject({ error: "already_registered" });
    expect(s.call({ action: "outbox_pop" })).toEqual({ ok: true, items: [] });
  });

  it("two people racing for the same email: the second confirmation is refused and writes nothing", () => {
    const s = createFakeScript();
    start(s);
    start(s, { token: TOKEN_B, link: LINK_B, phone: "923111111111" });
    expect(s.call({ action: "link_confirm", link: LINK_A })).toEqual({ ok: true });
    expect(s.call({ action: "link_confirm", link: LINK_B })).toMatchObject({ error: "already_registered" });
    expect(s.data).toHaveLength(1);
  });

  it("a failed delivery marks the form failed and kills the link", () => {
    const s = createFakeScript();
    start(s);
    s.call({ action: "outbox_pop" });
    s.call({ action: "outbox_ack", id: LINK_A, status: "failed" });
    expect(s.call({ action: "status", token: TOKEN_A })).toMatchObject({ state: "failed" });
    expect(s.call({ action: "link_confirm", link: LINK_A })).toMatchObject({ error: "invalid_code" });
    expect(s.data).toHaveLength(0);
  });

  it("limits how often one number can be messaged, however it is written", () => {
    const s = createFakeScript();
    const formats = ["923001234567", "+92 300 1234567", "03001234567"];
    formats.forEach((phone, i) => expect(start(s, { token: uuid(i + 1), link: String(i).repeat(32), phone, email: `a${i}@example.com` })).toMatchObject({ ok: true }));
    expect(start(s, { token: uuid(9), link: "9".repeat(32), phone: "0300-1234567", email: "a9@example.com" })).toMatchObject({ ok: false, error: "rate_limited" });
    // a different number is unaffected
    expect(start(s, { token: uuid(10), link: "7".repeat(32), phone: "923009999999", email: "b@example.com" })).toMatchObject({ ok: true });
  });

  it("caps the total number of messages", () => {
    const s = createFakeScript();
    let refused = 0;
    for (let i = 1; i <= 160; i++) {
      const r = start(s, { token: uuid(i), link: String(i).padStart(32, "x"), phone: `92300${String(1000000 + i)}`, email: `u${i}@example.com` });
      if (r.error === "rate_limited") refused++;
      s.call({ action: "outbox_pop" }); // the bridge keeps the queue short
    }
    expect(refused).toBe(10);
  });

  it("hands out at most 5 messages per pull and skips entries that expired", () => {
    const s = createFakeScript();
    for (let i = 1; i <= 7; i++) start(s, { token: uuid(i), link: String(i).repeat(32), phone: `92300100000${i}`, email: `u${i}@example.com` });
    s.cache.delete("lpend:" + "2".repeat(32)); // one registration expired
    const first = (s.call({ action: "outbox_pop" }) as { items: { id: string }[] }).items;
    expect(first.map((i) => i[0 as never] ?? i.id)).not.toContain("2".repeat(32));
    expect(first.length).toBe(4);
    expect((s.call({ action: "outbox_pop" }) as { items: unknown[] }).items).toHaveLength(2);
  });

  it("rejects malformed tokens and a wrong secret", () => {
    const s = createFakeScript();
    expect(start(s, { link: "short" })).toMatchObject({ error: "bad_request" });
    expect(start(s, { token: "nope" })).toMatchObject({ error: "bad_request" });
    expect(start(s, { phone: "12" })).toMatchObject({ error: "bad_request" });
    expect(s.call({ action: "link_confirm", link: "../etc/passwd" })).toMatchObject({ error: "bad_request" });
    expect(s.call({ action: "outbox_pop", secret: "wrong" })).toMatchObject({ error: "unauthorized" });
  });

  it("an expired link reports invalid and saves nothing", () => {
    const s = createFakeScript();
    start(s);
    s.cache.clear();
    expect(s.call({ action: "link_confirm", link: LINK_A })).toMatchObject({ error: "invalid_code" });
    expect(s.call({ action: "status", token: TOKEN_A })).toMatchObject({ state: "expired" });
  });

  it("neutralises a formula-like name", () => {
    const s = createFakeScript();
    start(s, { name: "=HYPERLINK(1)" });
    s.call({ action: "link_confirm", link: LINK_A });
    expect(s.data[0]?.[2]).toBe("'=HYPERLINK(1)");
  });
});

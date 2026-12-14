import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

// Loads the real Code.gs and exercises its uniqueness helpers against a fake sheet.
const code = readFileSync(join(__dirname, "..", "apps-script", "Code.gs"), "utf8");
const ctx = vm.createContext({});
vm.runInContext(code, ctx);
const api = ctx as unknown as {
  phoneKey_: (v: string) => string;
  emailKey_: (v: string) => string;
  alreadyRegistered_: (sheet: unknown, phone: string, email: string) => boolean;
};

const fakeSheet = (rows: string[][]) => ({
  getLastRow: () => rows.length + 1,
  getRange: (_r: number, _c: number, n: number) => ({ getValues: () => rows.slice(0, n) }),
});

describe("Apps Script uniqueness", () => {
  it("matches the same phone written in different formats", () => {
    expect(api.phoneKey_("0312 4875936")).toBe(api.phoneKey_("+923124875936"));
    expect(api.phoneKey_("+1 (555) 123-4567")).toBe(api.phoneKey_("5551234567"));
    expect(api.phoneKey_("0312 4875937")).not.toBe(api.phoneKey_("0312 4875936"));
  });

  it("treats Gmail dots, +tags and case as the same address, but not other providers' dots", () => {
    expect(api.emailKey_("Alex.Morgan+games@gmail.com")).toBe(api.emailKey_("alexmorgan@googlemail.com"));
    expect(api.emailKey_("a.b@example.com")).not.toBe(api.emailKey_("ab@example.com"));
    expect(api.emailKey_("'+odd@example.com")).toBe("+odd@example.com");
  });

  it("detects a repeated email OR a repeated phone, and lets a new person through", () => {
    const sheet = fakeSheet([["+923124875936", "sara@example.com"]]);
    expect(api.alreadyRegistered_(sheet, "03124875936", "other@example.com")).toBe(true);
    expect(api.alreadyRegistered_(sheet, "03119999999", "SARA@example.com")).toBe(true);
    expect(api.alreadyRegistered_(sheet, "03119999999", "other@example.com")).toBe(false);
    expect(api.alreadyRegistered_(fakeSheet([]), "03124875936", "sara@example.com")).toBe(false);
  });
});

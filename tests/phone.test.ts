import { describe, expect, it } from "vitest";
import { maskPhone, normalizePhone } from "@/lib/phone";

const e164 = (input: string, country?: "PK" | "US") => {
  const r = normalizePhone(input, country);
  return r.ok ? r.e164 : `ERR: ${r.error}`;
};

describe("normalizePhone (default country Pakistan)", () => {
  it.each([
    "03124875936",
    "0312 4875936",
    "0312-4875936",
    "(0312) 487 5936",
    "3124875936",
    "+92 312 4875936",
    "+923124875936",
    "923124875936",
    "00923124875936",
    "+92 0312 4875936", // the local leading 0 left in after +92
    "  0312 4875936  ",
  ])("accepts %j as +923124875936", (input) => {
    expect(e164(input)).toBe("+923124875936");
  });

  it("blocks obviously fake numbers however they are written", () => {
    for (const fake of ["03333333333", "0333 3333333", "+92 333 3333333", "03000000000", "03001234567", "0345 7654321", "0312 1212121", "03121111122", "0300 5555512"]) {
      expect(e164(fake), fake).toMatch(/^ERR: That doesn't look like a real mobile number/);
    }
  });

  it("only allows real operator prefixes", () => {
    for (const ok of ["0300 4875936", "0315 4875936", "0321 4875936", "0333 4875936", "0345 4875936", "0355 4875936"]) expect(normalizePhone(ok).ok, ok).toBe(true);
    for (const bad of ["0350 4875936", "0360 4875936", "0370 4875936", "0390 4875936", "0356 4875936"]) expect(normalizePhone(bad).ok, bad).toBe(false);
  });

  it("accepts other mobile prefixes", () => {
    expect(e164("0321 8847391")).toBe("+923218847391");
    expect(e164("0345-1572233")).toBe("+923451572233");
  });

  it("rejects landlines, short, long and non-numeric input with a helpful message", () => {
    for (const bad of ["042 12345678", "0300123456", "031248759368", "12345", "abc", "=1+1", "0300 123 45 6 7 8 9 9", ""]) {
      const r = normalizePhone(bad);
      expect(r.ok, bad).toBe(false);
    }
    expect(e164("042 11111111")).toMatch(/^ERR: Enter a valid mobile number, for example 0312 4875936\.$/);
    expect(e164("")).toBe("ERR: Please enter your phone number.");
    expect(e164("call me")).toMatch(/digits only/);
  });

  it("still accepts a genuine international number typed with a +", () => {
    expect(e164("+1 415 555 2671")).toBe("+14155552671");
    expect(e164("+971 50 123 4567")).toMatch(/^\+971501234567$/);
  });

  it("rejects numbers that are valid nowhere", () => {
    expect(normalizePhone("+92 100 0000000").ok).toBe(false);
    expect(normalizePhone("+999 123").ok).toBe(false);
  });

  it("works with another default country", () => {
    expect(e164("(415) 555-2671", "US")).toBe("+14155552671");
  });

  it("masks a number for display", () => {
    expect(maskPhone("+923124875936")).toBe("+92•••••••936");
    expect(maskPhone("+923124875936")).not.toContain("3001234");
  });
});

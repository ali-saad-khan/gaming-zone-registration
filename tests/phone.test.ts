import { describe, expect, it } from "vitest";
import { maskPhone, normalizePhone } from "@/lib/phone";

const e164 = (input: string, country?: "PK" | "US") => {
  const r = normalizePhone(input, country);
  return r.ok ? r.e164 : `ERR: ${r.error}`;
};

describe("normalizePhone (default country Pakistan)", () => {
  it.each([
    "03001234567",
    "0300 1234567",
    "0300-1234567",
    "(0300) 123 4567",
    "3001234567",
    "+92 300 1234567",
    "+923001234567",
    "923001234567",
    "00923001234567",
    "+92 0300 1234567", // the local leading 0 left in after +92
    "  0300 1234567  ",
  ])("accepts %j as +923001234567", (input) => {
    expect(e164(input)).toBe("+923001234567");
  });

  it("accepts other mobile prefixes", () => {
    expect(e164("0321 7654321")).toBe("+923217654321");
    expect(e164("0345-1112233")).toBe("+923451112233");
  });

  it("rejects landlines, short, long and non-numeric input with a helpful message", () => {
    for (const bad of ["042 12345678", "0300123456", "030012345678", "12345", "abc", "=1+1", "0300 123 45 6 7 8 9 9", ""]) {
      const r = normalizePhone(bad);
      expect(r.ok, bad).toBe(false);
    }
    expect(e164("042 11111111")).toMatch(/^ERR: Enter a valid mobile number, for example 0300 1234567\.$/);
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
    expect(maskPhone("+923001234567")).toBe("+92•••••••567");
    expect(maskPhone("+923001234567")).not.toContain("3001234");
  });
});

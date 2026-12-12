import { describe, expect, it } from "vitest";
import { neutralizeFormula, sanitizePhone } from "@/lib/sanitize";

describe("formula injection guard", () => {
  it.each(["=SUM(A1)", "+1+1", "-2+3", "@cmd", "\tcmd", "\rcmd"])("neutralises %j", (v) => {
    expect(neutralizeFormula(v)).toBe(`'${v}`);
  });

  it("leaves normal text alone", () => {
    expect(neutralizeFormula("Alex Morgan")).toBe("Alex Morgan");
    expect(neutralizeFormula("a=b@c.com")).toBe("a=b@c.com");
  });

  it("keeps a clean +digits phone number but guards anything else", () => {
    expect(sanitizePhone("+15551234567")).toBe("+15551234567");
    expect(sanitizePhone("15551234567")).toBe("15551234567");
    expect(sanitizePhone("+1+1")).toBe("'+1+1");
  });
});

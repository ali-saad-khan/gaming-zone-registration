import { describe, expect, it } from "vitest";
import { validateRegistration } from "@/lib/validation";
import { validBody } from "./helpers";

describe("validateRegistration", () => {
  it("accepts a valid submission and normalises it", () => {
    const r = validateRegistration(validBody({ fullName: "  Alex   Morgan ", phone: "+1 (555) 123-4567" }));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data.fullName).toBe("Alex Morgan");
      expect(r.data.phone).toBe("+15551234567");
      expect(r.data.email).toBe("alex@example.com");
      expect(r.data.marketingConsent).toBe(false);
    }
  });

  it("defaults consent to false and honours true", () => {
    const base = validBody();
    delete (base as Record<string, unknown>).marketingConsent;
    const a = validateRegistration(base);
    const b = validateRegistration(validBody({ marketingConsent: true }));
    expect(a.ok && a.data.marketingConsent).toBe(false);
    expect(b.ok && b.data.marketingConsent).toBe(true);
  });

  it.each(["fullName", "phone", "email", "clientToken"])("rejects a missing %s", (field) => {
    const r = validateRegistration(validBody({ [field]: "" }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[field as keyof typeof r.errors]).toBeTruthy();
  });

  it.each(["plainaddress", "a@b", "a b@example.com", "a@@example.com", "a..b@example.com", "@example.com", "a@example..com"])(
    "rejects invalid email %s",
    (email) => {
      expect(validateRegistration(validBody({ email })).ok).toBe(false);
    },
  );

  it("rejects over-long input", () => {
    expect(validateRegistration(validBody({ fullName: "A".repeat(81) })).ok).toBe(false);
    expect(validateRegistration(validBody({ email: `${"a".repeat(250)}@example.com` })).ok).toBe(false);
    expect(validateRegistration(validBody({ phone: "1".repeat(30) })).ok).toBe(false);
  });

  it("rejects invalid phone numbers and names", () => {
    expect(validateRegistration(validBody({ phone: "12345" })).ok).toBe(false);
    expect(validateRegistration(validBody({ phone: "call me" })).ok).toBe(false);
    expect(validateRegistration(validBody({ phone: "=1+1" })).ok).toBe(false);
    expect(validateRegistration(validBody({ fullName: "12345" })).ok).toBe(false);
    expect(validateRegistration(validBody({ fullName: "Bad\u0000Name" })).ok).toBe(false);
  });

  it("rejects wrong types and a malformed token", () => {
    expect(validateRegistration(validBody({ fullName: { a: 1 } })).ok).toBe(false);
    expect(validateRegistration(validBody({ marketingConsent: "yes" })).ok).toBe(false);
    expect(validateRegistration(validBody({ clientToken: "not-a-uuid" })).ok).toBe(false);
    expect(validateRegistration(null).ok).toBe(false);
    expect(validateRegistration("text").ok).toBe(false);
  });

  it("accepts non-latin names", () => {
    expect(validateRegistration(validBody({ fullName: "محمد علی" })).ok).toBe(true);
  });
});

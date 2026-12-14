import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js/min";
import { LIMITS } from "./config";

/** The country whose local formats are accepted (03001234567). Set NEXT_PUBLIC_DEFAULT_PHONE_COUNTRY to change it. */
export const DEFAULT_COUNTRY = (process.env.NEXT_PUBLIC_DEFAULT_PHONE_COUNTRY?.trim().toUpperCase() || "PK") as CountryCode;

export const PHONE_PLACEHOLDER = DEFAULT_COUNTRY === "PK" ? "0300 1234567" : "+1 415 555 2671";

const HELP =
  DEFAULT_COUNTRY === "PK"
    ? "Enter a valid mobile number, for example 0300 1234567."
    : "Enter a valid phone number including the country code.";

export type PhoneResult = { ok: true; e164: string } | { ok: false; error: string };

/**
 * Turns whatever a customer typed into one canonical number (+923001234567).
 * Accepts local formats (0300 1234567, 3001234567), international ones (+92 300 1234567, 0092...) and
 * the common mistake "+92 0300..." (the local leading 0 left in).
 * For Pakistan only mobile numbers are accepted, because the code is sent on WhatsApp.
 */
export function normalizePhone(input: string, country: CountryCode = DEFAULT_COUNTRY): PhoneResult {
  const raw = input.trim();
  if (!raw) return { ok: false, error: "Please enter your phone number." };
  if (raw.length > LIMITS.phoneRawMax || !/^\+?[\d\s\-()]+$/.test(raw)) {
    return { ok: false, error: "Use digits only, with an optional + at the start." };
  }
  const cleaned = raw.replace(/^(\+|00)92[\s\-()]*0/, "+92");
  const parsed = parsePhoneNumberFromString(cleaned, country);
  if (!parsed || !parsed.isValid()) return { ok: false, error: HELP };
  if (parsed.country === "PK" && !/^3\d{9}$/.test(parsed.nationalNumber)) return { ok: false, error: HELP };
  return { ok: true, e164: parsed.number };
}

/** "+923001234567" -> "+92•••••567": enough to recognise the number, not to read it from over a shoulder. */
export function maskPhone(e164: string): string {
  const digits = e164.replace(/\D/g, "");
  return `+${digits.slice(0, 2)}${"•".repeat(Math.max(digits.length - 5, 3))}${digits.slice(-3)}`;
}

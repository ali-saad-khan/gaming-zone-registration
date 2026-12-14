import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js/min";
import { LIMITS } from "./config";

/** The country whose local formats are accepted (03124875936). Set NEXT_PUBLIC_DEFAULT_PHONE_COUNTRY to change it. */
export const DEFAULT_COUNTRY = (process.env.NEXT_PUBLIC_DEFAULT_PHONE_COUNTRY?.trim().toUpperCase() || "PK") as CountryCode;

export const PHONE_PLACEHOLDER = DEFAULT_COUNTRY === "PK" ? "0312 4875936" : "+1 415 555 2671";

const HELP =
  DEFAULT_COUNTRY === "PK"
    ? "Enter a valid mobile number, for example 0312 4875936."
    : "Enter a valid phone number including the country code.";

// Real Pakistani mobile numbers: 3 + operator code (30x Jazz, 31x Zong, 32x Jazz/Warid, 33x Ufone, 34x Telenor, 355 SCOM) + 7 digits.
const PK_MOBILE = /^3(?:[0-4]\d|55)\d{7}$/;

/** Rejects numbers nobody owns: 03333333333, 0300 0000000, 0312 1212121, 0312 4875936, 0345 7654321, long runs. */
function looksFake(subscriber: string): boolean {
  if (new Set(subscriber).size <= 2) return true; // 3333333, 1212121, 0000011
  if (/(\d)\1{4}/.test(subscriber)) return true; // five of the same digit in a row
  const d = [...subscriber].map(Number);
  const steps = d.slice(1).map((x, i) => x - (d[i] as number));
  return steps.every((x) => x === 1) || steps.every((x) => x === -1); // 1234567 / 7654321
}

export type PhoneResult = { ok: true; e164: string } | { ok: false; error: string };

/**
 * Turns whatever a customer typed into one canonical number (+923124875936).
 * Accepts local formats (0312 4875936, 3001234567), international ones (+92 300 1234567, 0092...) and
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
  if (parsed.country === "PK") {
    const n = parsed.nationalNumber;
    if (!PK_MOBILE.test(n)) return { ok: false, error: HELP };
    if (looksFake(n.slice(3))) return { ok: false, error: "That doesn't look like a real mobile number. Please enter your own number." };
  }
  return { ok: true, e164: parsed.number };
}

/** "+923124875936" -> "+92•••••567": enough to recognise the number, not to read it from over a shoulder. */
export function maskPhone(e164: string): string {
  const digits = e164.replace(/\D/g, "");
  return `+${digits.slice(0, 2)}${"•".repeat(Math.max(digits.length - 5, 3))}${digits.slice(-3)}`;
}

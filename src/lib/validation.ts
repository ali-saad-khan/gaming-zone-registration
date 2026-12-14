import { LIMITS } from "./config";
import { normalizePhone } from "./phone";

export type RegistrationInput = {
  fullName: string;
  phone: string;
  email: string;
  marketingConsent: boolean;
  clientToken: string;
};

export type FieldErrors = Partial<Record<keyof RegistrationInput, string>>;

export type ValidationResult =
  | { ok: true; data: RegistrationInput }
  | { ok: false; errors: FieldErrors };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

function asString(v: unknown): string {
  return typeof v === "string" ? v : "";
}

/** Shared by the browser (for usability) and the server (for security). */
export function validateRegistration(input: unknown): ValidationResult {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const errors: FieldErrors = {};

  const fullName = asString(raw.fullName).replace(/\s+/g, " ").trim();
  if (!fullName) errors.fullName = "Please enter your full name.";
  else if (fullName.length < LIMITS.nameMin) errors.fullName = "Your name looks too short.";
  else if (fullName.length > LIMITS.nameMax) errors.fullName = `Please keep your name under ${LIMITS.nameMax} characters.`;
  else if (CONTROL_CHARS.test(fullName) || !/\p{L}/u.test(fullName)) errors.fullName = "Please enter a valid name.";

  // Any local or international format is accepted and stored as one canonical number (+923124875936).
  const phoneResult = normalizePhone(asString(raw.phone));
  let phone = "";
  if (phoneResult.ok) phone = phoneResult.e164;
  else errors.phone = phoneResult.error;

  const email = asString(raw.email).trim().toLowerCase();
  if (!email) errors.email = "Please enter your email address.";
  else if (email.length > LIMITS.emailMax || email.includes("..") || !EMAIL.test(email)) {
    errors.email = "Please enter a valid email address.";
  }

  if (raw.marketingConsent !== undefined && typeof raw.marketingConsent !== "boolean") {
    errors.marketingConsent = "Invalid value.";
  }
  const marketingConsent = raw.marketingConsent === true;

  const clientToken = asString(raw.clientToken);
  if (!UUID.test(clientToken)) errors.clientToken = "Invalid request. Please reload the page.";

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, data: { fullName, phone, email, marketingConsent, clientToken } };
}

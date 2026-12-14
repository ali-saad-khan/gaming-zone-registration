import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { saveRegistration, SheetsError, startLinkVerification, startVerification } from "./sheets";
import type { RegistrationInput } from "./validation";

export type RegisterOutcome =
  | { status: "saved" }
  | { status: "duplicate" } // the very same form submission arrived again (double tap / retry)
  | { status: "already_registered" } // a different submission with an email or phone already on the sheet
  | { status: "failed"; reason: "not_configured" | "unavailable" | "rejected" };

const DUPLICATE_WINDOW_MS = 10 * 60 * 1000;

// Remembers which form submissions (by token) were already saved recently, so a double tap or a
// retry is answered with success without a second call. Only a hash is kept, never personal data.
// In-memory and per instance. Uniqueness of email and phone is NOT decided here: the Apps Script
// checks the sheet itself while holding a lock, which is the only place that sees every instance.
const saved = new Map<string, number>();
const inFlight = new Map<string, Promise<RegisterOutcome>>();

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

function prune(now: number) {
  for (const [k, t] of saved) if (now - t > DUPLICATE_WINDOW_MS) saved.delete(k);
}

export function resetRegisterState() {
  saved.clear();
  inFlight.clear();
}

export async function registerCustomer(input: RegistrationInput, now = new Date()): Promise<RegisterOutcome> {
  const tokenKey = `t:${sha(input.clientToken)}`;
  prune(now.getTime());

  if (saved.has(tokenKey)) return { status: "duplicate" };
  const running = inFlight.get(tokenKey);
  if (running) return running.then((r) => (r.status === "saved" ? { status: "duplicate" } : r));

  const work = (async (): Promise<RegisterOutcome> => {
    try {
      await saveRegistration(
        {
          submissionId: randomUUID(),
          submittedAtUtc: now.toISOString(),
          fullName: input.fullName,
          phone: input.phone,
          email: input.email,
          marketingConsent: input.marketingConsent,
        },
        input.clientToken,
      );
      saved.set(tokenKey, now.getTime());
      return { status: "saved" };
    } catch (err) {
      if (err instanceof SheetsError && err.code === "already_registered") return { status: "already_registered" };
      const reason = err instanceof SheetsError && (err.code === "not_configured" || err.code === "rejected") ? err.code : "unavailable";
      // Log the failure category only. Never log names, phones or emails.
      console.error(`[register] save failed: ${reason}`);
      return { status: "failed", reason };
    } finally {
      inFlight.delete(tokenKey);
    }
  })();
  inFlight.set(tokenKey, work);
  return work;
}

// Unambiguous characters only (no 0/O, 1/I/L), so a code is easy to read aloud and retype.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export function newVerificationCode(): string {
  const pick = () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  const part = () => Array.from({ length: 4 }, pick).join("");
  return `${part()}-${part()}`;
}

export type StartOutcome =
  | { status: "pending"; code: string }
  | { status: "already_registered" }
  | { status: "failed"; reason: "not_configured" | "unavailable" | "rejected" };

/** WhatsApp mode: nothing is saved until the customer's WhatsApp message arrives. */
export async function startWhatsAppRegistration(input: RegistrationInput): Promise<StartOutcome> {
  try {
    const code = await startVerification({
      token: input.clientToken,
      code: newVerificationCode(),
      name: input.fullName,
      email: input.email,
      consent: input.marketingConsent,
    });
    return { status: "pending", code };
  } catch (err) {
    if (err instanceof SheetsError && err.code === "already_registered") return { status: "already_registered" };
    const reason = err instanceof SheetsError && (err.code === "not_configured" || err.code === "rejected") ? err.code : "unavailable";
    console.error(`[register] start failed: ${reason}`);
    return { status: "failed", reason };
  }
}

export type LinkOutcome =
  | { status: "queued" }
  | { status: "already_registered" }
  | { status: "rate_limited" }
  | { status: "failed"; reason: "not_configured" | "unavailable" | "rejected" };

/** WhatsApp-link mode: park the registration and queue the message. Nothing is saved until the link is opened. */
export async function startLinkRegistration(input: RegistrationInput): Promise<LinkOutcome> {
  try {
    await startLinkVerification({
      token: input.clientToken,
      link: randomBytes(24).toString("base64url"), // 32 characters, unguessable, single use
      name: input.fullName,
      phone: input.phone.replace(/\D/g, ""),
      email: input.email,
      consent: input.marketingConsent,
    });
    return { status: "queued" };
  } catch (err) {
    if (err instanceof SheetsError && err.code === "already_registered") return { status: "already_registered" };
    if (err instanceof SheetsError && err.code === "rate_limited") return { status: "rate_limited" };
    const reason = err instanceof SheetsError && (err.code === "not_configured" || err.code === "rejected") ? err.code : "unavailable";
    console.error(`[register] link start failed: ${reason}`);
    return { status: "failed", reason };
  }
}

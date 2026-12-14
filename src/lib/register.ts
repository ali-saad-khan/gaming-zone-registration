import { createHash, randomInt, randomUUID } from "node:crypto";
import { checkOtp, resendOtp, saveRegistration, SheetsError, startOtp } from "./sheets";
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

// ---- WhatsApp OTP: nothing is saved until the right code is entered ------------------------------

/** A random 6-digit code, with leading zeros kept ("004821"). */
export function newOtp(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export type OtpStartOutcome =
  | { status: "sent" }
  | { status: "already_registered" }
  | { status: "rate_limited" }
  | { status: "failed"; reason: "not_configured" | "unavailable" | "rejected" };

const failReason = (err: unknown): "not_configured" | "unavailable" | "rejected" =>
  err instanceof SheetsError && (err.code === "not_configured" || err.code === "rejected") ? err.code : "unavailable";

export async function startOtpRegistration(input: RegistrationInput): Promise<OtpStartOutcome> {
  try {
    await startOtp({
      token: input.clientToken,
      code: newOtp(),
      name: input.fullName,
      phone: input.phone.replace(/\D/g, ""),
      email: input.email,
      consent: input.marketingConsent,
    });
    return { status: "sent" };
  } catch (err) {
    if (err instanceof SheetsError && err.code === "already_registered") return { status: "already_registered" };
    if (err instanceof SheetsError && err.code === "rate_limited") return { status: "rate_limited" };
    console.error(`[register] otp start failed: ${failReason(err)}`);
    return { status: "failed", reason: failReason(err) };
  }
}

export type OtpResendOutcome =
  | { status: "sent" }
  | { status: "too_soon"; waitSeconds: number }
  | { status: "resend_limit" | "rate_limited" | "expired" }
  | { status: "failed"; reason: "not_configured" | "unavailable" | "rejected" };

export async function resendOtpCode(token: string): Promise<OtpResendOutcome> {
  try {
    await resendOtp(token, newOtp());
    return { status: "sent" };
  } catch (err) {
    if (err instanceof SheetsError) {
      if (err.code === "too_soon") return { status: "too_soon", waitSeconds: Number(err.data.waitSeconds) || 60 };
      if (err.code === "resend_limit" || err.code === "rate_limited" || err.code === "expired") return { status: err.code };
    }
    console.error(`[register] otp resend failed: ${failReason(err)}`);
    return { status: "failed", reason: failReason(err) };
  }
}

export type OtpCheckOutcome =
  | { status: "verified" }
  | { status: "wrong_code"; attemptsLeft: number }
  | { status: "expired" | "too_many_attempts" | "already_registered" }
  | { status: "failed"; reason: "not_configured" | "unavailable" | "rejected" };

export async function checkOtpCode(token: string, code: string): Promise<OtpCheckOutcome> {
  try {
    await checkOtp(token, code);
    return { status: "verified" };
  } catch (err) {
    if (err instanceof SheetsError) {
      if (err.code === "wrong_code") return { status: "wrong_code", attemptsLeft: Number(err.data.attemptsLeft) || 0 };
      if (err.code === "expired" || err.code === "too_many_attempts" || err.code === "already_registered") return { status: err.code };
    }
    console.error(`[register] otp check failed: ${failReason(err)}`); // never log the code or the number
    return { status: "failed", reason: failReason(err) };
  }
}

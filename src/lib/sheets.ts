import { getSheetsConfig } from "./config";
import { neutralizeFormula, sanitizePhone } from "./sanitize";

export type SheetRow = {
  submissionId: string;
  submittedAtUtc: string;
  fullName: string;
  phone: string;
  email: string;
  marketingConsent: boolean;
};

export type SheetsErrorCode =
  | "not_configured"
  | "unavailable"
  | "rejected"
  | "already_registered"
  | "rate_limited"
  | "expired"
  | "wrong_code"
  | "too_many_attempts"
  | "too_soon"
  | "resend_limit";

export class SheetsError extends Error {
  constructor(
    public readonly code: SheetsErrorCode,
    message: string,
    /** The script's answer, for final errors that carry details (attempts left, seconds to wait). */
    public readonly data: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "SheetsError";
  }
}

const TIMEOUT_MS = 10_000;
// Answers from the script that are final: retrying cannot change them.
const FINAL_ERRORS = new Set<string>(["already_registered", "rate_limited", "expired", "wrong_code", "too_many_attempts", "too_soon", "resend_limit"]);

async function post(url: string, body: string): Promise<Response> {
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" }, // avoids a CORS preflight on Apps Script
    body,
    redirect: "follow", // Apps Script answers with a redirect to the response
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

/**
 * Calls one Apps Script action, with one automatic retry for a temporary failure.
 * The retry is safe: the script remembers dedupe keys and pending codes.
 * Never logs or includes personal data in an error message.
 */
async function callScript(action: string, fields: Record<string, unknown>): Promise<Record<string, unknown>> {
  const config = getSheetsConfig();
  if (!config) throw new SheetsError("not_configured", "Google integration is not configured");

  const body = JSON.stringify({ secret: config.secret, action, ...fields });

  let lastFailure: SheetsError | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await post(config.url, body);
      if (res.status >= 500) {
        lastFailure = new SheetsError("unavailable", `Apps Script returned HTTP ${res.status}`);
        continue;
      }
      if (!res.ok) throw new SheetsError("rejected", `Apps Script returned HTTP ${res.status}`);
      const json = (await res.json().catch(() => null)) as ({ ok?: boolean; error?: string } & Record<string, unknown>) | null;
      if (json?.ok === true) return json;
      if (json?.error && FINAL_ERRORS.has(json.error)) {
        throw new SheetsError(json.error as SheetsErrorCode, `Apps Script answered ${json.error}`, json);
      }
      // The script answered but did not confirm (wrong secret, bad payload, lock timeout...).
      if (json?.error === "busy") {
        lastFailure = new SheetsError("unavailable", "Sheet is busy");
        continue;
      }
      throw new SheetsError("rejected", `Apps Script rejected the call${json?.error ? `: ${json.error}` : ""}`);
    } catch (err) {
      if (err instanceof SheetsError && err.code !== "unavailable") throw err;
      lastFailure = new SheetsError("unavailable", "Could not reach Apps Script");
    }
  }
  throw lastFailure ?? new SheetsError("unavailable", "Could not reach Apps Script");
}

/**
 * Plain mode: appends one row, unless the sheet already holds the same email or phone number
 * (then it throws SheetsError "already_registered" and writes nothing).
 * `dedupeKey` lets the script ignore a retried request.
 */
export async function saveRegistration(row: SheetRow, dedupeKey: string): Promise<void> {
  await callScript("register", {
    dedupeKey,
    row: [
      row.submissionId,
      row.submittedAtUtc,
      neutralizeFormula(row.fullName),
      sanitizePhone(row.phone),
      neutralizeFormula(row.email),
      row.marketingConsent ? "Yes" : "No",
    ],
  });
}

// ---- WhatsApp OTP ---------------------------------------------------------------------------------

/** Parks the registration (only a hash of the code is kept) and queues the WhatsApp message. Nothing is written to the sheet. */
export async function startOtp(input: { token: string; code: string; name: string; phone: string; email: string; consent: boolean }): Promise<void> {
  await callScript("otp_start", input);
}

/** A new code for the same registration (cooldown and a maximum number of resends are enforced by the script). */
export async function resendOtp(token: string, code: string): Promise<void> {
  await callScript("otp_resend", { token, code });
}

/** Checks the code. When it is right the row is written, with the number the code was sent to. */
export async function checkOtp(token: string, code: string): Promise<void> {
  await callScript("otp_check", { token, code });
}

export type VerificationState = "verified" | "queued" | "sent" | "failed" | "expired";

export async function verificationStatus(token: string): Promise<VerificationState> {
  const res = await callScript("status", { token });
  const known: string[] = ["verified", "queued", "sent", "failed"];
  return typeof res.state === "string" && known.includes(res.state) ? (res.state as VerificationState) : "expired";
}

export type OutboxItem = { id: string; phone: string; code: string };

/** The bridge takes the queued messages (each is handed out once). */
export async function popOutbox(): Promise<OutboxItem[]> {
  const res = await callScript("outbox_pop", {});
  return Array.isArray(res.items) ? (res.items as OutboxItem[]) : [];
}

export async function ackOutbox(id: string, status: "sent" | "failed"): Promise<void> {
  await callScript("outbox_ack", { id, status });
}

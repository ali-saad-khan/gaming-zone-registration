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

export class SheetsError extends Error {
  constructor(
    public readonly code: "not_configured" | "unavailable" | "rejected" | "already_registered",
    message: string,
  ) {
    super(message);
    this.name = "SheetsError";
  }
}

const TIMEOUT_MS = 10_000;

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
 * Appends one row, unless the sheet already holds the same email or phone number
 * (then it throws SheetsError "already_registered" and writes nothing). `dedupeKey` lets the Apps Script ignore a retried request, so the one
 * automatic retry below can never create a second row.
 * Never logs or includes personal data in an error message.
 */
export async function saveRegistration(row: SheetRow, dedupeKey: string): Promise<void> {
  const config = getSheetsConfig();
  if (!config) throw new SheetsError("not_configured", "Google integration is not configured");

  const body = JSON.stringify({
    secret: config.secret,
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

  let lastFailure: SheetsError | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await post(config.url, body);
      if (res.status >= 500) {
        lastFailure = new SheetsError("unavailable", `Apps Script returned HTTP ${res.status}`);
        continue;
      }
      if (!res.ok) throw new SheetsError("rejected", `Apps Script returned HTTP ${res.status}`);
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (json?.ok === true) return;
      // The script answered but did not confirm the write (wrong secret, bad payload, lock timeout...).
      if (json?.error === "already_registered") {
        throw new SheetsError("already_registered", "Email or phone number is already on the sheet");
      }
      if (json?.error === "busy") {
        lastFailure = new SheetsError("unavailable", "Sheet is busy");
        continue;
      }
      throw new SheetsError("rejected", `Apps Script rejected the write${json?.error ? `: ${json.error}` : ""}`);
    } catch (err) {
      if (err instanceof SheetsError && (err.code === "rejected" || err.code === "already_registered")) throw err;
      lastFailure = new SheetsError("unavailable", "Could not reach Apps Script");
    }
  }
  throw lastFailure ?? new SheetsError("unavailable", "Could not reach Apps Script");
}

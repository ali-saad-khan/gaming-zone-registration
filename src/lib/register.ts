import { createHash, randomUUID } from "crypto";
import { saveRegistration, SheetsError } from "./sheets";
import type { RegistrationInput } from "./validation";

export type RegisterOutcome =
  | { status: "saved" }
  | { status: "duplicate" }
  | { status: "failed"; reason: "not_configured" | "unavailable" | "rejected" };

const DUPLICATE_WINDOW_MS = 10 * 60 * 1000;

// Remembers what was already saved recently. Only hashes are kept, never the personal data.
// In-memory and per instance (see README): the Apps Script dedupe key is the global guard.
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
  const contentKey = `c:${sha(`${input.email}|${input.phone}`)}`;
  prune(now.getTime());

  if (saved.has(tokenKey) || saved.has(contentKey)) return { status: "duplicate" };
  const running = inFlight.get(tokenKey) ?? inFlight.get(contentKey);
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
      saved.set(contentKey, now.getTime());
      return { status: "saved" };
    } catch (err) {
      const reason = err instanceof SheetsError ? err.code : "unavailable";
      // Log the failure category only. Never log names, phones or emails.
      console.error(`[register] save failed: ${reason}`);
      return { status: "failed", reason };
    } finally {
      inFlight.delete(tokenKey);
      inFlight.delete(contentKey);
    }
  })();
  inFlight.set(tokenKey, work);
  inFlight.set(contentKey, work);
  return work;
}

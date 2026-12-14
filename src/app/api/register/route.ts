import { getBridgeToken, LIMITS, verificationMode } from "@/lib/config";
import { boundedText, clientIp, reply, sameOrigin } from "@/lib/http";
import { registrationLimiter, SUCCESS_COOKIE } from "@/lib/limiter";
import { maskPhone } from "@/lib/phone";
import { registerCustomer, startOtpRegistration } from "@/lib/register";
import { validateRegistration } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALREADY = {
  ok: false,
  code: "already_registered",
  error: "This phone number or email address is already registered. Each person can register once.",
};
const NOT_READY = { ok: false, error: "Registration is not available right now. Please ask a member of staff." };

export async function POST(req: Request) {
  if (!sameOrigin(req)) return reply({ ok: false, error: "Request not allowed." }, 403);

  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return reply({ ok: false, error: "Unsupported request." }, 415);
  }

  if (!registrationLimiter.allow(clientIp(req))) {
    return reply({ ok: false, error: "Too many attempts. Please wait a few minutes and try again." }, 429, { "Retry-After": "600" });
  }

  const text = await boundedText(req, LIMITS.bodyMaxBytes);
  if (text === null) return reply({ ok: false, error: "Request too large." }, 413);

  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    return reply({ ok: false, error: "Invalid request." }, 400);
  }

  // Honeypot: a hidden field that real visitors never fill. Bots do. Nothing is saved.
  if (payload && typeof payload === "object" && (payload as Record<string, unknown>).website) {
    return reply({ ok: true }, 200);
  }

  const result = validateRegistration(payload);
  if (!result.ok) return reply({ ok: false, error: "Please check the highlighted fields.", fields: result.errors }, 400);

  // WhatsApp OTP mode: send a code to the typed number. Nothing is saved until the right code comes back.
  if (verificationMode() === "whatsapp-otp") {
    if (!getBridgeToken()) return reply(NOT_READY, 503);
    const started = await startOtpRegistration(result.data);
    if (started.status === "already_registered") return reply(ALREADY, 409);
    if (started.status === "rate_limited") {
      return reply({ ok: false, code: "rate_limited", error: "We've already sent several codes to that number. Please wait a while, or ask a member of staff." }, 429);
    }
    if (started.status === "failed") {
      return reply(started.reason === "not_configured" ? NOT_READY : { ok: false, error: "We couldn't start your registration. Please try again in a moment." }, started.reason === "not_configured" ? 503 : 502);
    }
    return reply({ ok: true, otp: { to: maskPhone(result.data.phone) } }, 200);
  }

  const outcome = await registerCustomer(result.data);
  if (outcome.status === "already_registered") return reply(ALREADY, 409);
  if (outcome.status === "failed") {
    const notReady = outcome.reason === "not_configured";
    return reply(notReady ? NOT_READY : { ok: false, error: "We couldn't save your registration. Please try again in a moment." }, notReady ? 503 : 502);
  }

  const res = reply({ ok: true }, 200);
  // Lets the thank-you page confirm that a save really happened. Holds no personal data.
  res.cookies.set(SUCCESS_COOKIE, "1", { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 300 });
  return res;
}

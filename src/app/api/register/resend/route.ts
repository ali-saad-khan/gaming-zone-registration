import { LIMITS } from "@/lib/config";
import { boundedText, clientIp, reply, sameOrigin } from "@/lib/http";
import { otpLimiter } from "@/lib/limiter";
import { resendOtpCode } from "@/lib/register";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** "Send the code again". The script enforces a 60 second wait, at most 3 sends per registration, and the per-number limits. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return reply({ ok: false, error: "Request not allowed." }, 403);
  const text = await boundedText(req, LIMITS.bodyMaxBytes);
  let token = "";
  try {
    token = text === null ? "" : String((JSON.parse(text) as { token?: unknown }).token ?? "");
  } catch {
    /* stays empty */
  }
  if (!UUID.test(token)) return reply({ ok: false, error: "Invalid request. Please reload the page." }, 400);
  if (!otpLimiter.allow(token) || !otpLimiter.allow(`ip:${clientIp(req)}`)) {
    return reply({ ok: false, error: "Too many attempts. Please wait a few minutes." }, 429, { "Retry-After": "600" });
  }

  const outcome = await resendOtpCode(token);
  switch (outcome.status) {
    case "sent":
      return reply({ ok: true }, 200);
    case "too_soon":
      return reply({ ok: false, code: "too_soon", waitSeconds: outcome.waitSeconds, error: `Please wait ${outcome.waitSeconds} seconds before asking for another code.` }, 429);
    case "resend_limit":
    case "rate_limited":
      return reply({ ok: false, code: outcome.status, error: "No more codes can be sent right now. Please wait a while, or ask a member of staff." }, 429);
    case "expired":
      return reply({ ok: false, code: "expired", error: "This registration has expired. Please start again." }, 410);
    default:
      return reply({ ok: false, error: "We couldn't send a new code just now. Please try again in a moment." }, 502);
  }
}

import { LIMITS } from "@/lib/config";
import { boundedText, clientIp, reply, sameOrigin } from "@/lib/http";
import { otpLimiter, SUCCESS_COOKIE } from "@/lib/limiter";
import { checkOtpCode } from "@/lib/register";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The customer typed the code they received on WhatsApp. A right code saves the registration. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return reply({ ok: false, error: "Request not allowed." }, 403);
  const text = await boundedText(req, LIMITS.bodyMaxBytes);
  let body: { token?: unknown; code?: unknown } = {};
  try {
    body = text === null ? {} : (JSON.parse(text) as typeof body);
  } catch {
    /* stays empty */
  }
  const token = typeof body.token === "string" ? body.token : "";
  const code = typeof body.code === "string" ? body.code.replace(/\s+/g, "") : "";
  if (!UUID.test(token)) return reply({ ok: false, error: "Invalid request. Please reload the page." }, 400);
  if (!/^\d{6}$/.test(code)) return reply({ ok: false, code: "bad_format", error: "The code is 6 digits." }, 400);
  if (!otpLimiter.allow(token) || !otpLimiter.allow(`ip:${clientIp(req)}`)) {
    return reply({ ok: false, error: "Too many attempts. Please wait a few minutes." }, 429, { "Retry-After": "600" });
  }

  const outcome = await checkOtpCode(token, code);
  switch (outcome.status) {
    case "verified": {
      const res = reply({ ok: true }, 200);
      res.cookies.set(SUCCESS_COOKIE, "1", { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 300 });
      return res;
    }
    case "wrong_code":
      return reply(
        { ok: false, code: "wrong_code", attemptsLeft: outcome.attemptsLeft, error: outcome.attemptsLeft > 0 ? `That code isn't right. ${outcome.attemptsLeft} ${outcome.attemptsLeft === 1 ? "try" : "tries"} left.` : "That code isn't right." },
        422,
      );
    case "too_many_attempts":
      return reply({ ok: false, code: "too_many_attempts", error: "Too many wrong codes. Please start again." }, 422);
    case "expired":
      return reply({ ok: false, code: "expired", error: "This code has expired. Please start again." }, 410);
    case "already_registered":
      return reply({ ok: false, code: "already_registered", error: "This phone number or email address is already registered." }, 409);
    default:
      return reply({ ok: false, error: "We couldn't check the code just now. Please try again in a moment." }, 502);
  }
}

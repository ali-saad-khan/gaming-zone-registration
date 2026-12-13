import { NextResponse } from "next/server";
import { LIMITS } from "@/lib/config";
import { registrationLimiter, SUCCESS_COOKIE } from "@/lib/limiter";
import { registerCustomer } from "@/lib/register";
import { validateRegistration } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const json = (body: Record<string, unknown>, status: number, headers?: Record<string, string>) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });

function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return fwd || req.headers.get("x-real-ip") || "unknown";
}

export async function POST(req: Request) {
  // Same-origin only. Browsers always send Origin on cross-site POSTs.
  const origin = req.headers.get("origin");
  const host = req.headers.get("host");
  if (origin) {
    let originHost = "";
    try {
      originHost = new URL(origin).host;
    } catch {
      /* invalid origin falls through to the rejection below */
    }
    if (originHost !== host) return json({ ok: false, error: "Request not allowed." }, 403);
  }

  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return json({ ok: false, error: "Unsupported request." }, 415);
  }
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > LIMITS.bodyMaxBytes) return json({ ok: false, error: "Request too large." }, 413);

  if (!registrationLimiter.allow(clientIp(req))) {
    return json({ ok: false, error: "Too many attempts. Please wait a few minutes and try again." }, 429, {
      "Retry-After": "600",
    });
  }

  const text = await req.text();
  if (Buffer.byteLength(text) > LIMITS.bodyMaxBytes) return json({ ok: false, error: "Request too large." }, 413);

  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    return json({ ok: false, error: "Invalid request." }, 400);
  }

  // Honeypot: a hidden field that real visitors never fill. Bots do. Nothing is saved.
  if (payload && typeof payload === "object" && (payload as Record<string, unknown>).website) {
    return json({ ok: true }, 200);
  }

  const result = validateRegistration(payload);
  if (!result.ok) return json({ ok: false, error: "Please check the highlighted fields.", fields: result.errors }, 400);

  const outcome = await registerCustomer(result.data);
  if (outcome.status === "already_registered") {
    return json(
      { ok: false, code: "already_registered", error: "This phone number or email address is already registered. Each person can register once." },
      409,
    );
  }
  if (outcome.status === "failed") {
    const notReady = outcome.reason === "not_configured";
    return json(
      {
        ok: false,
        error: notReady
          ? "Registration is not available right now. Please ask a member of staff."
          : "We couldn't save your registration. Please try again in a moment.",
      },
      notReady ? 503 : 502,
    );
  }

  const res = json({ ok: true }, 200);
  // Lets the thank-you page confirm that a save really happened. Holds no personal data.
  res.cookies.set(SUCCESS_COOKIE, "1", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 300,
  });
  return res;
}

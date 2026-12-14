import { NextResponse } from "next/server";
import { getBridgeToken, getWhatsAppConfig, LIMITS, verificationMode } from "@/lib/config";
import { registrationLimiter, SUCCESS_COOKIE } from "@/lib/limiter";
import { registerCustomer, startLinkRegistration, startWhatsAppRegistration } from "@/lib/register";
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

  const mode = verificationMode();
  const whatsapp = mode === "whatsapp";
  const result = validateRegistration(payload, { requirePhone: !whatsapp });
  if (!result.ok) return json({ ok: false, error: "Please check the highlighted fields.", fields: result.errors }, 400);

  const ALREADY = {
    ok: false,
    code: "already_registered",
    error: "This phone number or email address is already registered. Each person can register once.",
  };

  if (mode === "whatsapp-link") {
    if (!getBridgeToken()) return json({ ok: false, error: "Registration is not available right now. Please ask a member of staff." }, 503);
    const queued = await startLinkRegistration(result.data);
    if (queued.status === "already_registered") return json(ALREADY, 409);
    if (queued.status === "rate_limited") {
      return json({ ok: false, code: "rate_limited", error: "We've already sent several messages to that number. Please wait a while, or ask a member of staff." }, 429);
    }
    if (queued.status === "failed") {
      const notReady = queued.reason === "not_configured";
      return json(
        { ok: false, error: notReady ? "Registration is not available right now. Please ask a member of staff." : "We couldn't start your registration. Please try again in a moment." },
        notReady ? 503 : 502,
      );
    }
    // No cookie and no row yet: both come only after the customer opens the link in WhatsApp.
    return json({ ok: true, link: { queued: true } }, 200);
  }

  if (whatsapp) {
    const wa = getWhatsAppConfig();
    if (!wa) return json({ ok: false, error: "Registration is not available right now. Please ask a member of staff." }, 503);
    const started = await startWhatsAppRegistration(result.data);
    if (started.status === "already_registered") return json(ALREADY, 409);
    if (started.status === "failed") {
      const notReady = started.reason === "not_configured";
      return json(
        { ok: false, error: notReady ? "Registration is not available right now. Please ask a member of staff." : "We couldn't start your registration. Please try again in a moment." },
        notReady ? 503 : 502,
      );
    }
    // No cookie and no row yet: both come only after the WhatsApp message is verified.
    return json(
      { ok: true, verify: { code: started.code, url: `https://wa.me/${wa.number}?text=${encodeURIComponent(`VERIFY ${started.code}`)}` } },
      200,
    );
  }

  const outcome = await registerCustomer(result.data);
  if (outcome.status === "already_registered") return json(ALREADY, 409);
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

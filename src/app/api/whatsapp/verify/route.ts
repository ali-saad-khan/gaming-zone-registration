import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getWhatsAppConfig } from "@/lib/config";
import { completeVerification, SheetsError } from "@/lib/sheets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };
const reply = (body: Record<string, unknown>, status: number) => NextResponse.json(body, { status, headers: noStore });

function tokenMatches(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Called only by the WhatsApp bridge when a customer sends "VERIFY <code>".
 * The phone number is the sender's real WhatsApp number, read by the bridge from WhatsApp itself.
 */
export async function POST(req: Request) {
  const wa = getWhatsAppConfig();
  if (!wa) return reply({ ok: false, error: "not_configured" }, 503);
  if (!tokenMatches(req.headers.get("x-bridge-token") ?? "", wa.bridgeToken)) return reply({ ok: false, error: "unauthorized" }, 401);

  const text = await req.text();
  if (text.length > 1024) return reply({ ok: false, error: "too_large" }, 413);
  let body: { code?: unknown; phone?: unknown };
  try {
    body = JSON.parse(text) as typeof body;
  } catch {
    return reply({ ok: false, error: "bad_request" }, 400);
  }
  const code = typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
  const phone = typeof body.phone === "string" ? body.phone.replace(/\D/g, "") : "";
  if (!/^[A-Z0-9-]{6,16}$/.test(code) || phone.length < 7 || phone.length > 15) return reply({ ok: false, error: "bad_request" }, 400);

  try {
    await completeVerification(code, phone);
    return reply({ ok: true, status: "verified" }, 200);
  } catch (err) {
    if (err instanceof SheetsError && err.code === "already_registered") return reply({ ok: true, status: "already_registered" }, 200);
    if (err instanceof SheetsError && err.code === "invalid_code") return reply({ ok: true, status: "invalid" }, 200);
    console.error("[whatsapp/verify] failed"); // never log the code or the number
    return reply({ ok: false, error: "unavailable" }, 502);
  }
}

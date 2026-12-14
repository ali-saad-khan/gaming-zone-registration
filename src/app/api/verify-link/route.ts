import { NextResponse } from "next/server";
import { confirmLimiter } from "@/lib/limiter";
import { confirmLink, SheetsError } from "@/lib/sheets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };
const reply = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: noStore });

/**
 * Called by the page that the WhatsApp link opens. It is a POST made by the page's own script, so a link
 * preview or scanner that merely fetches the URL cannot confirm a registration by accident.
 */
export async function POST(req: Request) {
  const origin = req.headers.get("origin");
  if (origin) {
    let originHost = "";
    try {
      originHost = new URL(origin).host;
    } catch {
      /* rejected below */
    }
    if (originHost !== req.headers.get("host")) return reply({ ok: false, error: "Request not allowed." }, 403);
  }
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "unknown";
  if (!confirmLimiter.allow(forwarded)) return reply({ ok: false, error: "Too many attempts." }, 429);

  const text = await req.text();
  let link = "";
  try {
    const body = (text.length <= 512 ? JSON.parse(text) : {}) as { token?: unknown };
    link = typeof body.token === "string" ? body.token : "";
  } catch {
    /* stays empty */
  }
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(link)) return reply({ ok: true, status: "invalid" });

  try {
    await confirmLink(link);
    return reply({ ok: true, status: "verified" });
  } catch (err) {
    if (err instanceof SheetsError && err.code === "already_registered") return reply({ ok: true, status: "already_registered" });
    if (err instanceof SheetsError && err.code === "invalid_code") return reply({ ok: true, status: "invalid" });
    console.error("[verify-link] failed");
    return reply({ ok: false, error: "We couldn't confirm right now. Please try the link again in a moment." }, 502);
  }
}

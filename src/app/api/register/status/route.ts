import { NextResponse } from "next/server";
import { statusLimiter, SUCCESS_COOKIE } from "@/lib/limiter";
import { verificationStatus } from "@/lib/sheets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const noStore = { "Cache-Control": "no-store" };

/** The registration page polls this until the customer's WhatsApp message has been verified. */
export async function GET(req: Request) {
  const token = new URL(req.url).searchParams.get("token") ?? "";
  if (!UUID.test(token)) return NextResponse.json({ ok: false, error: "Invalid request." }, { status: 400, headers: noStore });
  if (!statusLimiter.allow(token)) return NextResponse.json({ ok: false, error: "Too many checks." }, { status: 429, headers: noStore });

  try {
    const state = await verificationStatus(token);
    const res = NextResponse.json({ ok: true, state }, { headers: noStore });
    if (state === "verified") {
      res.cookies.set(SUCCESS_COOKIE, "1", {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: 300,
      });
    }
    return res;
  } catch {
    // Treat a temporary Google problem as "still waiting": the page simply asks again.
    return NextResponse.json({ ok: true, state: "pending" }, { headers: noStore });
  }
}

import { NextResponse } from "next/server";
import { checkBridge } from "@/lib/bridgeAuth";
import { popOutbox } from "@/lib/sheets";
import { otpText } from "@/lib/whatsappText";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

/** The WhatsApp bridge asks for queued code messages (it cannot be reached from here, so it pulls). */
export async function GET(req: Request) {
  const auth = checkBridge(req);
  if (auth !== "ok") return NextResponse.json({ ok: false, error: auth }, { status: auth === "unauthorized" ? 401 : 503, headers: noStore });
  try {
    const items = (await popOutbox())
      .filter((it) => /^\d{6}$/.test(String(it.code)))
      .map((it) => ({ id: it.id, phone: it.phone, text: otpText(it.code) }));
    return NextResponse.json({ ok: true, items }, { headers: noStore });
  } catch {
    console.error("[whatsapp/outbox] failed"); // never log numbers or links
    return NextResponse.json({ ok: false, error: "unavailable" }, { status: 502, headers: noStore });
  }
}

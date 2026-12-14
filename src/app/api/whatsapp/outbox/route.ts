import { NextResponse } from "next/server";
import { checkBridge } from "@/lib/bridgeAuth";
import { getSiteUrl } from "@/lib/config";
import { popOutbox } from "@/lib/sheets";
import { confirmationText } from "@/lib/whatsappText";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

/** The WhatsApp bridge asks for queued confirmation messages (it cannot be reached from here, so it pulls). */
export async function GET(req: Request) {
  const auth = checkBridge(req);
  if (auth !== "ok") return NextResponse.json({ ok: false, error: auth }, { status: auth === "unauthorized" ? 401 : 503, headers: noStore });
  try {
    const site = getSiteUrl(req);
    const items = (await popOutbox()).map((it) => ({ id: it.id, phone: it.phone, text: confirmationText(it.name, `${site}/v/${it.id}`) }));
    return NextResponse.json({ ok: true, items }, { headers: noStore });
  } catch {
    console.error("[whatsapp/outbox] failed"); // never log numbers or links
    return NextResponse.json({ ok: false, error: "unavailable" }, { status: 502, headers: noStore });
  }
}

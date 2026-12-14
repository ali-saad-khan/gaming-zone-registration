import { NextResponse } from "next/server";
import { checkBridge } from "@/lib/bridgeAuth";
import { ackOutbox } from "@/lib/sheets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

/** The bridge reports whether it managed to send a queued message, so the page can tell the customer. */
export async function POST(req: Request) {
  const auth = checkBridge(req);
  if (auth !== "ok") return NextResponse.json({ ok: false, error: auth }, { status: auth === "unauthorized" ? 401 : 503, headers: noStore });
  const text = await req.text();
  let body: { id?: unknown; status?: unknown };
  try {
    body = text.length <= 512 ? (JSON.parse(text) as typeof body) : {};
  } catch {
    body = {};
  }
  const id = typeof body.id === "string" ? body.id : "";
  const status = body.status === "sent" || body.status === "failed" ? body.status : null;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) || !status) return NextResponse.json({ ok: false, error: "bad_request" }, { status: 400, headers: noStore });
  try {
    await ackOutbox(id, status);
    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch {
    console.error("[whatsapp/ack] failed");
    return NextResponse.json({ ok: false, error: "unavailable" }, { status: 502, headers: noStore });
  }
}

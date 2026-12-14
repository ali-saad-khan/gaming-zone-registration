import { timingSafeEqual } from "node:crypto";
import { getBridgeToken } from "./config";

/** "ok", or why the bridge call must be refused. Constant-time comparison of the shared token. */
export function checkBridge(req: Request): "ok" | "not_configured" | "unauthorized" {
  const expected = getBridgeToken();
  if (!expected) return "not_configured";
  const a = Buffer.from(req.headers.get("x-bridge-token") ?? "");
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b) ? "ok" : "unauthorized";
}

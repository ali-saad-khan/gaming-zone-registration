export const ZONE_NAME = process.env.NEXT_PUBLIC_ZONE_NAME?.trim() || "Your Gaming Zone";

export const LIMITS = {
  nameMin: 2,
  nameMax: 80,
  emailMax: 254,
  phoneDigitsMin: 7,
  phoneDigitsMax: 15,
  phoneRawMax: 25,
  bodyMaxBytes: 4096,
} as const;

/** Server-only. Returns null when the Google integration is not configured. */
export function getSheetsConfig(): { url: string; secret: string } | null {
  const url = process.env.APPS_SCRIPT_URL?.trim();
  const secret = process.env.APPS_SCRIPT_SECRET?.trim();
  if (!url || !secret) return null;
  return { url, secret };
}

export type VerificationMode = "whatsapp" | "none";

/** "whatsapp": the customer proves their number by sending a code to the zone's WhatsApp. "none": a typed phone number is stored as is. */
export function verificationMode(): VerificationMode {
  return process.env.VERIFICATION_MODE?.trim().toLowerCase() === "whatsapp" ? "whatsapp" : "none";
}

/** Server-only. The zone's WhatsApp number (digits, with country code) and the token the bridge must send. */
export function getWhatsAppConfig(): { number: string; bridgeToken: string } | null {
  const number = (process.env.WHATSAPP_NUMBER ?? "").replace(/\D/g, "");
  const bridgeToken = process.env.WHATSAPP_BRIDGE_TOKEN?.trim() ?? "";
  if (number.length < 7 || number.length > 15 || bridgeToken.length < 32) return null;
  return { number, bridgeToken };
}

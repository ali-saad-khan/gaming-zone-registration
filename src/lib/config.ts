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

export type VerificationMode = "whatsapp-link" | "whatsapp" | "none";

/**
 * "whatsapp-link": we send a WhatsApp message with a one-time link to the number typed in the form; opening it confirms.
 * "whatsapp": the customer proves their number by sending a code to the zone's WhatsApp. "none": a typed phone number is stored as is. */
export function verificationMode(): VerificationMode {
  const mode = process.env.VERIFICATION_MODE?.trim().toLowerCase();
  return mode === "whatsapp-link" || mode === "whatsapp" ? mode : "none";
}

/** Server-only. The zone's WhatsApp number (digits, with country code) and the token the bridge must send. */
export function getWhatsAppConfig(): { number: string; bridgeToken: string } | null {
  const number = (process.env.WHATSAPP_NUMBER ?? "").replace(/\D/g, "");
  const bridgeToken = process.env.WHATSAPP_BRIDGE_TOKEN?.trim() ?? "";
  if (number.length < 7 || number.length > 15 || bridgeToken.length < 32) return null;
  return { number, bridgeToken };
}

/** Server-only. The token the WhatsApp bridge must send (at least 32 characters). */
export function getBridgeToken(): string | null {
  const token = process.env.WHATSAPP_BRIDGE_TOKEN?.trim() ?? "";
  return token.length >= 32 ? token : null;
}

/** The public address the confirmation links point at. */
export function getSiteUrl(req: Request): string {
  const fixed = process.env.SITE_URL?.trim().replace(/\/+$/, "");
  if (fixed) return fixed;
  return `https://${req.headers.get("host") ?? "localhost"}`;
}

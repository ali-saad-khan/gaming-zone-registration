export const ZONE_NAME = process.env.NEXT_PUBLIC_ZONE_NAME?.trim() || "Your Gaming Zone";

export const LIMITS = {
  nameMin: 2,
  nameMax: 80,
  emailMax: 254,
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

export type VerificationMode = "whatsapp-otp" | "none";

/**
 * "whatsapp-otp": a 6-digit code is sent to the typed number on WhatsApp and must be entered before anything is saved.
 * "none" (default): the typed phone number is stored as is (after format checking).
 */
export function verificationMode(): VerificationMode {
  return process.env.VERIFICATION_MODE?.trim().toLowerCase() === "whatsapp-otp" ? "whatsapp-otp" : "none";
}

/** Server-only. The token the WhatsApp bridge must send (at least 32 characters). */
export function getBridgeToken(): string | null {
  const token = process.env.WHATSAPP_BRIDGE_TOKEN?.trim() ?? "";
  return token.length >= 32 ? token : null;
}

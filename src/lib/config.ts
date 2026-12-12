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

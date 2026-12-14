import { ZONE_NAME } from "./config";

/** The first word of the name, with anything odd removed, so a hostile name cannot shape the message. */
export function firstName(fullName: string): string {
  const word = fullName.trim().split(/\s+/)[0] ?? "";
  return word.replace(/[^\p{L}\p{N}'’-]/gu, "").slice(0, 30);
}

export function confirmationText(name: string, url: string): string {
  const hello = firstName(name) ? `Hi ${firstName(name)}, welcome` : "Welcome";
  return `${hello} to ${ZONE_NAME}! Tap this link to confirm your registration:\n${url}\n\nIf you didn't ask for this, just ignore this message.`;
}

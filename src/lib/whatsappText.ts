import { ZONE_NAME } from "./config";

export const OTP_MINUTES = 10;

/** The code sits on its own line so it is easy to select and copy in WhatsApp. */
export function otpText(code: string): string {
  return `Your ${ZONE_NAME} verification code:\n\n${code}\n\nIt expires in ${OTP_MINUTES} minutes. If you didn't request it, just ignore this message.`;
}

import { createRateLimiter } from "./rateLimit";

/**
 * 30 requests per 10 minutes per IP, per server instance (see the limitation note in rateLimit.ts).
 * Deliberately generous: customers on the venue's own Wi-Fi share one public IP.
 */
export const REGISTRATION_LIMIT = 30;
export const registrationLimiter = createRateLimiter(REGISTRATION_LIMIT, 10 * 60 * 1000);

/** Cookie set by /api/register only after the row is saved. Holds no personal data. */
export const SUCCESS_COOKIE = "reg_ok";

/**
 * The registration page checks its status every few seconds, so it is limited per form token
 * (not per IP: many customers share the venue's Wi-Fi address).
 */
export const statusLimiter = createRateLimiter(400, 10 * 60 * 1000);

/** Code entry and resend are limited per form token (the code itself is also limited to 5 tries in the script). */
export const otpLimiter = createRateLimiter(30, 10 * 60 * 1000);

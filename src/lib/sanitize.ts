/**
 * Spreadsheet formula-injection guard.
 * A cell that starts with = + - @ (or a tab / carriage return) can be executed as a
 * formula when the sheet is opened or exported. Prefixing a single quote makes the
 * spreadsheet treat the value as plain text. The Apps Script also writes these
 * columns as plain text, so this is defence in depth.
 */
export function neutralizeFormula(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

/** A phone number may legitimately start with "+", and validation has already
 * limited it to digits, so the leading "+" is kept as is. */
export function sanitizePhone(phone: string): string {
  return /^\+\d+$/.test(phone) ? phone : neutralizeFormula(phone);
}

/**
 * Money is held as a whole number of minor units (pence, cents), never as a
 * float, so that 500.00 + 480.50 equals 980.50 exactly.
 */

// Commas are accepted only as well-formed thousands separators. "3.400,00" and
// "12,50" are rejected rather than guessed at.
const AMOUNT = /^(-?)(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d{1,2}))?$/;

export function parseMoney(text: string): number {
  const match = AMOUNT.exec(text.trim());
  if (!match) throw new Error(`"${text}" is not a valid amount`);

  const [, sign, whole = "", fraction = ""] = match;
  const minor = Number(whole.replaceAll(",", "") + fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(minor)) throw new Error(`"${text}" is too large`);

  return sign && minor !== 0 ? -minor : minor;
}

export function formatMoney(minor: number): string {
  const digits = String(Math.abs(minor)).padStart(3, "0");
  return `${minor < 0 ? "-" : ""}${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

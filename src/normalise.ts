/** Characters people put between "INV" and the number, including long dashes. */
const SEPARATOR = String.raw`[\s\-\u2010-\u2015_#:./]*`;

/**
 * The digits must stand alone: "INV-1001A" and "INV-1001.5" are not INV-1001.
 * Nothing shorter is matched either, because the digit run cannot be cut short.
 */
const WHOLE_NUMBER = String.raw`(\d+)(?![\p{L}\p{N}]|\.\d)`;

const INVOICE_REFERENCE = new RegExp(
  String.raw`(?<![\p{L}\p{N}])inv(?:oices?)?${SEPARATOR}(?:(?:no|number)${SEPARATOR})?${WHOLE_NUMBER}`,
  "giu",
);

const STANDALONE_NUMBER = new RegExp(String.raw`(?<![\p{L}\p{N}])${WHOLE_NUMBER}`, "gu");

/** "INV-1002", "inv 1002" and "inv1002" all become "INV1002". */
export function normaliseInvoiceId(id: string): string {
  return id.normalize("NFKC").toUpperCase().replace(/[^\p{L}\p{N}]/gu, "");
}

/**
 * Every distinct invoice a payment reference names, in normalised form.
 *
 * Once one invoice is named, any other number with the same digit count is
 * treated as an invoice too, so "INV-1001/1002" yields both. This can over-report
 * (a year, for example), which only costs a manual check. Under-reporting would
 * apply a combined payment to the wrong invoice.
 */
export function extractInvoiceIds(reference: string): string[] {
  const text = reference.normalize("NFKC");
  const named = numbersIn(text, INVOICE_REFERENCE);
  const lengths = new Set(named.map((number) => number.length));
  const others = numbersIn(text, STANDALONE_NUMBER).filter((number) => lengths.has(number.length));
  return [...new Set([...named, ...others])].map((number) => `INV${number}`);
}

/**
 * True when the whole reference is the customer's name, ignoring case, accents,
 * spacing and punctuation, and treating "&" as "and". Partial names never match.
 */
export function isCustomerName(reference: string, customer: string): boolean {
  const name = normaliseName(customer);
  return name !== "" && normaliseName(reference) === name;
}

function normaliseName(name: string): string {
  return name
    .normalize("NFKD")
    .toLowerCase()
    .replaceAll("&", "and")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

function numbersIn(text: string, pattern: RegExp): string[] {
  return [...text.matchAll(pattern)].map((match) => match[1] ?? "");
}

import type { Invoice, Payment } from "./csv.ts";
import { formatMoney } from "./money.ts";
import { extractInvoiceIds, normaliseInvoiceId } from "./normalise.ts";

export type Status = "PAID" | "PARTIALLY_PAID" | "OVERPAID" | "UNPAID";

export type UnmatchedReason =
  | "NO_USABLE_REFERENCE"
  | "UNKNOWN_INVOICE"
  | "MULTIPLE_INVOICES"
  | "CURRENCY_MISMATCH"
  | "REFUND";

export interface Match {
  payment: Payment;
  method: "INVOICE_NUMBER";
  explanation: string;
}

export interface InvoiceResult {
  invoice: Invoice;
  status: Status;
  /** Total applied, in minor units. */
  paid: number;
  /** Amount less paid, in minor units. Negative when overpaid. */
  balance: number;
  matches: Match[];
}

export interface UnmatchedPayment {
  payment: Payment;
  reason: UnmatchedReason;
  explanation: string;
  /** Known invoices the payment points to, for whoever checks it. */
  relatedInvoiceIds: string[];
}

export interface Reconciliation {
  invoices: InvoiceResult[];
  unmatched: UnmatchedPayment[];
}

type Outcome =
  | { invoice: Invoice; match: Match }
  | { unmatched: UnmatchedPayment };

export function reconcile(invoices: Invoice[], payments: Payment[]): Reconciliation {
  const invoicesById = indexInvoices(invoices);
  const matchesByInvoice = new Map<Invoice, Match[]>(invoices.map((invoice) => [invoice, []]));
  const unmatched: UnmatchedPayment[] = [];

  for (const payment of payments) {
    const outcome = matchByInvoiceNumber(payment, invoicesById);
    if ("unmatched" in outcome) unmatched.push(outcome.unmatched);
    else matchesByInvoice.get(outcome.invoice)?.push(outcome.match);
  }

  const results = invoices.map((invoice) => summarise(invoice, matchesByInvoice.get(invoice) ?? []));
  assertEveryPaymentAppearsOnce(payments, results, unmatched);
  return { invoices: results, unmatched };
}

/** Applies a payment only if it names exactly one known invoice in the same currency. */
function matchByInvoiceNumber(payment: Payment, invoicesById: Map<string, Invoice>): Outcome {
  const named = extractInvoiceIds(payment.reference);
  const known = named.flatMap((id) => invoicesById.get(id) ?? []);
  const hold = (reason: UnmatchedReason, explanation: string): Outcome => ({
    unmatched: { payment, reason, explanation, relatedInvoiceIds: known.map((invoice) => invoice.id) },
  });

  // Checked first: a refund must never be netted off automatically.
  if (payment.amount < 0) {
    return hold("REFUND", "Money going out, not a payment towards an invoice");
  }
  if (named.length === 0) {
    return hold("NO_USABLE_REFERENCE", `No invoice number found in "${payment.reference}"`);
  }
  if (named.length > 1) {
    return hold("MULTIPLE_INVOICES", `The reference may name several invoices: ${named.join(", ")}`);
  }
  const [invoice] = known;
  if (!invoice) {
    return hold("UNKNOWN_INVOICE", `${named[0]} is not in the invoice list`);
  }
  if (payment.currency !== invoice.currency) {
    return hold(
      "CURRENCY_MISMATCH",
      `Paid ${payment.currency} ${formatMoney(payment.amount)}, but ${invoice.id} is in ${invoice.currency}`,
    );
  }
  return {
    invoice,
    match: { payment, method: "INVOICE_NUMBER", explanation: `The reference names ${invoice.id}` },
  };
}

function summarise(invoice: Invoice, matches: Match[]): InvoiceResult {
  const paid = matches.reduce((total, match) => total + match.payment.amount, 0);
  return { invoice, status: statusOf(invoice.amount, paid), paid, balance: invoice.amount - paid, matches };
}

function statusOf(amount: number, paid: number): Status {
  if (paid === 0) return "UNPAID";
  if (paid < amount) return "PARTIALLY_PAID";
  return paid === amount ? "PAID" : "OVERPAID";
}

function indexInvoices(invoices: Invoice[]): Map<string, Invoice> {
  const byId = new Map<string, Invoice>();
  for (const invoice of invoices) {
    const id = normaliseInvoiceId(invoice.id);
    const clash = byId.get(id);
    if (clash) {
      throw new Error(`Invoice ids ${clash.id} and ${invoice.id} cannot be told apart in a payment reference`);
    }
    byId.set(id, invoice);
  }
  return byId;
}

/** Guards against a future change silently dropping a payment or counting it twice. */
function assertEveryPaymentAppearsOnce(
  payments: Payment[],
  results: InvoiceResult[],
  unmatched: UnmatchedPayment[],
): void {
  const reported = [...results.flatMap((result) => result.matches), ...unmatched].map((item) => item.payment);
  if (reported.length !== payments.length || new Set(reported).size !== payments.length) {
    throw new Error(`Internal error: ${payments.length} payments read but ${reported.length} reported`);
  }
}

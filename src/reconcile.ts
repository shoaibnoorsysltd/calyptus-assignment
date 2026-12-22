import type { Invoice, Payment } from "./csv.ts";
import { formatMoney } from "./money.ts";
import { extractInvoiceIds, isCustomerName, normaliseInvoiceId } from "./normalise.ts";

export type Status = "PAID" | "PARTIALLY_PAID" | "OVERPAID" | "UNPAID" | "NEEDS_REVIEW";

export type UnmatchedReason =
  | "NO_USABLE_REFERENCE"
  | "UNKNOWN_INVOICE"
  | "MULTIPLE_INVOICES"
  | "CURRENCY_MISMATCH"
  | "REFUND"
  | "NO_MATCHING_BALANCE"
  | "AMBIGUOUS_CUSTOMER_PAYMENT";

export interface Match {
  payment: Payment;
  /** CUSTOMER_NAME matches are inferred, so they are worth a quick look. */
  method: "INVOICE_NUMBER" | "CUSTOMER_NAME";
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
  /** Payments that point here but were not applied. Any of these means NEEDS_REVIEW. */
  held: UnmatchedPayment[];
  warnings: string[];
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

/**
 * Invoice numbers are matched across all payments before any customer name is
 * considered. A name is weaker evidence, and it can only be judged once we know
 * which invoices are still open. It also makes the result independent of row order.
 */
export function reconcile(invoices: Invoice[], payments: Payment[]): Reconciliation {
  const invoicesById = indexInvoices(invoices);
  const matchesByInvoice = new Map<Invoice, Match[]>(invoices.map((invoice) => [invoice, []]));
  const unmatched: UnmatchedPayment[] = [];
  const withoutNumber: Payment[] = [];

  const record = (outcome: Outcome) => {
    if ("unmatched" in outcome) unmatched.push(outcome.unmatched);
    else matchesByInvoice.get(outcome.invoice)?.push(outcome.match);
  };

  for (const payment of payments) {
    const outcome = matchByInvoiceNumber(payment, invoicesById);
    if ("unmatched" in outcome && outcome.unmatched.reason === "NO_USABLE_REFERENCE") withoutNumber.push(payment);
    else record(outcome);
  }

  const balances = invoices.map((invoice) => ({
    invoice,
    balance: invoice.amount - totalOf(matchesByInvoice.get(invoice) ?? []),
  }));
  const byName = withoutNumber.map((payment) => matchByCustomerName(payment, balances));
  holdCompetingClaims(byName).forEach(record);

  unmatched.sort((a, b) => payments.indexOf(a.payment) - payments.indexOf(b.payment));
  const results = invoices.map((invoice) => summarise(invoice, matchesByInvoice.get(invoice) ?? [], unmatched));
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

/**
 * Applies a payment whose reference is just a customer name, but only if exactly
 * one of that customer's open invoices fits its currency, balance and issue date.
 */
function matchByCustomerName(payment: Payment, balances: { invoice: Invoice; balance: number }[]): Outcome {
  const customers = balances.filter(({ invoice }) => isCustomerName(payment.reference, invoice.customer));
  const open = customers.filter(({ balance }) => balance > 0);
  const candidates = open.filter(
    ({ invoice, balance }) =>
      balance === payment.amount && invoice.currency === payment.currency && invoice.issued <= payment.date,
  );
  const hold = (reason: UnmatchedReason, explanation: string, related: { invoice: Invoice }[]): Outcome => ({
    unmatched: { payment, reason, explanation, relatedInvoiceIds: related.map(({ invoice }) => invoice.id) },
  });

  if (customers.length === 0) {
    return hold("NO_USABLE_REFERENCE", `No invoice number or known customer in "${payment.reference}"`, []);
  }
  if (candidates.length > 1) {
    const ids = candidates.map(({ invoice }) => invoice.id).join(", ");
    return hold("AMBIGUOUS_CUSTOMER_PAYMENT", `Fits more than one open invoice: ${ids}`, candidates);
  }
  const [candidate] = candidates;
  if (!candidate) {
    const paid = `${payment.currency} ${formatMoney(payment.amount)}`;
    return hold(
      "NO_MATCHING_BALANCE",
      `The customer is known, but none of their open invoices had exactly ${paid} due on ${payment.date}`,
      open,
    );
  }

  const { invoice } = candidate;
  const settledTwins = customers.filter(
    (other) => other.balance <= 0 && other.invoice.amount === invoice.amount && other.invoice.currency === invoice.currency,
  );
  const note = settledTwins.length > 0
    ? ` (${settledTwins.map((twin) => twin.invoice.id).join(", ")} is for the same amount but already settled)`
    : "";
  return {
    invoice,
    match: {
      payment,
      method: "CUSTOMER_NAME",
      explanation: `Inferred: the reference is the customer's name and ${invoice.id} is their only open invoice that fits${note}`,
    },
  };
}

/** If several name-only payments fit the same invoice, we cannot tell which one paid it. */
function holdCompetingClaims(outcomes: Outcome[]): Outcome[] {
  const claims = new Map<Invoice, number>();
  for (const outcome of outcomes) {
    if ("invoice" in outcome) claims.set(outcome.invoice, (claims.get(outcome.invoice) ?? 0) + 1);
  }
  return outcomes.map((outcome) => {
    if (!("invoice" in outcome) || claims.get(outcome.invoice) === 1) return outcome;
    const { invoice, match } = outcome;
    return {
      unmatched: {
        payment: match.payment,
        reason: "AMBIGUOUS_CUSTOMER_PAYMENT",
        explanation: `${claims.get(invoice)} payments without an invoice number all fit ${invoice.id}`,
        relatedInvoiceIds: [invoice.id],
      },
    };
  });
}

function summarise(invoice: Invoice, matches: Match[], unmatched: UnmatchedPayment[]): InvoiceResult {
  const paid = totalOf(matches);
  const balance = invoice.amount - paid;
  const held = unmatched.filter((item) => item.relatedInvoiceIds.includes(invoice.id));
  return {
    invoice,
    status: held.length > 0 ? "NEEDS_REVIEW" : statusOf(invoice.amount, paid),
    paid,
    balance,
    matches,
    held,
    // Equal instalments that settle an invoice exactly are not suspicious.
    warnings: balance === 0 ? [] : duplicateWarnings(matches),
  };
}

function duplicateWarnings(matches: Match[]): string[] {
  const groups = Map.groupBy(matches, ({ payment }) => `${payment.date} ${payment.amount}`);
  return [...groups.values()]
    .filter((group) => group.length > 1)
    .map((group) => {
      const ids = group.map(({ payment }) => payment.id).join(", ");
      return `Possible duplicate payment: ${ids} have the same date and amount`;
    });
}

function totalOf(matches: Match[]): number {
  return matches.reduce((total, match) => total + match.payment.amount, 0);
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

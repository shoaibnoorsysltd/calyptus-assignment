import type { Payment } from "./csv.ts";
import { formatMoney } from "./money.ts";
import type { InvoiceResult, Reconciliation, Status } from "./reconcile.ts";

const STATUSES: Status[] = ["PAID", "PARTIALLY_PAID", "OVERPAID", "UNPAID", "NEEDS_REVIEW"];

export type Report = ReturnType<typeof buildReport>;

/** Amounts are decimal strings, so that no JSON reader turns them into floats. */
export function buildReport({ invoices, unmatched }: Reconciliation) {
  const matchedCount = invoices.reduce((total, result) => total + result.matches.length, 0);
  return {
    summary: {
      invoices: invoices.length,
      payments: { total: matchedCount + unmatched.length, matched: matchedCount, unmatched: unmatched.length },
      byStatus: STATUSES.map((status) => {
        const group = invoices.filter((result) => result.status === status);
        return { status, count: group.length, invoiced: sumByCurrency(group, (result) => result.invoice.amount) };
      }),
      totals: {
        invoiced: sumByCurrency(invoices, (result) => result.invoice.amount),
        matched: sumByCurrency(invoices, (result) => result.paid),
        outstanding: sumByCurrency(invoices, outstandingOf),
        overpaid: sumByCurrency(invoices, overpaidOf),
      },
    },
    invoices: invoices.map((result) => ({
      invoiceId: result.invoice.id,
      customer: result.invoice.customer,
      currency: result.invoice.currency,
      due: result.invoice.due,
      status: result.status,
      amount: formatMoney(result.invoice.amount),
      paid: formatMoney(result.paid),
      outstanding: formatMoney(outstandingOf(result)),
      overpaid: formatMoney(overpaidOf(result)),
      matchedPayments: result.matches.map(({ payment, method, explanation }) => ({
        ...describePayment(payment),
        method,
        explanation,
      })),
      heldPayments: result.held.map(({ payment, reason }) => ({ paymentId: payment.id, reason })),
      warnings: result.warnings,
    })),
    unmatchedPayments: unmatched.map(({ payment, reason, explanation, relatedInvoiceIds }) => ({
      ...describePayment(payment),
      reason,
      explanation,
      relatedInvoiceIds,
    })),
  };
}

export function formatSummary(report: Report): string {
  const { summary, invoices, unmatchedPayments } = report;
  const lines = [
    "RECONCILIATION SUMMARY",
    `${summary.invoices} invoices, ${summary.payments.total} payments ` +
      `(${summary.payments.matched} matched, ${summary.payments.unmatched} unmatched)`,
    "",
    "Invoices by status (count, total invoiced)",
    ...summary.byStatus.map(
      ({ status, count, invoiced }) => `  ${status.padEnd(15)}${String(count).padStart(3)}   ${listAmounts(invoiced)}`,
    ),
    "",
    "Totals",
    ...Object.entries(summary.totals).map(([label, amounts]) => `  ${label.padEnd(15)}      ${listAmounts(amounts)}`),
  ];

  const section = (title: string, items: string[]) => {
    if (items.length > 0) lines.push("", title, ...items.map((item) => `  ${item}`));
  };

  section(
    "Invoices not settled",
    invoices
      .filter((invoice) => invoice.status !== "PAID")
      .map((invoice) => {
        const balance =
          invoice.overpaid !== "0.00"
            ? `${invoice.currency} ${invoice.overpaid} overpaid`
            : `${invoice.currency} ${invoice.outstanding} outstanding`;
        return [`${invoice.invoiceId}  ${invoice.status.padEnd(15)}${balance}`, ...invoice.warnings].join(". ");
      }),
  );
  section(
    "Unmatched payments",
    unmatchedPayments.map(
      (payment) =>
        `${payment.paymentId}  ${payment.currency} ${payment.amount}  ${payment.reason}: ${payment.explanation}`,
    ),
  );
  section(
    "Matched by customer name only (worth a quick look)",
    invoices.flatMap((invoice) =>
      invoice.matchedPayments
        .filter((payment) => payment.method === "CUSTOMER_NAME")
        .map((payment) => `${payment.paymentId} -> ${invoice.invoiceId}  "${payment.reference}"`),
    ),
  );
  return lines.join("\n");
}

function describePayment(payment: Payment) {
  return {
    paymentId: payment.id,
    date: payment.date,
    amount: formatMoney(payment.amount),
    currency: payment.currency,
    reference: payment.reference,
  };
}

const outstandingOf = (result: InvoiceResult) => Math.max(result.balance, 0);
const overpaidOf = (result: InvoiceResult) => Math.max(-result.balance, 0);

/** Currencies are never added together. Zero totals are left out. */
function sumByCurrency(results: InvoiceResult[], amountOf: (result: InvoiceResult) => number): Record<string, string> {
  const sums = new Map<string, number>();
  for (const result of results) {
    const { currency } = result.invoice;
    sums.set(currency, (sums.get(currency) ?? 0) + amountOf(result));
  }
  return Object.fromEntries(
    [...sums].filter(([, sum]) => sum !== 0).map(([currency, sum]) => [currency, formatMoney(sum)]),
  );
}

function listAmounts(amounts: Record<string, string>): string {
  const parts = Object.entries(amounts).map(([currency, amount]) => `${currency} ${amount}`);
  return parts.length > 0 ? parts.join(", ") : "-";
}

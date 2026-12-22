import type { Invoice, Payment } from "../src/csv.ts";
import { parseMoney } from "../src/money.ts";
import type { InvoiceResult, Reconciliation } from "../src/reconcile.ts";

type Overrides<T> = Partial<Omit<T, "amount">> & { amount?: string };

export function invoice({ amount = "100.00", ...rest }: Overrides<Invoice> = {}): Invoice {
  return {
    id: "INV-1001",
    customer: "Acme Ltd",
    currency: "GBP",
    issued: "2026-08-01",
    due: "2026-08-31",
    ...rest,
    amount: parseMoney(amount),
  };
}

export function payment({ amount = "100.00", ...rest }: Overrides<Payment> = {}): Payment {
  return {
    id: "P-1",
    date: "2026-08-20",
    currency: "GBP",
    reference: "INV-1001",
    ...rest,
    amount: parseMoney(amount),
  };
}

export function resultFor(report: Reconciliation, id: string): InvoiceResult {
  const result = report.invoices.find((item) => item.invoice.id === id);
  if (!result) throw new Error(`${id} is missing from the report`);
  return result;
}

export const paymentIds = (items: { payment: Payment }[]) => items.map((item) => item.payment.id);

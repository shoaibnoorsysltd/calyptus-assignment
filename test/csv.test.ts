import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseInvoices, parsePayments } from "../src/csv.ts";

const INVOICE_HEADER = "invoice_id,customer,amount,currency,issued,due\n";
const PAYMENT_HEADER = "payment_id,date,amount,currency,reference\n";
const read = (name: string) =>
  readFileSync(new URL(`../csv-data/${name}`, import.meta.url), "utf8");

test("reads every row of the supplied files", () => {
  const invoices = parseInvoices(read("invoices.csv"));
  const payments = parsePayments(read("payments.csv"));
  assert.equal(invoices.length, 10);
  assert.equal(payments.length, 12);
  assert.deepEqual(payments.find((p) => p.id === "P-10"), {
    id: "P-10",
    date: "2026-09-30",
    amount: 340000,
    currency: "GBP",
    reference: "INV-1008",
  });
});

test("accepts a BOM, Windows line endings, padding and a blank reference", () => {
  const text = "\uFEFF" + PAYMENT_HEADER + "P-1, 2026-09-01 ,10.00,gbp,\n\n";
  assert.deepEqual(parsePayments(text.replaceAll("\n", "\r\n")), [
    { id: "P-1", date: "2026-09-01", amount: 1000, currency: "GBP", reference: "" },
  ]);
});

test("reports the file and line of a bad value", () => {
  const good = "P-1,2026-09-01,10.00,GBP,INV-1\n";
  const cases: [string, RegExp][] = [
    ["P-2,2026-09-01,ten,GBP,x", /payments\.csv line 3: "ten" is not a valid amount/],
    ["P-2,2026-02-30,10.00,GBP,x", /line 3: "2026-02-30" is not a valid/],
    ["P-2,01/09/2026,10.00,GBP,x", /line 3: .* is not a valid YYYY-MM-DD date/],
    ["P-2,2026-09-01,10.00,JPY,x", /line 3: JPY does not use two decimal places/],
    ["P-2,2026-09-01,0.00,GBP,x", /line 3: payment amount must not be zero/],
    [",2026-09-01,10.00,GBP,x", /line 3: payment_id is empty/],
    ["P-1,2026-09-01,10.00,GBP,x", /line 3: duplicate id P-1 \(first seen on line 2\)/],
  ];
  for (const [row, expected] of cases) {
    assert.throws(() => parsePayments(PAYMENT_HEADER + good + row), expected);
  }
});

test("rejects an unquoted thousands comma instead of shifting columns", () => {
  assert.throws(() => parsePayments(PAYMENT_HEADER + "P-1,2026-09-30,3,400.00,GBP,INV-1"), /payments\.csv: /);
});

test("rejects missing columns, empty files and non-positive invoices", () => {
  assert.throws(() => parseInvoices("invoice_id,customer\nINV-1,Acme"), /missing column\(s\): amount, currency, issued, due/);
  assert.throws(() => parseInvoices(INVOICE_HEADER), /no data rows/);
  assert.throws(() => parseInvoices(""), /no data rows/);
  assert.throws(
    () => parseInvoices(INVOICE_HEADER + "INV-1,Acme,-5.00,GBP,2026-08-01,2026-08-31"),
    /line 2: invoice amount must be greater than zero/,
  );
});

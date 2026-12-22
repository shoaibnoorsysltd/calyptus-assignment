import assert from "node:assert/strict";
import { test } from "node:test";
import { reconcile } from "../src/reconcile.ts";
import { invoice, payment, paymentIds, resultFor } from "./helpers.ts";

test("works out the status and balance from what was paid", () => {
  const cases: [string[], string, number][] = [
    [[], "UNPAID", 10000],
    [["99.99"], "PARTIALLY_PAID", 1],
    [["100.00"], "PAID", 0],
    [["100.01"], "OVERPAID", -1],
    [["60.10", "39.90"], "PAID", 0],
    [["100.00", "100.00"], "OVERPAID", -10000],
  ];
  for (const [amounts, status, balance] of cases) {
    const payments = amounts.map((amount, i) => payment({ id: `P-${i}`, amount }));
    const result = resultFor(reconcile([invoice()], payments), "INV-1001");
    assert.equal(result.status, status, amounts.join(" + "));
    assert.equal(result.balance, balance, amounts.join(" + "));
    assert.deepEqual(paymentIds(result.matches), payments.map((p) => p.id));
  }
});

test("applies each payment to the invoice it names, however it is typed", () => {
  const report = reconcile(
    [invoice(), invoice({ id: "INV-1002" })],
    [payment({ id: "P-1", reference: "inv1002" }), payment({ id: "P-2", reference: "INV-1001 Acme" })],
  );
  assert.deepEqual(paymentIds(resultFor(report, "INV-1002").matches), ["P-1"]);
  assert.deepEqual(paymentIds(resultFor(report, "INV-1001").matches), ["P-2"]);
  assert.deepEqual(report.unmatched, []);
});

test("holds unsafe payments with a reason and leaves the invoice balance alone", () => {
  const cases = [
    { held: payment({ reference: "INV-9999" }), reason: "UNKNOWN_INVOICE", related: [] },
    { held: payment({ reference: "INV-10011" }), reason: "UNKNOWN_INVOICE", related: [] },
    { held: payment({ reference: "" }), reason: "NO_USABLE_REFERENCE", related: [] },
    { held: payment({ currency: "EUR" }), reason: "CURRENCY_MISMATCH", related: ["INV-1001"] },
    { held: payment({ amount: "-100.00" }), reason: "REFUND", related: ["INV-1001"] },
    { held: payment({ reference: "INV-1001/1002" }), reason: "MULTIPLE_INVOICES", related: ["INV-1001", "INV-1002"] },
    { held: payment({ reference: "INV-1001/9999" }), reason: "MULTIPLE_INVOICES", related: ["INV-1001"] },
  ];
  for (const { held, reason, related } of cases) {
    const report = reconcile([invoice(), invoice({ id: "INV-1002" })], [held]);
    assert.equal(report.unmatched[0]?.reason, reason);
    assert.deepEqual(report.unmatched[0]?.relatedInvoiceIds, related);
    assert.ok(report.unmatched[0]?.explanation);
    assert.ok(report.invoices.every((result) => result.paid === 0), reason);
  }
});

test("refuses invoice ids that normalise to the same value", () => {
  assert.throws(() => reconcile([invoice(), invoice({ id: "inv 1001" })], []), /cannot be told apart/);
});

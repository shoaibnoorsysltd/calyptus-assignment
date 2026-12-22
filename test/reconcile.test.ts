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

const byName = (overrides = {}) => payment({ reference: "ACME LTD", ...overrides });

test("matches a customer name when exactly one open invoice fits", () => {
  const report = reconcile([invoice()], [byName()]);
  const result = resultFor(report, "INV-1001");
  assert.equal(result.status, "PAID");
  assert.equal(result.matches[0]?.method, "CUSTOMER_NAME");
});

test("matches a name to the outstanding balance of a part-paid invoice", () => {
  const report = reconcile([invoice()], [payment({ id: "P-1", amount: "60.00" }), byName({ id: "P-2", amount: "40.00" })]);
  assert.equal(resultFor(report, "INV-1001").status, "PAID");
});

test("uses invoice numbers before names, whatever the row order", () => {
  const invoices = [invoice(), invoice({ id: "INV-1007" })];
  const numbered = payment({ id: "P-1" });
  const named = byName({ id: "P-9" });
  for (const payments of [[numbered, named], [named, numbered]]) {
    const report = reconcile(invoices, payments);
    assert.deepEqual(paymentIds(resultFor(report, "INV-1001").matches), ["P-1"]);
    assert.deepEqual(paymentIds(resultFor(report, "INV-1007").matches), ["P-9"]);
    assert.match(resultFor(report, "INV-1007").matches[0]?.explanation ?? "", /INV-1001 is for the same amount/);
  }
});

test("holds a name that fits two open invoices and flags both", () => {
  const report = reconcile([invoice(), invoice({ id: "INV-1007" })], [byName()]);
  assert.equal(report.unmatched[0]?.reason, "AMBIGUOUS_CUSTOMER_PAYMENT");
  assert.deepEqual(report.invoices.map((r) => r.status), ["NEEDS_REVIEW", "NEEDS_REVIEW"]);
});

test("holds two name-only payments that compete for one invoice", () => {
  const report = reconcile([invoice()], [byName({ id: "P-1" }), byName({ id: "P-2" })]);
  assert.deepEqual(paymentIds(report.unmatched), ["P-1", "P-2"]);
  assert.equal(resultFor(report, "INV-1001").status, "NEEDS_REVIEW");
  assert.equal(resultFor(report, "INV-1001").balance, 10000);
});

test("does not match a name if the amount, currency or date does not fit", () => {
  for (const overrides of [{ amount: "99.99" }, { amount: "100.01" }, { currency: "EUR" }, { date: "2026-07-31" }]) {
    const report = reconcile([invoice()], [byName(overrides)]);
    assert.equal(report.unmatched[0]?.reason, "NO_MATCHING_BALANCE", JSON.stringify(overrides));
    assert.equal(resultFor(report, "INV-1001").status, "NEEDS_REVIEW");
  }
});

test("does not reopen a settled invoice for a later name-only payment", () => {
  const report = reconcile([invoice()], [payment({ id: "P-1" }), byName({ id: "P-2" })]);
  assert.equal(resultFor(report, "INV-1001").status, "PAID");
  assert.deepEqual(paymentIds(report.unmatched), ["P-2"]);
});

test("needs review when a held payment names the invoice, even if it looks settled", () => {
  for (const held of [payment({ id: "P-2", currency: "EUR" }), payment({ id: "P-2", amount: "-100.00" })]) {
    const unpaid = resultFor(reconcile([invoice()], [held]), "INV-1001");
    assert.equal(unpaid.status, "NEEDS_REVIEW");
    assert.equal(unpaid.balance, 10000);

    const settled = resultFor(reconcile([invoice()], [payment(), held]), "INV-1001");
    assert.equal(settled.status, "NEEDS_REVIEW");
    assert.equal(settled.balance, 0);
    assert.deepEqual(paymentIds(settled.held), ["P-2"]);
  }
});

test("warns about likely duplicates but not equal instalments that settle exactly", () => {
  const pair = (amount: string) => [payment({ id: "P-1", amount }), payment({ id: "P-2", amount })];
  const duplicate = resultFor(reconcile([invoice()], pair("100.00")), "INV-1001");
  assert.equal(duplicate.status, "OVERPAID");
  assert.match(duplicate.warnings[0] ?? "", /P-1, P-2/);
  assert.deepEqual(resultFor(reconcile([invoice()], pair("50.00")), "INV-1001").warnings, []);
});

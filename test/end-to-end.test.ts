import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseInvoices, parsePayments } from "../src/csv.ts";
import { reconcile } from "../src/reconcile.ts";
import { buildReport, type Report } from "../src/report.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "reconcile-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const run = (...args: string[]) =>
  spawnSync(process.execPath, ["src/index.ts", ...args], { cwd: root, encoding: "utf8" });

test("produces the expected report for the supplied files", () => {
  const out = join(dir, "nested", "report.json");
  const { status, stdout, stderr } = run("--out", out);
  assert.equal(status, 0, stderr);

  const report = JSON.parse(readFileSync(out, "utf8")) as Report;
  assert.deepEqual(
    report.invoices.map((i) => [
      i.invoiceId, i.status, i.outstanding, i.overpaid, i.matchedPayments.map((p) => p.paymentId).join(),
    ]),
    [
      ["INV-1001", "PAID", "0.00", "0.00", "P-01"],
      ["INV-1002", "PAID", "0.00", "0.00", "P-02"],
      ["INV-1003", "PAID", "0.00", "0.00", "P-03,P-04"],
      ["INV-1004", "NEEDS_REVIEW", "2300.00", "0.00", ""],
      ["INV-1005", "OVERPAID", "0.00", "600.00", "P-06,P-07"],
      ["INV-1006", "PAID", "0.00", "0.00", "P-08"],
      ["INV-1007", "PAID", "0.00", "0.00", "P-09"],
      ["INV-1008", "PAID", "0.00", "0.00", "P-10"],
      ["INV-1009", "NEEDS_REVIEW", "75.25", "0.00", ""],
      ["INV-1010", "UNPAID", "900.00", "0.00", ""],
    ],
  );
  assert.deepEqual(
    report.unmatchedPayments.map((p) => [p.paymentId, p.amount, p.reason]),
    [
      ["P-05", "2300.00", "CURRENCY_MISMATCH"],
      ["P-11", "-75.25", "REFUND"],
      ["P-12", "90.00", "UNKNOWN_INVOICE"],
    ],
  );
  assert.deepEqual(report.summary.payments, { total: 12, matched: 9, unmatched: 3 });
  assert.deepEqual(report.summary.totals, {
    invoiced: { GBP: "8955.75", EUR: "2300.00" },
    matched: { GBP: "8580.50" },
    outstanding: { GBP: "975.25", EUR: "2300.00" },
    overpaid: { GBP: "600.00" },
  });

  assert.match(stdout, /PAID +6 +GBP 7380\.50/);
  assert.match(stdout, /INV-1005 +OVERPAID +GBP 600\.00 overpaid\. Possible duplicate payment: P-06, P-07/);
  assert.match(stdout, /P-12 +GBP 90\.00 +UNKNOWN_INVOICE/);
  assert.match(stdout, /P-09 -> INV-1007/);
});

test("gives the same invoice results when the payments arrive in reverse", () => {
  const read = (name: string) => readFileSync(join(root, "csv-data", name), "utf8");
  const invoices = parseInvoices(read("invoices.csv"));
  const payments = parsePayments(read("payments.csv"));
  const outcome = (order: typeof payments) =>
    buildReport(reconcile(invoices, order)).invoices.map((i) => [
      i.invoiceId, i.status, i.outstanding, i.overpaid, i.matchedPayments.map((p) => p.paymentId).sort(),
    ]);
  assert.deepEqual(outcome(payments.toReversed()), outcome(payments));
});

test("fails clearly and writes no report when the input is bad", () => {
  const bad = join(dir, "bad.csv");
  const out = join(dir, "bad-report.json");
  writeFileSync(bad, "payment_id,date,amount,currency,reference\nP-1,2026-09-01,ten,GBP,INV-1001\n");

  const malformed = run("--payments", bad, "--out", out);
  assert.equal(malformed.status, 1);
  assert.match(malformed.stderr, /bad\.csv line 2: "ten" is not a valid amount/);
  assert.equal(malformed.stdout, "");

  const missing = run("--payments", join(dir, "nope.csv"), "--out", out);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /Reconciliation failed: .*nope\.csv/);
  assert.ok(!existsSync(out));
});

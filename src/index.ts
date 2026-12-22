import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { parseArgs } from "node:util";
import { parseInvoices, parsePayments } from "./csv.ts";
import { reconcile } from "./reconcile.ts";
import { buildReport, formatSummary } from "./report.ts";

try {
  const { values } = parseArgs({
    options: {
      invoices: { type: "string", default: "csv-data/invoices.csv" },
      payments: { type: "string", default: "csv-data/payments.csv" },
      out: { type: "string", default: "output/report.json" },
    },
  });

  const invoices = parseInvoices(readFileSync(values.invoices, "utf8"), basename(values.invoices));
  const payments = parsePayments(readFileSync(values.payments, "utf8"), basename(values.payments));
  const report = buildReport(reconcile(invoices, payments));

  mkdirSync(dirname(values.out), { recursive: true });
  writeFileSync(values.out, `${JSON.stringify(report, null, 2)}\n`);

  console.log(formatSummary(report));
  console.log(`\nFull report: ${values.out}`);
} catch (error) {
  console.error(`Reconciliation failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}

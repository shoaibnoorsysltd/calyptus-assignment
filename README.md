# Invoice reconciliation

Matches bank payments to invoices and reports what is paid, what is outstanding and what a person needs to check.

The guiding rule: **a payment is applied automatically only when the evidence points to exactly one invoice.** Everything else is held with a reason. A held payment costs someone a minute, while a wrong match can hide a debt.

## How to run it

You need Node.js 22.18 or newer. Node runs the TypeScript directly, so there is no build step.

```sh
npm ci
npm start
```

This reads the two files in `csv-data/`, prints a summary and writes the full report to `output/report.json`. To use other files:

```sh
npm start -- --invoices path/to/invoices.csv --payments path/to/payments.csv --out path/to/report.json
```

To run the checks:

```sh
npm test
npm run typecheck
```

## Results for the supplied data

| Invoice | Status | Balance | Payments |
|---|---|---|---|
| INV-1001 | PAID | 0.00 | P-01 |
| INV-1002 | PAID | 0.00 | P-02 |
| INV-1003 | PAID | 0.00 | P-03, P-04 |
| INV-1004 | NEEDS_REVIEW | EUR 2300.00 outstanding | P-05 held |
| INV-1005 | OVERPAID | GBP 600.00 overpaid | P-06, P-07 |
| INV-1006 | PAID | 0.00 | P-08 (by name) |
| INV-1007 | PAID | 0.00 | P-09 (by name) |
| INV-1008 | PAID | 0.00 | P-10 |
| INV-1009 | NEEDS_REVIEW | GBP 75.25 outstanding | P-11 held |
| INV-1010 | UNPAID | GBP 900.00 outstanding | none |

Unmatched payments: P-05 (currency mismatch), P-11 (refund) and P-12 (unknown invoice).

## How matching works

1. **By invoice number, for all payments first.** Case, spacing and punctuation are ignored, so `inv1002` is INV-1002. The digits must match exactly, so `INV-10011` is never INV-1001. The payment must be positive, in the invoice's currency, and name only one invoice.
2. **Then by customer name, for payments with no invoice number.** The whole reference must be the customer's name, ignoring case and punctuation and treating `&` as `and`. Exactly one of the customer's open invoices must have the same currency, a balance equal to the payment, and an issue date on or before the payment date.
3. **Otherwise the payment is held** and listed as unmatched. If it points to a known invoice, that invoice becomes NEEDS_REVIEW, even if it looks settled. Held payments never change a balance.

Names come second because they are weaker evidence, and they can only be judged once it is clear which invoices are still open. It also means row order does not affect the result.

| Reason a payment is unmatched | Meaning |
|---|---|
| `NO_USABLE_REFERENCE` | No invoice number and no known customer name |
| `UNKNOWN_INVOICE` | The invoice number is not in the invoice file |
| `MULTIPLE_INVOICES` | The reference may name more than one invoice |
| `CURRENCY_MISMATCH` | The payment and invoice are in different currencies |
| `REFUND` | The amount is negative |
| `NO_MATCHING_BALANCE` | Known customer, but no open invoice fits the payment |
| `AMBIGUOUS_CUSTOMER_PAYMENT` | More than one invoice, or more than one payment, fits |

## Ambiguous cases in the data

**INV-1005 was paid twice (P-06, P-07): OVERPAID.** Both payments clearly name the invoice, so the extra 600.00 is a fact and not a guess. They share a date and amount, so the report also warns of a possible duplicate. Whether to refund or credit it is a person's decision.

**P-09 says only "Acme Ltd", which has two invoices for 1200.00: matched to INV-1007.** P-01 already settles INV-1001 by number, which leaves INV-1007 as the only open invoice, and the payment arrived the day before it was due. The risk is that Acme paid INV-1001 twice, so the match is labelled as inferred and the report mentions INV-1001. If both invoices were open, the payment would be held.

**P-08 says "FABLE AND CO": matched to INV-1006.** The name and exact amount fit only one invoice. This is also labelled as inferred.

**INV-1004 is for EUR 2300.00 but P-05 is GBP 2300.00: NEEDS_REVIEW.** The number matches, but the amounts are not worth the same. It could be a customer mistake or a data entry error. The program does not convert currencies, so the full EUR amount stays outstanding.

**P-11 refunds INV-1009, which has no payment to refund: NEEDS_REVIEW.** The original payment may be missing from the export, or the refund may name the wrong invoice. The balance stays at 75.25. Applying the refund would double the debt to 150.50.

**P-12 names INV-9999, which does not exist: unmatched.** Its 90.00 matches no invoice amount. INV-1010 is for 900.00, but a similar-looking number is not enough evidence.

**INV-1003 was paid in two parts (P-03, P-04): PAID.** 500.00 + 480.50 equals 980.50 exactly.

## Assumptions

- The files contain everything relevant to the period. There are no opening balances or earlier payments.
- An invoice number in a reference is reliable evidence, even when the amount differs. The difference shows as PARTIALLY_PAID or OVERPAID. There is no rounding tolerance, so an invoice short by 0.01 is PARTIALLY_PAID.
- All refunds are checked by a person, including those against a paid invoice.
- Status does not depend on the due date. The report includes it but does not mark invoices as overdue.
- Bad input stops the run with the file and line, and no report is written. This covers unreadable amounts or dates, missing columns and duplicate ids. Skipping a row would give a report that looks complete but is missing money.

## Design notes

- **Money is stored as whole pence or cents,** never as floating-point numbers. JSON amounts are text (`"1200.00"`) for the same reason. Currencies are never added together, and those without two decimal places, such as JPY, are rejected.
- **Every payment must appear exactly once,** as matched or unmatched, or the program stops with an error.
- **`csv-parse` is the only runtime dependency.** Quoted values such as `"3,400.00"` are easy to get wrong by hand.

| File | Purpose |
|---|---|
| `src/money.ts` | Parses and formats amounts |
| `src/csv.ts` | Reads and validates the two files |
| `src/normalise.ts` | Finds invoice numbers and compares names |
| `src/reconcile.ts` | Matching rules and statuses |
| `src/report.ts` | JSON report and terminal summary |
| `src/index.ts` | Command line |

The tests focus on what is most likely to go wrong: messy references, near-miss invoice numbers, split and duplicate payments, ambiguous names, currency mismatches, refunds, row order and bad input. An end-to-end test checks the full result for the supplied files.

## Known limits

- Invoice numbers must look like `INV-` plus digits. A bare `1001` is held.
- Extra numbers with the same digit count as the invoice number are treated as possible invoices. `INV-1001 for 2026` is therefore held, which is cautious on purpose.
- `INV-999/1000` is read as INV-999 only, because the second number has a different digit count. `INV-999/INV-1000` is read correctly.
- Names must match in full. `Acme` or `Acme Limited` will not match `Acme Ltd`.
- One payment covering several invoices is held, not split.

With real monthly data, the next things I would add are a way to record a reviewer's decision so it carries over to the next run, and a list of known customer aliases.

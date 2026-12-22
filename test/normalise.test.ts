import assert from "node:assert/strict";
import { test } from "node:test";
import { extractInvoiceIds, isCustomerName, normaliseInvoiceId } from "../src/normalise.ts";

function assertExtracts(cases: Record<string, string[]>) {
  for (const [reference, expected] of Object.entries(cases)) {
    assert.deepEqual(extractInvoiceIds(reference), expected, reference);
  }
}

test("recognises an invoice number however it is typed", () => {
  const variants = [
    "INV-1002", "inv1002", "Inv 1002", "INV_1002", "INV#1002", "INV: 1002", "INV\u20131002",
    "Invoice 1002", "invoice no. 1002", "INVOICE NUMBER 1002", "(INV-1002)", "pmt INV-1002, thanks",
  ];
  for (const reference of variants) {
    assert.deepEqual(extractInvoiceIds(reference), [normaliseInvoiceId("INV-1002")], reference);
  }
});

test("ignores surrounding words and short numbers", () => {
  assertExtracts({
    "INV-1001 Acme": ["INV1001"],
    "INV-1003 part 1": ["INV1003"],
    "INV-1003 2/2": ["INV1003"],
    "REFUND INV-1009": ["INV1009"],
    "INV-1001 inv1001": ["INV1001"],
    "INV-1001 GBP 1,200.00": ["INV1001"],
    "INV-1001 GBP 1200.00": ["INV1001"],
  });
});

test("never shortens or extends a number to make it fit", () => {
  assertExtracts({
    "INV-10011": ["INV10011"],
    "INV-100": ["INV100"],
    "INV-01001": ["INV01001"],
    "INV-1001A": [],
    "INV-1001.5": [],
  });
});

test("finds every invoice named in one reference", () => {
  assertExtracts({
    "INV-1001 INV-1002": ["INV1001", "INV1002"],
    "INV-1001/1002": ["INV1001", "INV1002"],
    "INV-1001 & 1002": ["INV1001", "INV1002"],
    "INV-1001,1002": ["INV1001", "INV1002"],
    "invoices 1001, 1002 and 1003": ["INV1001", "INV1002", "INV1003"],
    "INV-1001 for 2026": ["INV1001", "INV2026"], // deliberately cautious
  });
});

test("does not read an invoice number into other text", () => {
  assertExtracts({ "": [], "Acme Ltd": [], "1001": [], "investment 1001": [], "MINV-1001": [], "invoice £1200": [] });
});

test("matches customer names despite case, spacing, punctuation and accents", () => {
  assert.ok(isCustomerName("FABLE AND CO", "Fable & Co"));
  assert.ok(isCustomerName("  acme   ltd. ", "Acme Ltd"));
  assert.ok(isCustomerName("CAFE ROUGE", "Café Rouge"));
});

test("does not match partial, similar or blank names", () => {
  assert.ok(!isCustomerName("Acme", "Acme Ltd"));
  assert.ok(!isCustomerName("Acme Ltd Leeds", "Acme Ltd"));
  assert.ok(!isCustomerName("Fable", "Fable & Co"));
  assert.ok(!isCustomerName("", "Acme Ltd"));
  assert.ok(!isCustomerName("", "!"));
});

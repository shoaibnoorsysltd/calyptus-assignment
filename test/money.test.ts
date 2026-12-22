import assert from "node:assert/strict";
import { test } from "node:test";
import { formatMoney, parseMoney } from "../src/money.ts";

test("parses plain, comma-separated, negative and short amounts", () => {
  assert.equal(parseMoney("1200.00"), 120000);
  assert.equal(parseMoney("3,400.00"), 340000);
  assert.equal(parseMoney("1,234,567.89"), 123456789);
  assert.equal(parseMoney("-75.25"), -7525);
  assert.equal(parseMoney("980.5"), 98050);
  assert.equal(parseMoney("900"), 90000);
  assert.equal(parseMoney(" 0.07 "), 7);
});

test("adds amounts without floating-point drift", () => {
  assert.equal(parseMoney("0.10") + parseMoney("0.20"), parseMoney("0.30"));
  assert.equal(parseMoney("500.00") + parseMoney("480.50"), parseMoney("980.50"));
});

test("rejects amounts it would have to guess at", () => {
  const bad = ["", "abc", "12,50", "3.400,00", "1,2345.00", "1.234", "£10.00", "1e3", "--5", "99999999999999999"];
  for (const text of bad) {
    assert.throws(() => parseMoney(text), Error, text);
  }
});

test("formats minor units with two decimals", () => {
  assert.equal(formatMoney(120000), "1200.00");
  assert.equal(formatMoney(-7525), "-75.25");
  assert.equal(formatMoney(7), "0.07");
  assert.equal(formatMoney(0), "0.00");
});

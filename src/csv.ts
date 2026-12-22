import { parse } from "csv-parse/sync";
import { parseMoney } from "./money.ts";

export interface Invoice {
  id: string;
  customer: string;
  /** Minor units, always positive. */
  amount: number;
  currency: string;
  issued: string;
  due: string;
}

export interface Payment {
  id: string;
  date: string;
  /** Minor units. Negative for refunds. */
  amount: number;
  currency: string;
  reference: string;
}

type Row = Record<string, string>;

/**
 * Bad input stops the run. Skipping a row we cannot read would produce a report
 * that looks complete but is missing money.
 */
export function parseInvoices(text: string, source = "invoices.csv"): Invoice[] {
  const columns = ["invoice_id", "customer", "amount", "currency", "issued", "due"];
  return parseRows(text, source, columns, (row) => {
    const amount = parseMoney(required(row, "amount"));
    if (amount <= 0) throw new Error("invoice amount must be greater than zero");
    return {
      id: required(row, "invoice_id"),
      customer: required(row, "customer"),
      amount,
      currency: parseCurrency(required(row, "currency")),
      issued: parseDate(required(row, "issued")),
      due: parseDate(required(row, "due")),
    };
  });
}

export function parsePayments(text: string, source = "payments.csv"): Payment[] {
  const columns = ["payment_id", "date", "amount", "currency", "reference"];
  return parseRows(text, source, columns, (row) => {
    const amount = parseMoney(required(row, "amount"));
    if (amount === 0) throw new Error("payment amount must not be zero");
    return {
      id: required(row, "payment_id"),
      date: parseDate(required(row, "date")),
      amount,
      currency: parseCurrency(required(row, "currency")),
      // A blank reference is normal bank data, so it is not an input error.
      reference: row["reference"] ?? "",
    };
  });
}

function parseRows<T extends { id: string }>(
  text: string,
  source: string,
  columns: string[],
  convert: (row: Row) => T,
): T[] {
  let records: { record: Row; info: { lines: number } }[];
  try {
    records = parse(text, {
      bom: true,
      trim: true,
      skip_empty_lines: true,
      info: true,
      columns: (header: string[]) => {
        const missing = columns.filter((name) => !header.includes(name));
        if (missing.length > 0) throw new Error(`missing column(s): ${missing.join(", ")}`);
        return header;
      },
    }) as unknown as typeof records;
  } catch (error) {
    throw new Error(`${source}: ${messageOf(error)}`);
  }
  if (records.length === 0) throw new Error(`${source}: no data rows found`);

  const firstLine = new Map<string, number>();
  return records.map(({ record, info }) => {
    try {
      const item = convert(record);
      const seenAt = firstLine.get(item.id);
      if (seenAt !== undefined) throw new Error(`duplicate id ${item.id} (first seen on line ${seenAt})`);
      firstLine.set(item.id, info.lines);
      return item;
    } catch (error) {
      throw new Error(`${source} line ${info.lines}: ${messageOf(error)}`);
    }
  });
}

function required(row: Row, column: string): string {
  const value = row[column];
  if (!value) throw new Error(`${column} is empty`);
  return value;
}

function parseCurrency(text: string): string {
  const code = text.toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) throw new Error(`"${text}" is not a currency code`);
  // Amounts are stored as hundredths, which would be wrong for JPY or KWD.
  const { maximumFractionDigits } = new Intl.NumberFormat("en", {
    style: "currency",
    currency: code,
  }).resolvedOptions();
  if (maximumFractionDigits !== 2) throw new Error(`${code} does not use two decimal places`);
  return code;
}

function parseDate(text: string): string {
  const date = new Date(`${text}T00:00:00Z`);
  // The round trip rejects dates such as 2026-02-30, which Date would roll over.
  const valid =
    /^\d{4}-\d{2}-\d{2}$/.test(text) &&
    !Number.isNaN(date.getTime()) &&
    date.toISOString().startsWith(text);
  if (!valid) throw new Error(`"${text}" is not a valid YYYY-MM-DD date`);
  return text;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

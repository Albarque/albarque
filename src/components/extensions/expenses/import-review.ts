"use client";
import { useSyncExternalStore } from "react";
import { digitsOf, type EntryKind } from "@/lib/extensions/expense-book";
import { matchText } from "@/lib/extensions/records";
import {
  currencyColumn, decodeStatement, detectColumns, detectReading, NO_COLUMNS, openCurrencies, parseTable, statementCurrency, STATEMENT_ROWS,
  type Columns, type Doubt, type Encoding, type FileProblem, type Reading, type StatementRow, type StatementSkip,
} from "@/lib/extensions/statement";
import type { StatementCheck } from "@/lib/server/extensions/expense-book";
import { newKey } from "./client";

export type Line = StatementRow & {
  include: boolean; category: string | null; repeat: StatementCheck[number]["repeat"];
  /** The file didn't say which way the money went, so the user does. `unsure` is set until then. */
  asked: boolean;
  /** The file has no description for it, so its name is a stand-in and says nothing about other lines. */
  unnamed: boolean;
};

export type Review = {
  /** One id for the whole import, so a part sent twice is saved once. */
  id: string;
  /** When saving started. */
  at: string | null;
  name: string; bytes: Uint8Array; encoding: Encoding; table: string[][];
  columns: Columns; chosen: Partial<Reading>; reading: Reading; doubts: Doubt[]; signs: boolean;
  /** Empty for the home currency, unless it is chosen, the file names it or the lines were checked in it. */
  currency: string;
  /** The currencies a shared sign such as ¥ or $ leaves open, until there is one in `currency`. */
  open: string[];
  /** The user chose the currency, or the column with it, so picking another amount no longer changes that. */
  currencyChosen: boolean; columnChosen: boolean;
  lines: Line[] | null; skipped: StatementSkip[];
  /** Counts changes to how the file is read, so an answer about older settings is dropped. */
  turn: number;
  checking: boolean; busy: boolean; trouble: "check" | "save" | null; only: boolean; limit: number;
  /** Lines that are saved. Kept by line, so changing the list after a save stopped can't skip one. */
  sent: ReadonlySet<number>;
  /** The part last sent. If its reply is lost those lines may be saved, so they stay as they are and go again. */
  trying: ReadonlySet<number>;
};
export const SHOWN = 150;
export const isFixed = (review: Review, line: number) => review.sent.has(line) || review.trying.has(line);

/* ---------- Kept while other tabs are open ---------- */

/**
 * The page takes a screen away when another tab or the guide opens, so the review is kept here.
 * It is only in memory: it goes when it is finished, put away or replaced, or when the app reloads.
 */
let held: { owner: string; review: Review } | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const tell = () => listeners.forEach(listener => listener());

/** The review `owner` has open. Someone else's is never shown. */
export function useReview(owner: string): Review | null {
  return useSyncExternalStore(subscribe, () => held?.owner === owner ? held.review : null, () => null);
}
export function holdReview(owner: string, review: Review | null) {
  held = review && { owner, review };
  tell();
}
/** Changes the review if it is still the open one. An answer for one that was closed is dropped. */
export function updateReview(id: string, change: Partial<Review> | ((review: Review) => Partial<Review>)) {
  if (held?.review.id !== id) return;
  held = { ...held, review: { ...held.review, ...typeof change === "function" ? change(held.review) : change } };
  tell();
}
export const currentReview = (id: string) => held?.review.id === id ? held.review : null;

/* ---------- Reading the file ---------- */

type Setting = { today: string; home: string | null };
const interpret = (table: string[][], columns: Columns, chosen: Partial<Reading>, currency: string, { today, home }: Setting) =>
  ({ columns, chosen, currency, open: currency ? [] : openCurrencies(table, columns), ...detectReading(table, columns, today, chosen, digitsOf(currency || home)) });

/** The currency the user chose, or else the one the file names. Without either it stays as it was, unless the columns used before had named it or the signs rule it out. */
function currencyFor(table: string[][], columns: Columns, before?: Review) {
  if (before?.currencyChosen) return before.currency;
  const code = statementCurrency(table, columns);
  if (code || !before || before.currency === statementCurrency(before.table, before.columns)) return code ?? "";
  const open = openCurrencies(table, columns);
  return open.length && !open.includes(before.currency) ? "" : before.currency;
}
/** Whether the amounts have a sign that the home currency doesn't use, so their currency has to be chosen. */
export const asksCurrency = ({ currency, open }: Review, home: string | null) => !currency && open.length > 0 && !(home && open.includes(home));

/** Opens a file, or says why it can't be read. `again` is the open review when only its encoding changes. */
export function openStatement(name: string, bytes: Uint8Array, setting: Setting, again?: Review, encoding?: Encoding): Review | FileProblem | "rows" {
  const decoded = decodeStatement(bytes, encoding);
  const table = parseTable(decoded.text);
  if (table.length > STATEMENT_ROWS) return "rows";
  if (table.length < 1) return "empty";
  if (!encoding && table.every(row => row.length < 2)) return "binary";
  const columns = detectColumns(table) ?? NO_COLUMNS, currency = currencyFor(table, columns, again);
  return {
    id: again?.id ?? newKey(), at: null, name, bytes, encoding: decoded.encoding, table, currencyChosen: again?.currencyChosen ?? false, columnChosen: false, ...interpret(table, columns, {}, currency, setting),
    lines: null, skipped: [], turn: again ? again.turn + 1 : 0, checking: false, busy: false, trouble: null, only: false, limit: SHOWN, sent: new Set(), trying: new Set(),
  };
}

/** Reads the file another way. What was listed before no longer holds, so it is checked again. */
export function rereadStatement(review: Review, next: { columns?: Columns; chosen?: Partial<Reading>; currency?: string }, setting: Setting): Partial<Review> {
  const currency = next.currency ?? (next.columns ? currencyFor(review.table, next.columns, review) : review.currency);
  return { currencyChosen: review.currencyChosen || next.currency !== undefined, ...interpret(review.table, next.columns ?? review.columns, { ...review.chosen, ...next.chosen }, currency, setting), lines: null, skipped: [], checking: false, trouble: null, turn: review.turn + 1 };
}

type Picked = Exclude<keyof Columns, "header" | "direction" | "balance">;
/** Gives a column a job. It has only one, and an amount is either one column or a pair. */
export function pickColumn(review: Review, name: Picked, index: number, setting: Setting): Partial<Review> {
  const columns = { ...review.columns }, columnChosen = review.columnChosen || name === "currency";
  if (index >= 0) {
    for (const role of ["date", "merchant", "amount", "debit", "credit", "currency", "direction", "balance"] as const) if (columns[role] === index) columns[role] = -1;
    if (name === "amount") { columns.debit = -1; columns.credit = -1; }
    if (name === "debit" || name === "credit") columns.amount = -1;
  }
  columns[name] = index;
  // Another amount can have its currency in another column.
  if (!columnChosen) columns.currency = currencyColumn(review.table, columns);
  // An answer about the old column says nothing about the new one.
  const forget: Partial<Reading> = name === "date" ? { order: undefined } : ["amount", "debit", "credit"].includes(name) ? { decimal: undefined, spending: undefined, account: undefined } : {};
  return { ...rereadStatement(review, { columns, chosen: forget }, setting), columnChosen };
}

/* ---------- Filing lines ---------- */

function file(line: Line, kind: EntryKind, category: string | null): Line {
  const amount = Math.abs(line.amount), next = { ...line, kind, category };
  delete next.unsure;
  // Money that came in lowers spending. Only income and a transfer turn it into something else.
  return { ...next, amount: kind === "spend" && line.back && !line.asked ? -amount : amount };
}
/** Files a line, and every other line from the same shop whose money went the same way. One that isn't spending stays apart from purchases. */
export function fileLines(review: Review, line: Line, kind: EntryKind, category: string | null): Partial<Review> {
  const shop = matchText(line.merchant);
  const alike = (row: Line) => !line.asked && !row.asked && !line.unnamed && !row.unnamed && row.back === line.back && (row.kind === "transfer") === (line.kind === "transfer") && matchText(row.merchant) === shop && !isFixed(review, row.line);
  return { lines: review.lines && review.lines.map(row => row.line === line.line || alike(row) ? file(row, kind, category) : row) };
}

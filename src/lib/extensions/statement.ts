import { matchText } from "./records";
import type { EntryKind } from "./expense-book";

/**
 * Reads a bank or card export on the user's own computer: which encoding it is in, where the
 * columns are and what each line says. Nothing here saves anything. The page shows the result
 * for review first.
 */

const STATEMENT_BYTES = 5_000_000;
export const STATEMENT_ROWS = 5_000;
export const ENCODINGS = ["utf-8", "shift_jis", "gb18030", "big5", "euc-kr", "windows-1252", "utf-16le", "utf-16be"] as const;
export type Encoding = (typeof ENCODINGS)[number];
export type FileProblem = "empty" | "large" | "pdf" | "pdf-locked" | "excel" | "excel-locked" | "web" | "ofx" | "zip" | "binary";

/* ---------- What kind of file is it? ---------- */

const latin = (bytes: Uint8Array) => new TextDecoder("windows-1252").decode(bytes);

/** Why a file can't be read as a table, or null when it looks like text. */
export function fileProblem(bytes: Uint8Array): FileProblem | null {
  if (!bytes.length) return "empty";
  if (bytes.length > STATEMENT_BYTES) return "large";
  const start = latin(bytes.subarray(0, 4096));
  if (start.slice(0, 1024).includes("%PDF-")) return latin(bytes).includes("/Encrypt") ? "pdf-locked" : "pdf";
  if (start.startsWith("PK\u0003\u0004")) return /xl\/|\[Content_Types\]/.test(latin(bytes)) ? "excel" : "zip";
  // Old Excel files, and new ones saved with a password, share this container.
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    return latin(bytes).replaceAll("\0", "").includes("EncryptedPackage") ? "excel-locked" : "excel";
  }
  const text = start.replace(/^(ï»¿|\s)+/, "").toLowerCase();
  if (text.startsWith("ofxheader") || text.includes("<ofx>")) return "ofx";
  if (/^<(!doctype|html|table|\?xml)/.test(text)) return "web";
  if (!utf16(bytes) && bytes.subarray(0, 4096).includes(0)) return "binary";
  return null;
}

/* ---------- Encoding ---------- */

function utf16(bytes: Uint8Array): Encoding | null {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return "utf-16le";
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return "utf-16be";
  const sample = bytes.subarray(0, 2000);
  let even = 0, odd = 0;
  sample.forEach((byte, i) => { if (!byte) { if (i % 2) odd++; else even++; } });
  if (odd > sample.length / 8 && odd > even * 4) return "utf-16le";
  if (even > sample.length / 8 && even > odd * 4) return "utf-16be";
  return null;
}

/** Lead and trail bytes of the characters each encoding puts first because they are common. */
const COMMON: Partial<Record<Encoding, (lead: number, trail: number) => boolean>> = {
  shift_jis: (lead, trail) => (lead >= 0x82 && lead <= 0x83) || lead === 0x81 || (lead >= 0x88 && lead <= 0x97 && trail >= 0x40),
  gb18030: (lead, trail) => trail >= 0xa1 && ((lead >= 0xb0 && lead <= 0xd7) || lead === 0xa3 || lead === 0xa1),
  big5: (lead, trail) => lead >= 0xa4 && lead <= 0xc6 && (trail < 0x7f || trail >= 0xa1),
  "euc-kr": (lead, trail) => lead >= 0xb0 && lead <= 0xc8 && trail >= 0xa1,
};
const WORDS: Partial<Record<Encoding, RegExp>> = {
  shift_jis: /日付|年月日|利用日|取引日|金額|摘要|残高|お支払|店名/,
  gb18030: /日期|时间|金额|摘要|余额|收入|支出|交易|币种/,
  big5: /日期|金額|摘要|餘額|支出|存入|交易/,
  "euc-kr": /날짜|거래|금액|잔액|적요|출금|입금/,
};

function likeness(bytes: Uint8Array, encoding: Encoding) {
  let text: string;
  try { text = new TextDecoder(encoding, { fatal: true }).decode(bytes); } catch { return -1; }
  let units = 0, common = 0;
  const known = COMMON[encoding];
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i];
    if (byte < 0x80) continue;
    units++;
    if (!known) {
      // An accented letter in a western file stands between plain ones.
      if ((bytes[i - 1] ?? 0) < 0x80 && (bytes[i + 1] ?? 0) < 0x80) common++;
    } else if (encoding === "shift_jis" && byte >= 0xa1 && byte <= 0xdf) {
      const next = bytes[i + 1] ?? 0, before = bytes[i - 1] ?? 0;
      if ((next >= 0xa1 && next <= 0xdf) || (before >= 0xa1 && before <= 0xdf)) common += 0.6;
    } else {
      if (known(byte, bytes[i + 1] ?? 0)) common++;
      i++;
    }
  }
  return (units ? common / units : 0) + (WORDS[encoding]?.test(text) ? 1 : 0);
}

/** The file's text, in the encoding given or the one that fits best. */
export function decodeStatement(bytes: Uint8Array, wanted?: Encoding): { text: string; encoding: Encoding } {
  const read = (encoding: Encoding) => ({ encoding, text: new TextDecoder(encoding).decode(bytes).replace(/^\uFEFF/, "") });
  if (wanted) return read(wanted);
  const wide = utf16(bytes);
  if (wide) return read(wide);
  try { new TextDecoder("utf-8", { fatal: true }).decode(bytes); return read("utf-8"); } catch { /* another encoding */ }
  // Two byte encodings overlap. For an exact tie, Korean only uses part of the range Chinese does.
  const sample = bytes.subarray(0, 60_000);
  // A cut in the middle of a character would rule out the right encoding.
  const end = sample.lastIndexOf(0x0a);
  const whole = bytes.length > sample.length && end > 0 ? sample.subarray(0, end) : sample;
  const best = (["euc-kr", "gb18030", "shift_jis", "big5", "windows-1252"] as const)
    .map(encoding => ({ encoding, score: likeness(whole, encoding) })).sort((a, b) => b.score - a.score)[0];
  return read(best.score > 0 ? best.encoding : "windows-1252");
}

/* ---------- Rows and cells ---------- */

function split(text: string, separator: string, quotes = true) {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  const endCell = () => { row.push(tidyCell(cell)); cell = ""; };
  const endRow = () => { endCell(); if (row.some(Boolean)) rows.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (quotes && char === '"' && /^[\s=]*$/.test(cell)) { quoted = true; cell = ""; }
    else if (char === separator) endCell();
    else if (char === "\n" || char === "\r") { if (char === "\r" && text[i + 1] === "\n") i++; endRow(); }
    else cell += char;
  }
  endRow();
  return { rows, open: quoted };
}
const tidyCell = (cell: string) => cell.replace(/[\s\u00a0\u3000]+/g, " ").trim();

/** The rows of a delimited file. Works out the separator from the one that gives the most even columns. */
export function parseTable(text: string): string[][] {
  const named = /^sep=(.)\r?\n/i.exec(text);
  if (named) return split(text.slice(named[0].length), named[1]).rows;
  let best: string[][] = [], score = -1;
  for (const separator of [",", ";", "\t", "|"]) {
    let { rows, open } = split(text, separator);
    // One stray quotation mark would swallow the rest of the file.
    if (open) ({ rows, open } = split(text, separator, false));
    const widths = new Map<number, number>();
    for (const row of rows.slice(0, 200)) if (row.length > 1) widths.set(row.length, (widths.get(row.length) ?? 0) + 1);
    const even = Math.max(0, ...[...widths].map(([width, count]) => count * (width - 1)));
    if (even > score) { best = rows; score = even; }
  }
  return best;
}

/* ---------- Reading one cell ---------- */

export type Decimal = "." | ",";
export type DateOrder = "ymd" | "dmy" | "mdy";

/** A number as banks write it: "1,234.56", "1.234,56-", "(12.30)", "−12", "1,234円", "12.30 CR". */
export function parseMoney(text: string, decimal: Decimal): number | null {
  const bare = (value: string) => value.replace(/\p{Sc}|円|元|원/gu, "").replace(/^[A-Za-z]{2,3}|[A-Za-z]{2,3}$/g, "");
  let body = bare(text.normalize("NFKC").replace(/[\s'’]/g, ""));
  let negative = false;
  if (/^\(.*\)$/.test(body)) { negative = true; body = body.slice(1, -1); }
  if (/^[-−–▲△]/.test(body)) { negative = !negative; body = body.slice(1); } else if (/[-−–]$/.test(body)) { negative = !negative; body = body.slice(0, -1); }
  body = bare(body.replace(/^\+/, ""));
  const thousands = decimal === "." ? "," : ".";
  const plain = body.replaceAll(thousands, "").replace(decimal, ".");
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(plain)) return null;
  const value = Math.round(Number(plain) * 1000) / 1000;
  return negative && value ? -value : value;
}

/** Whether a column writes decimals with a comma. Any one clear value settles it for all of them. */
export function detectDecimal(values: readonly string[]): Decimal {
  let comma = 0, point = 0;
  for (const value of values) {
    const text = value.normalize("NFKC").replace(/[^\d.,]/g, "");
    const last = Math.max(text.lastIndexOf("."), text.lastIndexOf(","));
    if (last < 0) continue;
    const mark = text[last], after = text.length - last - 1;
    const both = text.includes(".") && text.includes(",");
    if (!both && (after === 3 || text.indexOf(mark) !== last)) { if (mark === ".") comma++; else point++; continue; }
    const weight = both || after <= 2 ? 10 : 0;
    if (mark === ",") comma += weight; else point += weight;
  }
  return comma > point ? "," : ".";
}

const MONTHS: Record<string, number> = {
  jan: 1, ene: 1, gen: 1, janv: 1, feb: 2, fev: 2, fevr: 2, mar: 3, mrz: 3, marz: 3, mars: 3, maart: 3, apr: 4, avr: 4, abr: 4, may: 5, mai: 5, mag: 5, mei: 5, maj: 5,
  jun: 6, juin: 6, giu: 6, jul: 7, juil: 7, lug: 7, aug: 8, aou: 8, aout: 8, ago: 8, sep: 9, sept: 9, set: 9, oct: 10, okt: 10, ott: 10, out: 10, nov: 11, dec: 12, dez: 12, dic: 12,
};
type Parts = { fixed: [number, number, number] } | { loose: [number, number, number]; short: boolean };
const fullYear = (year: number) => year < 100 ? 2000 + year : year;
/** An account number can look like 20261340. Only a real month and day make it a date. */
const fixed = (year: number, month: number, day: number): Parts | null =>
  year >= 1990 && year <= 2100 && month >= 1 && month <= 12 && day >= 1 && day <= 31 ? { fixed: [year, month, day] } : null;

function dateParts(text: string): Parts | null {
  const plain = text.normalize("NFKC").trim();
  let m = /^(\d{4})[-/.年 ]\s?(\d{1,2})[-/.月 ]\s?(\d{1,2})(?!\d)/.exec(plain) ?? /^(\d{4})(\d{2})(\d{2})(?!\d)/.exec(plain);
  if (m) return fixed(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(?:令和|R)\s?(\d{1,2}|元)[年.\-/]\s?(\d{1,2})[月.\-/]\s?(\d{1,2})/i.exec(plain);
  if (m) return fixed(2018 + (m[1] === "元" ? 1 : Number(m[1])), Number(m[2]), Number(m[3]));
  const month = (name: string) => { const key = matchText(name); return MONTHS[key] ?? MONTHS[key.slice(0, 4)] ?? MONTHS[key.slice(0, 3)]; };
  m = /^(\d{1,2})[\s.\-/]*(\p{L}{3,})[\s.,\-/]*(\d{4}|\d{2})(?!\d)/u.exec(plain);
  if (m && month(m[2])) return fixed(fullYear(Number(m[3])), month(m[2]), Number(m[1]));
  m = /^(\p{L}{3,})\.?\s*(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})(?!\d)/u.exec(plain);
  if (m && month(m[1])) return fixed(Number(m[3]), month(m[1]), Number(m[2]));
  m = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4}|\d{2})(?!\d)/.exec(plain);
  return m ? { loose: [Number(m[1]), Number(m[2]), Number(m[3])], short: m[3].length === 2 } : null;
}

export function parseDate(text: string, order: DateOrder): string | null {
  const parts = dateParts(text);
  if (!parts) return null;
  let year: number, month: number, day: number;
  if ("fixed" in parts) [year, month, day] = parts.fixed;
  else {
    const [a, b, c] = parts.loose;
    // A four digit year at the end can't be the day.
    const real = order === "ymd" && !parts.short ? "dmy" : order;
    [year, month, day] = real === "ymd" ? [a, b, c] : real === "dmy" ? [c, b, a] : [c, a, b];
    year = fullYear(year);
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

/** Which number is the day. `sure` is false when the dates would also make sense the other way round. */
export function detectDateOrder(values: readonly string[], today: string): { order: DateOrder; sure: boolean } {
  const loose = values.map(value => ({ value, parts: dateParts(value) })).filter(({ parts }) => parts && "loose" in parts);
  if (!loose.length) return { order: "ymd", sure: true };
  const short = loose.every(({ parts }) => parts && "loose" in parts && parts.short);
  const choices = ((short ? ["dmy", "mdy", "ymd"] : ["dmy", "mdy"]) as DateOrder[]).map(order => {
    const dates = loose.map(({ value }) => parseDate(value, order)).filter((d): d is string => Boolean(d)).sort();
    const span = dates.length ? (Date.parse(dates[dates.length - 1]) - Date.parse(dates[0])) / 86_400_000 : 0;
    // A statement doesn't hold purchases from next month.
    return { order, bad: loose.length - dates.length, future: dates.filter(d => d > today).length, span };
  }).sort((a, b) => a.bad - b.bad || a.future - b.future || a.span - b.span);
  const [first, second] = choices;
  return { order: first.order, sure: second.bad > first.bad || second.future > first.future || second.span > first.span * 3 + 40 };
}

/* ---------- Which column is which ---------- */

/** Column positions, or -1 when the file has none. `header` is the row that names them, or -1. */
export type Columns = { header: number; date: number; merchant: number; amount: number; debit: number; credit: number; currency: number; direction: number };
type Role = Exclude<keyof Columns, "header">;

/** Header words by role, most telling first. Compared without spaces, accents or punctuation. */
const HEADERS: Record<Role, RegExp[]> = {
  date: [/^(transactiondate|dateoftransaction|purchasedate|利用日|ご利用日|取引日|お取引日|交易日期|交易时间|交易日|거래일자?|거래일시)$/, /^(date|datum|buchungstag|buchungsdatum|fecha|data|dato|日付|年月日|日期|날짜|bookingdate|starteddate)$/, /date|datum|buchungstag|fecha|日付|利用日|取引日|日期|날짜|거래일/],
  merchant: [/^(merchant|merchantname|payee|description|利用店名|ご利用店名|ご利用先|利用先|店名|加盟店名?|交易对方|商户名称?|对方户名|beschreibung|empfanger|beguenstigterzahlungspflichtiger|namezahlungsbeteiligter|naamomschrijving)$/, /description|merchant|payee|counterparty|narrative|empfanger|auftraggeber|verwendungszweck|libelle|concepto|descripcion|descrizione|omschrijving|利用店名|利用先|お取扱内容|内容|摘要|商品|对方|描述|적요|내용|가맹점/, /^(name|details?|memo|reference|备注|text)$/],
  amount: [/^(amount|transactionamount|betrag|montant|importe|importo|bedrag|valor|belob|belopp|kwota|金額|金额|利用金額|ご利用金額|お支払金額|金额元|交易金额|거래금액|금액)$/, /amount|betrag|montant|importe|importo|bedrag|金額|金额|금액/],
  debit: [/^(debit|debitamount|withdrawals?|withdrawalamount|moneyout|paidout|spent|outflow|soll|ausgaben?|cargo|出金|出金額|お引出し|お引き出し|引出|お支払金額|支払金額|支出|支出金额|借方|出金金額|출금|출금액)$/, /withdraw|debit|paidout|moneyout|出金|引出|支出|출금/],
  credit: [/^(credit|creditamount|deposits?|depositamount|moneyin|paidin|received|inflow|haben|eingang|einnahmen?|abono|入金|入金額|お預入れ|お預け入れ|預入|存入|收入|收入金额|贷方|입금|입금액)$/, /deposit|credit|paidin|moneyin|入金|預入|存入|收入|입금/],
  currency: [/^(currency|currencycode|wahrung|devise|moneda|valuta|munt|waluta|通貨|币种|幣別|통화)$/],
  direction: [/^(收支|收支类型|借贷标志|借贷|drcr|crdr|debitcredit|creditdebit|creditdebitindicator|sollhaben|afbij|transactiontype|type)$/],
};
const BALANCE = /balance|saldo|残高|余额|餘額|잔액/;

function rolesOf(row: readonly string[]): Partial<Record<Role, number>> {
  const cells = row.map(cell => matchText(cell));
  const roles: Partial<Record<Role, number>> = {};
  const taken = new Set<number>();
  for (let level = 0; level < 3; level++) {
    for (const role of ["date", "debit", "credit", "amount", "merchant", "currency", "direction"] as Role[]) {
      const pattern = HEADERS[role][level];
      if (!pattern || roles[role] !== undefined) continue;
      const index = cells.findIndex((cell, i) => cell && !taken.has(i) && cell.length <= 40 && pattern.test(cell) && !BALANCE.test(cell));
      if (index >= 0) { roles[role] = index; taken.add(index); }
    }
  }
  return roles;
}

const isMoney = (cell: string) => parseMoney(cell, ".") !== null || parseMoney(cell, ",") !== null;

/** Works out the columns from the header row, or from what the cells look like when there is none. */
export function detectColumns(table: readonly string[][]): Columns | null {
  const none: Columns = { header: -1, date: -1, merchant: -1, amount: -1, debit: -1, credit: -1, currency: -1, direction: -1 };
  let columns: Columns | null = null, most = 0;
  for (const [header, row] of table.slice(0, 60).entries()) {
    // Data rows have dates in them, and header rows don't.
    if (row.some(cell => dateParts(cell))) continue;
    const roles = rolesOf(row);
    const found = Object.keys(roles).length;
    if (roles.date === undefined || (roles.amount ?? roles.debit ?? roles.credit) === undefined || found <= most) continue;
    most = found;
    columns = { ...none, ...roles, header };
  }
  const guess = byContent(table.slice(columns ? columns.header + 1 : 0));
  if (!columns) return guess && { ...none, ...guess };
  // Two money columns only make sense as a pair. Otherwise use the plain amount.
  if (columns.debit >= 0 && columns.credit >= 0) columns.amount = -1;
  else if (columns.amount >= 0) { columns.debit = -1; columns.credit = -1; }
  if (columns.merchant < 0) columns.merchant = guess?.merchant ?? -1;
  return columns;
}

function byContent(table: readonly string[][]): Pick<Columns, "date" | "merchant" | "amount"> | null {
  const rows = table.filter(row => row.some(cell => dateParts(cell))).slice(0, 200);
  if (!rows.length) return null;
  const width = Math.max(...rows.map(row => row.length));
  const stats = Array.from({ length: width }, (_, i) => {
    const cells = rows.map(row => row[i] ?? "").filter(Boolean);
    const share = (test: (cell: string) => boolean) => cells.length ? cells.filter(test).length / rows.length : 0;
    const dates = share(cell => Boolean(dateParts(cell)));
    return {
      i, dates, money: dates > 0.5 ? 0 : share(isMoney), distinct: new Set(cells).size,
      signs: share(cell => /[-−.,()\p{Sc}円]/u.test(cell)), length: cells.reduce((sum, cell) => sum + cell.length, 0) / (cells.length || 1),
    };
  });
  const date = stats.find(s => s.dates > 0.7);
  const amount = stats.filter(s => s.money > 0.7).sort((a, b) => b.signs - a.signs || b.distinct - a.distinct || a.i - b.i)[0];
  const merchant = stats.filter(s => s !== date && s !== amount && s.dates < 0.3 && s.money < 0.5 && s.length > 1).sort((a, b) => b.distinct * Math.min(b.length, 20) - a.distinct * Math.min(a.length, 20))[0];
  return date && amount ? { date: date.i, amount: amount.i, merchant: merchant?.i ?? -1 } : null;
}

/* ---------- From rows to entries ---------- */

export type Reading = { order: DateOrder; decimal: Decimal; /** Which sign a purchase has when there is one amount column. */ spending: "negative" | "positive" };
export type StatementRow = { line: number; date: string; merchant: string; amount: number; kind: EntryKind; currency: string | null };
export type StatementSkip = { line: number; reason: "date" | "amount"; text: string };

const body = (table: readonly string[][], columns: Columns) => table.slice(columns.header + 1);
const cellsOf = (table: readonly string[][], columns: Columns, ...roles: Role[]) =>
  body(table, columns).flatMap(row => roles.map(role => columns[role] >= 0 ? row[columns[role]] ?? "" : "")).filter(Boolean);

const OUT = /^(d|dr|dbit|debit|s|soll|af|out|支出|借|出金|출금|sale|purchase|withdrawal)$/;
const IN = /^(c|cr|crdt|credit|h|haben|bij|in|收入|贷|貸|入金|입금|deposit|payment|return|refund)$/;
const PAYMENT = /payment(received|thankyou)?$|thankyou|autopay|automaticpayment|paymentreceived|card(re)?payment|还款|還款|お支払い?$|ご入金|口座振替|결제대금/;
const REFUND = /refund|reversal|erstattung|gutschrift|remboursement|reembolso|rimborso|退款|退货|返金|取消|환불/;

export function detectReading(table: readonly string[][], columns: Columns, today: string): Reading & { sureOfDates: boolean } {
  const dates = detectDateOrder(cellsOf(table, columns, "date"), today);
  const decimal = detectDecimal(cellsOf(table, columns, "amount", "debit", "credit"));
  // A bank account lists purchases as minus and shows a balance. A credit card lists them as plus,
  // with the odd return, and a payment to the card that says nothing about the others.
  const amounts = columns.amount < 0 ? [] : body(table, columns)
    .filter(row => !PAYMENT.test(matchText(row[columns.merchant] ?? "")))
    .map(row => parseMoney(row[columns.amount] ?? "", decimal)).filter((v): v is number => Boolean(v));
  const negative = amounts.filter(v => v < 0).length;
  const balance = columns.header >= 0 && table[columns.header].some(cell => BALANCE.test(matchText(cell)));
  return { order: dates.order, sureOfDates: dates.sure, decimal, spending: negative && (balance || negative >= amounts.length * 0.4) ? "negative" : "positive" };
}

/** Every line as an entry to review. One with only a date or only an amount is named, never dropped in silence. */
export function readStatement(table: readonly string[][], columns: Columns, reading: Reading): { rows: StatementRow[]; skipped: StatementSkip[] } {
  const rows: StatementRow[] = [], skipped: StatementSkip[] = [];
  body(table, columns).forEach((row, index) => {
    const line = index + columns.header + 2;
    const cell = (role: Role) => columns[role] >= 0 ? row[columns[role]] ?? "" : "";
    const date = parseDate(cell("date"), reading.order);
    const priced = money(cell, columns, reading);
    if (!date || !priced) {
      if (date || priced) skipped.push({ line, reason: date ? "amount" : "date", text: row.filter(Boolean).join(" · ").slice(0, 160) });
      return;
    }
    const merchant = cell("merchant").slice(0, 120);
    const words = matchText(merchant);
    const { value, out, back } = priced;
    let kind: EntryKind = "spend", amount = Math.abs(value);
    if (out === null) kind = "transfer";
    else if (out) { if (PAYMENT.test(words) && /card|karte|カード|信用卡|autopay|还款/.test(words)) kind = "transfer"; }
    else if (back || REFUND.test(words)) amount = -amount;
    else if (PAYMENT.test(words)) kind = "transfer";
    // On a card statement money coming back is a refund. On a bank account it is income.
    else if (columns.amount >= 0 && columns.direction < 0 && reading.spending === "positive") amount = -amount;
    else kind = "income";
    const code = cell("currency").normalize("NFKC").toUpperCase();
    rows.push({ line, date, merchant, amount, kind, currency: /^[A-Z]{3}$/.test(code) ? code : code === "人民币" ? "CNY" : null });
  });
  return { rows, skipped };
}

/** The amount on a line and whether it left the account. `out: null` means the file calls it neither. */
function money(cell: (role: Role) => string, columns: Columns, reading: Reading): { value: number; out: boolean | null; back?: boolean } | null {
  if (columns.amount < 0) {
    const debit = parseMoney(cell("debit"), reading.decimal), credit = parseMoney(cell("credit"), reading.decimal);
    // Some banks repeat a zero in the column that doesn't apply, and some write debits as minus.
    if (debit) return { value: debit, out: true };
    return credit ? { value: credit, out: credit < 0 } : null;
  }
  const value = parseMoney(cell("amount"), reading.decimal);
  if (!value) return null;
  const direction = matchText(cell("direction"));
  if (OUT.test(direction)) return { value, out: true };
  if (IN.test(direction)) return { value, out: false, back: /return|refund/.test(direction) };
  if (/不计收支|^$/.test(direction) && columns.direction >= 0 && cell("direction")) return { value, out: null };
  const mark = /\b(cr|dr)$/i.exec(cell("amount").trim());
  if (mark) return { value, out: mark[1].toLowerCase() === "dr" };
  return { value, out: reading.spending === "negative" ? value < 0 : value > 0 };
}

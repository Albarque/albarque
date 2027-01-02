import { matchText } from "./records";
import { MAX_AMOUNT, type EntryKind } from "./expense-book";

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

/** Where in the file each row starts, counting the empty lines that are left out, so that a line can be found there. */
const STARTS = new WeakMap<readonly string[], number>();

function split(text: string, separator: string, quotes = true) {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false, line = 1, start = 1;
  const endCell = () => { row.push(tidyCell(cell)); cell = ""; };
  const endRow = () => { endCell(); if (row.some(Boolean)) { rows.push(row); STARTS.set(row, start); } row = []; start = line; };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === "\n" || (char === "\r" && text[i + 1] !== "\n")) line++;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (quotes && char === '"' && /^[\s=]*$/.test(cell)) { quoted = true; cell = ""; }
    else if (char === separator) endCell();
    else if (char === "\n" || char === "\r") { if (char === "\r" && text[i + 1] === "\n") { i++; line++; } endRow(); }
    else cell += char;
  }
  endRow();
  return { rows, open: quoted };
}
const tidyCell = (cell: string) => cell.replace(/[\s\u00a0\u3000]+/g, " ").trim();

/** The rows of a delimited file. Works out the separator from the one that gives the most even columns. */
export function parseTable(text: string): string[][] {
  const named = /^sep=(.)\r?\n/i.exec(text);
  if (named) {
    const { rows } = split(text.slice(named[0].length), named[1]);
    for (const row of rows) STARTS.set(row, STARTS.get(row)! + 1);
    return rows;
  }
  let best: string[][] = [], score = -1;
  for (const separator of [",", ";", "\t", "|"]) {
    let { rows, open } = split(text, separator);
    // One stray quotation mark would swallow the rest of the file.
    if (open) ({ rows, open } = split(text, separator, false));
    const widths = new Map<number, number>();
    for (const row of rows.slice(0, 200)) if (row.length > 1) widths.set(row.length, (widths.get(row.length) ?? 0) + 1);
    const even = Math.max(0, ...[...widths].map(([width, count]) => count * (width - 1)));
    if (even > score) { best = separator === "," ? rejoined(rows) : rows; score = even; }
  }
  return best;
}

/** Tables with more cells in a row than the header has names, where the reason isn't clear. */
const RAGGED = new WeakSet<readonly string[][]>();
/** Single rows like that. Their cells may not be under the right name, so nothing is read from them. */
const SPLIT = new WeakSet<readonly string[]>();
/** Puts "3,50" and "1,250.00" back together where a file separated by commas also writes its numbers with them, without quotation marks. */
function rejoined(rows: string[][]): string[][] {
  const first = rows.findIndex(row => row.some(cell => dateParts(cell))), joined = new Map<string[], string[]>();
  let heads = rows.flatMap((row, i) => namesColumns(row) ? [i] : []);
  if (!heads.length && first > 0) heads = [first - 1];
  for (const [at, head] of heads.entries()) {
    const header = rows[head], lines = rows.slice(head + 1, heads[at + 1]).filter(row => row.some(cell => dateParts(cell)));
    if (header.length < 3) continue;
    const extra = (row: readonly string[]) => row.findLastIndex(Boolean) + 1 - header.length;
    const priced = header.map((name, i) => MONEY.some(pattern => pattern.test(matchText(name))) ? i : -1).filter(i => i >= 0);
    // A comma in a description moves the amounts along, and what is in their place may look like one.
    const moved = (row: readonly string[]) => (extra(row) > 0 || priced.some(i => !isBlank(row[i]) && !isMoney(row[i])))
      && row.slice(header.length).some((_, by) => priced.some(i => isMoney(row[i + by + 1] ?? "")) && priced.every(i => isBlank(row[i + by + 1]) || isMoney(row[i + by + 1])));
    const over = lines.filter(row => extra(row) > 0).map(row => ({ row, ways: joinings(row, extra(row), priced) }));
    // Where every line is longer and some can't be joined, the header may leave out a column instead.
    const short = over.length === lines.length && over.some(({ ways }) => !ways.length);
    for (const { row, ways } of over) {
      if (ways.length === 1 && !short) { joined.set(row, ways[0]); STARTS.set(ways[0], STARTS.get(row)!); }
      else if (ways.length || (!short && moved(row))) SPLIT.add(row);
    }
    // Empty cells at the end hide that a line is longer.
    if (!lines.every(moved)) for (const row of lines) if (extra(row) <= 0 && moved(row)) SPLIT.add(row);
    if (lines.some(row => SPLIT.has(row)) && (short || lines.every(row => SPLIT.has(row)))) RAGGED.add(rows);
  }
  if (!joined.size) return rows;
  const whole = rows.map(row => joined.get(row) ?? row);
  if (RAGGED.has(rows)) RAGGED.add(whole);
  return whole;
}
/** A number cut into cells at its commas, put together again. */
const REJOINED = /^[^\d.,]{0,4}(\d{1,3}(\.?\d{3})*,\d{2}|[1-9]\d{0,2}(,\d{3})+(\.\d+)?)[^\d.,]{0,4}$/;
/** Every way to put cells together, `extra` fewer in all, so that each number ends up in a column of amounts. */
function joinings(row: readonly string[], extra: number, priced: readonly number[]): string[][] {
  const found: string[][] = [];
  const walk = (from: number, done: string[], left: number) => {
    if (!left) {
      const whole = [...done, ...row.slice(from)];
      // What is left of a number that was cut, such as "000", isn't an amount.
      if (!priced.some(i => /^0\d/.test(whole[i] ?? ""))) found.push(whole);
      return;
    }
    for (let i = from; i + 1 < row.length; i++) {
      if (!priced.includes(done.length + i - from)) continue;
      for (let more = 1; more <= left && i + more < row.length; more++) {
        const number = row.slice(i, i + more + 1).join(",");
        if (REJOINED.test(number)) walk(i + more + 1, [...done, ...row.slice(from, i), number], left - more);
      }
    }
  };
  walk(0, [], extra);
  return found;
}

/* ---------- Reading one cell ---------- */

export type Decimal = "." | ",";
export type DateOrder = "ymd" | "dmy" | "mdy";

/** A number as banks write it: "1,234.56", "1.234,56-", "(12.30)", "−12", "1,234円", "12.30 CR", "45,00 D". A yen sign can arrive as a backslash. */
export function parseMoney(text: string, decimal: Decimal): number | null {
  const bare = (value: string) => value.replace(/\p{Lu}{0,2}\p{Sc}|円|元|원|\\(?=\d)/gu, "").replace(/^\p{Script=Latin}{2,3}\.?(?=[-−–+.\d])|((?<=\d)[-−–]?\p{Script=Latin}{2,3}\.?|(?<=\d)[CDHS])$/gu, end => /^[-−–]/.test(end) ? end[0] : "");
  let body = bare(text.normalize("NFKC").replace(/[\s'’]/g, ""));
  let negative = false;
  if (/^\(.*\)$/.test(body)) { negative = true; body = body.slice(1, -1); }
  if (/^[-−–▲△]/.test(body)) { negative = !negative; body = body.slice(1); } else if (/[-−–]$/.test(body)) { negative = !negative; body = body.slice(0, -1); }
  body = bare(body.replace(/^\+/, ""));
  const thousands = decimal === "." ? "," : ".", [whole, ...rest] = body.split(decimal);
  // A mark that doesn't stand between thousands isn't one, so the number was written another way.
  if (whole.includes(thousands) && !GROUPED.test(whole.replaceAll(thousands, ","))) return null;
  const plain = [whole.replaceAll(thousands, ""), ...rest].join(".");
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(plain)) return null;
  const value = Math.round(Number(plain) * 1000) / 1000;
  return negative && value ? -value : value;
}

/** Thousands between commas. In India the groups after the first have two digits. */
const GROUPED = /^\d{1,3}(,\d{3})+$|^\d{1,2}(,\d{2})+,\d{3}$/;

/** Whether a column writes decimals with a comma. Any one clear value settles it for all of them. `digits` is how many decimals the currency has. */
export function detectDecimal(values: readonly string[], digits = 2): Decimal {
  let comma = 0, point = 0;
  for (const value of values) {
    const text = value.normalize("NFKC").replace(/^[^\p{L}\d]*\p{L}+\.?|\p{L}+\.?\s*$/gu, "").replace(/[^\d.,]/g, "");
    const last = Math.max(text.lastIndexOf("."), text.lastIndexOf(","));
    if (last < 0) continue;
    const mark = text[last], after = text.length - last - 1;
    const both = text.includes(".") && text.includes(",");
    // Three digits after the mark make it a thousand, except in "0.750" or "1234.500", or where the currency has three decimals.
    const three = after === 3 && digits < 3 && /^[1-9]\d{0,2}$/.test(text.slice(0, last));
    if (!both && (three || text.indexOf(mark) !== last)) { if (mark === ".") comma++; else point++; continue; }
    if (mark === ",") comma += 10; else point += 10;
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
  // Bills on the 1st and 2nd of each month look like a few days of two months when read the other way round.
  const steady = loose.length > 1 && [0, 1].some(at => { const { size } = new Set(loose.map(({ parts }) => (parts as { loose: number[] }).loose[at])); return size === 1 || size * 3 <= loose.length; });
  return { order: first.order, sure: second.bad > first.bad || second.future > first.future || (!steady && second.span > first.span * 3 + 40) };
}

/* ---------- Which column is which ---------- */

/** Column positions, or -1 when the file has none. `header` is the row that names them, or -1. */
export type Columns = { header: number; date: number; merchant: number; amount: number; debit: number; credit: number; currency: number; direction: number; balance: number };
type Role = Exclude<keyof Columns, "header">;
export const NO_COLUMNS: Columns = { header: -1, date: -1, merchant: -1, amount: -1, debit: -1, credit: -1, currency: -1, direction: -1, balance: -1 };

/** Header words by role, most telling first. Compared without spaces, accents or punctuation. */
const HEADERS: Record<Role, RegExp[]> = {
  date: [/^(transactiondate|dateoftransaction|purchasedate|利用日|ご利用日|取引日|お取引日|交易日期|交易时间|交易日|거래일자?|거래일시)$/, /^(date|datum|buchungstag|buchungsdatum|fecha|data|dato|日付|年月日|日期|날짜|bookingdate|starteddate)$/, /date|datum|buchungstag|fecha|^data|bokforing|transaktionsdag|日付|利用日|取引日|日期|날짜|거래일/],
  merchant: [/^(merchant|merchantname|payee|description|transactiondescription|利用店名|ご利用店名|ご利用先|利用先|店名|加盟店名?|取引先|摘要内容|交易对方|商户名称?|对方户名|beschreibung|empfanger|beguenstigterzahlungspflichtiger|交易备注|附言|namezahlungsbeteiligter|naamomschrijving)$/, /description|merchant|payee|counterparty|narrative|particulars|transactiondetails|buchungstext|empfanger|auftraggeber|verwendungszweck|libelle|concepto|descripcion|descricao|descrizione|omschrijving|利用店名|利用先|お取扱内容|内容|摘要|商品|对方|描述|적요|내용|가맹점/, /^(name|details?|memo|reference|备注|text)$/],
  amount: [/^(amount|transactionamount|total|ご?利用額|ご?請求額|betrag|montant|importe|importo|bedrag|valor|value|belob|belopp|kwota|金額|金额|利用金額|ご利用金額|お支払金額|金额元|交易金额|거래금액|금액)$/, /入出金|amount|betrag|montant|importe|importo|bedrag|belob|belopp|kwota|umsatz|金額|金额|금액/],
  debit: [/^(debit|debits|debitamount|debito|debitos|debet|withdrawals?|withdrawalamount|moneyout|paidout|spent|outflow|soll|belastung|lastschrift|ausgaben?|cargos?|debe|retiros?|dare|addebiti?|uscite|uttag|saidas?|fundsout|ut|belout|belopput|utfrakonto|提出|出金|出金額|お引出し|お引き出し|引出|お支払金額|支払金額|お支払い金額|支払い金額|支出|支出金额|借方|借方金额|借方金額|出金金額|출금|출금액|지급금액|찾으신금액)$/, /withdraw|debit|paidout|moneyout|出金|引出|引き出|払出|支払|支出|출금/],
  credit: [/^(credit|credits|creditamount|credito|creditos|deposits?|depositamount|lodgements?|moneyin|paidin|received|inflow|haben|gutschrift|eingang|einnahmen?|abonos?|haber|depositos?|avere|accrediti?|entrate|entradas?|insattning|fundsin|inn?|beloinn|beloppin|innpakonto|入金|入金額|お預入れ|お預け入れ|預入|存入|收入|收入金额|贷方|贷方金额|貸方金額|입금|입금금액|입금액|맡기신금액)$/, /deposit|credit|paidin|moneyin|入金|預入|預け|預か|預り|受入|存入|收入|입금/],
  currency: [/^((account|billing|billed|posted|card|statement)currency|currency|currencycode|wahrung|waehrung|devise|divisa|moneda|moeda|valuta|valutakod|valuutta|munt|waluta|通貨|币种|幣別|통화)$/, /^(transaction|purchase)currency$|^交易币种$/],
  direction: [/^(收支|收支类型|借贷标志|借贷|dbcr|crdb|drcr|crdr|dk|dc|cd|debitcredit|creditdebit|creditdebitindicator|debetkredit|sollhaben|afbij|入払区分|入出金区分|direction|sign|transactiontype|type|typ|tipo|art|구분|거래구분|details)$/],
  balance: [/balance|runningbal|saldo|solde|kontostand|残高|余额|餘額|잔액|^現在.*高$/],
};
/** Names of columns that hold an amount or a balance. */
const MONEY = [...HEADERS.amount, ...HEADERS.debit, ...HEADERS.credit, ...HEADERS.balance];
/** One column of both, such as "入出金" or "Debit/Credit". It isn't money out even though those words are in its name. */
const holdsBoth = (cell: string) => /入出金|出入金|moneyinout|moneyoutin|inflowoutflow/.test(cell) || (HEADERS.debit.some(p => p.test(cell)) && HEADERS.credit.some(p => p.test(cell)));
/** Account and card numbers, a number of instalments or a month of payment can all be read as money. "Debit Account" and 支払回数 aren't amounts. */
const namesNumber = (cell: string) => /account(?!.*(amount|balance))|iban|^konto(nummer|nr)?$|番号|番號|编号|編號|单号|單號|账号|帳號|번호|回数|回數|方法|区分|月$|月分$|カード|(card|number|reference|ref|receipt|id|no|nr|num|code)$/.test(cell) && !/amount|金額|金额/.test(cell);
/** A charge or a foreign amount beside what the line cost, and the amount that was charged in the end. */
const FOREIGN = /foreign|original|^utl|utland|fremd|extranjer|etranger|buitenland|ester[ao]$|現地|外貨|外币|外幣|외화/;
const FEE = /fee|charge|commission|exchangerate|gebuhr|手数料|手续费|手續費|수수료/, ASIDE = new RegExp(`${FEE.source}|${FOREIGN.source}`);
/** `BILLED` is an amount that may have been converted. A total or a net amount is in the same currency as the others. */
const BILLED = /billing|billed|settle|posted|home|入账|入帳|记账|記帳|結算|结算/, FINAL = new RegExp(`${BILLED.source}|local|total|net`);
const isMoney = (cell: string) => parseMoney(cell, ".") !== null || parseMoney(cell, ",") !== null;
/** Also a currency nobody here knows, which is better named than taken for the statement's own. */
const isCurrency = (cell: string) => /^[\p{L}\p{M}\p{Sc}][\p{L}\p{M}\p{Sc} .()-]{0,29}$/u.test(cell) && !dateParts(cell);
const CODES = new Set(Intl.supportedValuesOf("currency"));
/** Some files write a dash where there is nothing. */
const isBlank = (cell: string | undefined) => !cell || /^[-–—−]+$/.test(cell);
const dated = <Row extends readonly string[]>(table: readonly Row[]) => table.filter(row => row.some(cell => dateParts(cell)));
const NAMING = new WeakMap<readonly string[], boolean>();
/** Whether a row names the columns of a table, with one for the date and one for an amount. */
function namesColumns(row: readonly string[]) {
  let names = NAMING.get(row);
  if (names === undefined) {
    const cells = row.some(cell => dateParts(cell)) ? [] : row.map(cell => cell.length <= 40 ? matchText(cell) : "");
    const date = cells.findIndex(cell => HEADERS.date.some(pattern => pattern.test(cell)));
    NAMING.set(row, names = date >= 0 && cells.some((cell, i) => i !== date && MONEY.some(pattern => pattern.test(cell))));
  }
  return names;
}
/** The dated rows under a header, up to the next one that names other columns. */
function under(table: readonly string[][], header: number) {
  const end = table.findIndex((row, i) => i > header && namesColumns(row) && row.join() !== table[header].join());
  return dated(table.slice(header + 1, end < 0 ? undefined : end)).slice(0, 200);
}

/** Whether a column holds what its name says. "Valuta" is a date in one country and a currency in another. */
function fits(role: Role, index: number, rows: readonly string[][]) {
  const cells = rows.map(row => row[index] ?? "").filter(cell => role === "direction" ? cell : !isBlank(cell));
  const mostly = (test: (cell: string) => boolean) => cells.filter(test).length >= cells.length * 0.7;
  if (!cells.length) return role !== "date" || !rows.length;
  switch (role) {
    case "date": return mostly(cell => Boolean(dateParts(cell)));
    case "currency": return mostly(isCurrency);
    // Many files have a type that says how something was paid. Only one that says which way money went counts.
    case "direction": { const words = waysIn(rows, index); return words.filter(({ word, way }) => word && way).length >= cells.length * 0.5; }
    case "merchant": return !mostly(cell => isMoney(cell) || Boolean(dateParts(cell)));
    default: return mostly(cell => isMoney(cell) && !dateParts(cell));
  }
}

const MONEY_ROLES = new Set<Role>(["amount", "debit", "credit"]);
function rolesOf(row: readonly string[], below: readonly string[][]): Partial<Record<Role, number>> {
  const cells = row.map(cell => matchText(cell));
  const roles: Partial<Record<Role, number>> = {};
  const taken = new Set<number>();
  for (let level = 0; level < 3; level++) {
    for (const role of ["balance", "date", "debit", "credit", "amount", "merchant", "currency", "direction"] as Role[]) {
      const pattern = HEADERS[role][level];
      if (!pattern || roles[role] !== undefined) continue;
      const index = cells.findIndex((cell, i) => cell && !taken.has(i) && cell.length <= 40 && pattern.test(cell)
        && (role === "balance" || !HEADERS.balance[0].test(cell)) && !((role === "debit" || role === "credit") && holdsBoth(cell)) && !(MONEY_ROLES.has(role) && namesNumber(cell)) && fits(role, i, below));
      if (index >= 0) { roles[role] = index; taken.add(index); }
    }
  }
  const spare = (i: number) => !taken.has(i) && fits("amount", i, below) && below.some(row => !isBlank(row[i]));
  if (roles.amount === undefined && roles.debit === undefined && roles.credit === undefined) {
    const both = cells.findIndex((cell, i) => holdsBoth(cell) && spare(i));
    if (both >= 0) roles.amount = both;
  } else if (roles.amount !== undefined) {
    const amount = roles.amount;
    // Several columns named as amounts that say different things: what was charged in the end counts, and otherwise the plain name does.
    const rivals = cells.map((_, i) => i).filter(i => i === amount || (HEADERS.amount.some(p => p.test(cells[i])) && spare(i) && below.some(row => row[i] && row[amount] && row[i] !== row[amount])));
    const real = rivals.filter(i => !ASIDE.test(cells[i])), final = real.filter(i => FINAL.test(cells[i]));
    const plain = HEADERS.amount[0].test(cells[amount]);
    if (rivals.length > 1) {
      // Two columns with one name differ in the currency named beside them.
      const twins = real.filter(i => cells[i] === cells[amount]), billed = [-1, 1].map(step => twins.filter(i => /currency|币种|通貨/.test(cells[i + step] ?? "") && FINAL.test(cells[i + step]))).find(list => list.length) ?? [];
      if (real.length === 1) roles.amount = real[0];
      else if (twins.length > 1 && !final.length) { if (billed.length === 1) roles.amount = billed[0]; else delete roles.amount; }
      // "Local amount" beside a plain "Amount" is what the shop charged in its own currency.
      else if (plain && !final.some(i => !/local/.test(cells[i]))) roles.amount = amount;
      else if (final.length === 1) roles.amount = final[0];
      else delete roles.amount;
    }
  }
  roles.currency = currencyOf(roles, cells, below);
  if (roles.currency === undefined) delete roles.currency;
  return roles;
}

/** What a heading says besides that it is an amount or a currency, such as "transaction" in "Transaction Currency". */
const about = (name: string) => name.replace(/currency(code)?|s?wa?ehrung|s?wahrung|devise|divisa|moneda|moeda|valuta(kod)?|币种|幣別|通貨|통화|amount|s?betrag|montant|importe|importo|bedrag|belopp|belob|金額|金额|금액/g, "");
/**
 * The column with each line's currency, by name or because it holds nothing but codes. What a purchase
 * cost abroad has a currency of its own, which isn't the one that was charged.
 */
function currencyOf(roles: Partial<Record<Role, number>>, cells: readonly string[], below: readonly string[][]): number | undefined {
  const { amount, debit, credit } = roles, other = Object.entries(roles).filter(([role]) => role !== "currency").map(([, i]) => i);
  const own = debit !== undefined && credit !== undefined ? [debit, credit] : [amount ?? debit ?? credit].filter(i => i !== undefined);
  // A heading such as "SGD Amount" has the last word.
  if (own.some(i => headingCode(cells[i].toUpperCase(), true))) return undefined;
  const codes = cells.map((_, i) => i).filter(i => !other.includes(i) && !cells[i].includes("country") && below.length && below.filter(row => codeNamed(row[i])).length >= below.length * 0.9);
  const named = [...new Set([roles.currency, ...codes])].filter((i): i is number => i !== undefined);
  const figures = (cell: string | undefined) => (cell ?? "").replace(/\D/g, "");
  // The other amounts on a line. One may have its currency in a column named like it, as "Local currency" is beside "Local amount".
  const others = !own.length ? [] : cells.map((_, i) => i).filter(i => !own.includes(i) && i !== roles.balance && (FOREIGN.test(cells[i]) || HEADERS.amount.some(p => p.test(cells[i]))) && !FEE.test(cells[i]) && !namesNumber(cells[i])
    && fits("amount", i, below) && below.some(row => isMoney(row[i] ?? "") && own.every(at => figures(row[at]) !== figures(row[i]))));
  const pair = (i: number, at: number) => about(cells[i]) !== "" && about(cells[i]) === about(cells[at]);
  const left = named.filter(i => !others.some(at => pair(i, at))), local = own.some(i => cells[i].includes("local"));
  const final = left.find(i => FINAL.test(cells[i]) && (local || !cells[i].includes("local")));
  const beside = (i: number, list: readonly number[]) => list.some(at => Math.abs(i - at) === 1);
  // Beside an amount that was converted, a plain "Currency" is the other one's, unless only this one stands next to it.
  const open = others.filter(at => !named.some(i => pair(i, at)) && (FOREIGN.test(cells[at]) || own.some(i => BILLED.test(cells[i]))));
  if (open.length) return final ?? left.find(i => beside(i, own) && !beside(i, open));
  return final ?? left.find(i => beside(i, own) && codes.length > 1) ?? left[0];
}
/** The column with the currency of the amounts in `columns`, or -1. */
export function currencyColumn(table: readonly string[][], { header, ...columns }: Columns): number {
  if (header < 0) return columns.currency;
  const cells = table[header].map(cell => matchText(cell)), below = under(table, header), roles: Partial<Record<Role, number>> = {};
  for (const [role, i] of Object.entries(columns) as [Role, number][]) if (role !== "currency" && i >= 0) roles[role] = i;
  for (const pattern of HEADERS.currency) {
    const index = cells.findIndex((cell, i) => pattern.test(cell) && !Object.values(roles).includes(i) && fits("currency", i, below));
    if (index >= 0) { roles.currency = index; break; }
  }
  return currencyOf(roles, cells, below) ?? -1;
}
const NAMES = new Map<string, string>();
/** What files write besides a currency's code and its full name. */
const ALSO = { CNY: "RMB CNH 人民币 人民幣", USD: "美金 ドル USドル", JPY: "円 日圆 日币 日幣", HKD: "港币", TWD: "NTD 台币 台幣 新臺幣", GBP: "ポンド", KRW: "韩币 ウォン", AUD: "澳元 豪ドル", CAD: "加元", SGD: "新币", NZD: "NZドル" };
/** The currency a cell holds the code or the name of, such as "USD", "美元" or "米ドル". */
function codeNamed(cell: string | undefined): string | null {
  const code = (cell ?? "").normalize("NFKC").trim().toUpperCase();
  if (!code || CODES.has(code)) return code || null;
  if (!NAMES.size) {
    for (const locale of ["en", "zh-CN", "zh-TW", "ja", "ko"]) { const names = new Intl.DisplayNames(locale, { type: "currency" }); for (const known of CODES) NAMES.set(matchText(names.of(known)), known); }
    for (const [known, names] of Object.entries(ALSO)) for (const name of names.split(" ")) NAMES.set(matchText(name), known);
  }
  const name = matchText(cell);
  return NAMES.get(name) ?? NAMES.get(name.replace(/s$/, "")) ?? null;
}
/** The currency code in a heading, such as "Amount (EUR)". With `packed`, one that `matchText` has been over. */
function headingCode(heading: string, packed = false) {
  const code = packed ? /^([A-Z]{3})(?:AMOUNT|BETRAG|IMPORTE|MONTANT)$|^(?:AMOUNT|TRANSACTIONAMOUNT|BETRAG|IMPORTE|MONTANT)(?:IN)?([A-Z]{3})$/.exec(heading)?.slice(1).find(Boolean) : /(?:^|[^A-Za-z])([A-Z]{3})(?![A-Za-z])/.exec(heading)?.[1];
  return code && CODES.has(code) ? code : null;
}

/**
 * Works out the columns from the header row, and from what the cells look like where names don't settle it.
 * The amount stays unset when more than one column could be it, so that the page asks instead of guessing.
 */
export function detectColumns(table: readonly string[][]): Columns | null {
  let header = -1, roles: Partial<Record<Role, number>> = {}, most = 0;
  for (const [index, row] of table.slice(0, 60).entries()) {
    // Data rows have dates in them, and header rows don't.
    if (row.some(cell => dateParts(cell))) continue;
    const found = rolesOf(row, under(table, index));
    const named = Object.keys(found).length, priced = (found.amount ?? found.debit ?? found.credit) !== undefined;
    if (found.date === undefined || named < 2 || named + (priced ? 10 : 0) <= most) continue;
    most = named + (priced ? 10 : 0);
    header = index; roles = found;
  }
  if (header < 0) {
    // Names nobody knows still tell the columns apart, and an empty one beside an amount means something.
    const above = table.findIndex(row => row.some(cell => dateParts(cell))) - 1, names = table[above] ?? [];
    if (names.length > 2 && names.length >= table[above + 1].length - 1 && names.every(name => /\p{L}/u.test(name) && !isMoney(name))) { header = above; roles = rolesOf(names, under(table, header)); }
  }
  const rows = header < 0 ? dated(table).slice(0, 200) : under(table, header);
  const looks = lookAt(rows);
  const date = roles.date ?? looks.find(c => c.dates > 0.7)?.i;
  if (date === undefined) return null;
  const columns: Columns = { ...NO_COLUMNS, ...roles, header, date };
  // Two money columns only make sense as a pair. Otherwise use the plain amount.
  if (columns.debit >= 0 && columns.credit >= 0) columns.amount = -1;
  else if (columns.amount >= 0) { columns.debit = -1; columns.credit = -1; }
  const taken = [columns.date, columns.merchant, columns.currency, columns.direction, columns.balance];
  const names = header < 0 ? [] : table[header].map(name => matchText(name));
  const priced = looks.filter(c => c.money > 0 && c.dates < 0.3 && !taken.includes(c.i) && !(names[c.i] && namesNumber(names[c.i])));
  const one = [columns.amount, columns.debit, columns.credit].find(i => i >= 0);
  const paired = columns.debit >= 0 && columns.credit >= 0;
  if (one === undefined) {
    const found = moneyByContent(rows, priced, columns, table);
    if (!priced.length) return header < 0 ? null : columns;
    // Beside an empty column whose name isn't known either, the filled one may be money received.
    const lone = found.amount !== undefined && names[found.amount] && [found.amount - 1, found.amount + 1].some(i => names[i] && !Object.values(roles).includes(i) && rows.every(row => isBlank(row[i])));
    if (!lone) Object.assign(columns, found);
  } else if (!paired && priced.some(c => c.i !== one && (isOtherHalf(rows, one, c.i) || (columns.amount < 0 && c.money > 0.7 && c.distinct > 1 && !ASIDE.test(names[c.i] ?? "") && !HEADERS.balance[0].test(names[c.i] ?? ""))))) {
    // Another column has an amount where this one has none, or one of its own on each line, so this one is only half of the story.
    Object.assign(columns, { amount: -1, debit: -1, credit: -1 });
  }
  if (RAGGED.has(table)) Object.assign(columns, { amount: -1, debit: -1, credit: -1 });
  columns.currency = header >= 0 ? currencyColumn(table, columns) : looks.find(c => !Object.values(columns).slice(1).includes(c.i) && rows.length > 1 && rows.filter(row => codeNamed(row[c.i])).length >= rows.length * 0.9)?.i ?? -1;
  if (columns.direction < 0) columns.direction = looks.find(c => !Object.values(columns).slice(1).includes(c.i) && tellsDirection(waysIn(rows, c.i)))?.i ?? -1;
  if (columns.merchant < 0) {
    const used = Object.entries(columns).filter(([role, i]) => role !== "header" && i >= 0).map(([, i]) => i);
    const weight = (c: Look) => c.distinct * Math.min(c.length, 20);
    // The time of day, a reference and an account number aren't what the money went on.
    const wordy = (c: Look) => { const cells = rows.map(row => row[c.i] ?? "").filter(cell => !isBlank(cell)); return cells.filter(cell => /\p{L}/u.test(cell)).length >= cells.length * 0.5; };
    const free = looks.filter(c => !used.includes(c.i) && c.dates < 0.3 && c.money < 0.5 && c.length > 1), said = free.filter(wordy);
    columns.merchant = (said.length ? said : free).sort((a, b) => weight(b) - weight(a))[0]?.i ?? -1;
  }
  return columns;
}

/** Whether a column has the amounts that another one leaves blank, or fills with a zero. */
function isOtherHalf(rows: readonly string[][], known: number, other: number) {
  const value = (row: readonly string[], i: number) => parseMoney(row[i] ?? "", ".") ?? parseMoney(row[i] ?? "", ",");
  if (rows.some(row => isBlank(row[known]) && value(row, other))) return true;
  return rows.some(row => value(row, known) === 0 && value(row, other)) && !rows.some(row => value(row, known) && value(row, other));
}
/** A column, whatever its name, that says "in" on some lines and "out" on the others. */
const tellsDirection = (cells: ReturnType<typeof waysIn>) => cells.length > 1 && cells.every(({ way }) => way === "in" || way === "out") && new Set(cells.map(({ way }) => way)).size === 2;
/** What each line of a column says about the direction. A plus only appears beside a minus, and WeChat writes a slash for money that went neither way. */
function waysIn(rows: readonly (readonly string[])[], index: number) {
  const cells = rows.map(row => (row[index] ?? "").trim()), signs = cells.includes("+");
  return cells.map(cell => {
    const word = cell === "/" ? "不计收支" : signs && cell === "+" ? "in" : signs && isBlank(cell) && cell ? "out" : matchText(cell);
    return { word, way: wayOf(word, cell) };
  });
}

type Look = { i: number; dates: number; money: number; distinct: number; length: number };
function lookAt(rows: readonly string[][]): Look[] {
  const width = Math.max(0, ...rows.map(row => row.length));
  return Array.from({ length: width }, (_, i) => {
    const cells = rows.map(row => row[i] ?? "").filter(cell => !isBlank(cell));
    const share = (test: (cell: string) => boolean) => cells.filter(test).length / (rows.length || 1);
    const dates = share(cell => Boolean(dateParts(cell)));
    const words = cells.length && cells.filter(isMoney).length < cells.length * 0.9;
    return { i, dates, money: dates > 0.5 || words ? 0 : share(isMoney), distinct: new Set(cells).size, length: cells.reduce((sum, cell) => sum + cell.length, 0) / (cells.length || 1) };
  });
}

/** The money columns of a file that doesn't name them, or nothing when they could be read more than one way. */
function moneyByContent(rows: readonly string[][], priced: readonly Look[], { balance, date }: Columns, table: readonly string[][]): Partial<Columns> {
  const rising = isRising(rows.map(row => parseDate(row[date] ?? "", detectDateOrder(table.map(line => line[date] ?? ""), "9999-12-31").order)));
  const text = (i: number) => rows.map(row => row[i] ?? "");
  const decimal = detectDecimal(priced.flatMap(c => text(c.i).filter(Boolean)));
  const values = (i: number) => text(i).map(cell => parseMoney(cell, decimal));
  // A column that says the same on every line, such as an account number, isn't what each line cost.
  const varied = priced.filter(c => c.distinct > 1 || text(c.i).some(cell => /[-−.,(]/.test(cell)));
  const full = (varied.length ? varied : priced).filter(c => c.money > 0.7).filter((c, at, all) => all.findIndex(o => text(o.i).join("|") === text(c.i).join("|")) === at);
  // Money out and money in, each empty where the other isn't. The balance tells them apart.
  const half = priced.filter(c => c.money > 0 && (c.money < 1 || values(c.i).some(value => value === 0)));
  for (const [at, a] of half.entries()) for (const b of half.slice(at + 1)) {
    const left = values(a.i), right = values(b.i);
    if (!left.every((value, i) => Boolean(value) !== Boolean(right[i]))) continue;
    for (const c of balance >= 0 ? [balance] : full.map(x => x.i)) {
      const moved = changes(left.map((value, i) => value || right[i]), values(c), rising);
      const falls = (side: (number | null)[]) => moved!.filter((change, i) => change !== null && side[i] && change < 0).length;
      if (!moved || falls(left) === falls(right)) continue;
      const [down, up] = falls(left) > falls(right) ? [a.i, b.i] : [b.i, a.i];
      // An account goes down when money is spent, and what is owed on a card goes up. A payment received or a salary tells which it is, and otherwise the longer side does.
      const says = (i: number, test: (text: Said) => boolean) => rows.some(row => parseMoney(row[i] ?? "", decimal) && (test(said(row.join(" "))) || row.some(cell => test(said(cell)))));
      const count = (i: number) => values(i).filter(Boolean).length;
      if (says(down, thanks) && !says(up, INCOME)) return { debit: up, credit: down, balance: c };
      return says(down, thanks) || (!says(up, INCOME) && count(up) > count(down)) ? {} : { debit: down, credit: up, balance: c };
    }
    return {};
  }
  const balances = balance >= 0 ? [balance] : full.map(c => c.i);
  const found = balances.flatMap(b => full.filter(c => c.i !== b && changes(values(c.i), values(b), rising)).map(c => ({ amount: c.i, balance: b })));
  if (found.length === 1) return found[0];
  return full.length === 1 && half.length < 2 ? { amount: full[0].i } : {};
}

/** Whether the oldest line comes first, or null when the dates don't say. */
function isRising(dates: readonly (string | null)[]): boolean | null {
  const known = dates.filter(Boolean) as string[], first = known[0], last = known.at(-1);
  return !first || !last || first === last ? null : first < last;
}
/**
 * How the balance moved on each line, when it moves by the amounts from line to line. Otherwise null.
 * `rising` is whether the oldest line comes first, which tells a balance after each line from one before it.
 */
function changes(amounts: readonly (number | null)[], balances: readonly (number | null)[], rising: boolean | null): (number | null)[] | null {
  for (const step of [-1, 1]) {
    const moved = amounts.map((amount, i) => {
      const now = balances[i], before = balances[i + step];
      if (!amount || now === null || before === null || before === undefined) return null;
      const change = Math.round((now - before) * 1000) / 1000;
      return Math.abs(change) === Math.abs(amount) ? change : 0;
    });
    const known = moved.filter(change => change !== null);
    if (known.length && known.filter(Boolean).length >= known.length * 0.8) return moved.map(change => change ? change * (rising === null || rising === (step < 0) ? 1 : -1) : null);
  }
  return null;
}

/* ---------- From rows to entries ---------- */

export type Reading = {
  order: DateOrder; decimal: Decimal;
  /** Which sign a purchase has when there is one amount column. */
  spending: "negative" | "positive";
  /** Money coming in is income in a bank account and money back on a card. */
  account: "bank" | "card";
};
/** What the file leaves open. Each has to be answered before a line can be saved. */
export type Doubt = "date" | "merchant" | "amount" | "order" | "spending" | "account";
/** `back` is money that came in. `unsure` is a line the file doesn't give a direction for. */
export type StatementRow = { line: number; date: string; merchant: string; amount: number; kind: EntryKind; currency: string | null; back: boolean; unsure?: true };
/** `cells` is a line that a comma cut into more cells than there are columns, `table` one in a second table with other columns, and `currency` one in a currency that isn't known. */
export type StatementSkip = { line: number; reason: "date" | "amount" | "state" | "balance" | "cells" | "table" | "currency"; text: string };

/** What a line says, with its words apart, and run together for languages that don't separate them. */
type Said = { apart: string; packed: string };
const LETTERS: Record<string, string> = { ß: "ss", ø: "o", ł: "l", æ: "ae", œ: "oe" };
function said(text: string): Said {
  // Banks write the long vowel in ラクテンカ－ド as a hyphen.
  const plain = text.normalize("NFKC").replace(/(?<=[ァ-ヺー])[-‐−](?=[ァ-ヺ\s]|$)/g, "ー");
  const apart = plain.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[ßøłæœ]/g, letter => LETTERS[letter])
    .replace(/[^\p{L}\p{N}]+/gu, " ").replace(/(?<=\p{L})(?=\p{N})|(?<=\p{N})(?=\p{L})/gu, " ").trim();
  return { apart: ` ${apart} `, packed: matchText(plain) };
}
/**
 * Looks for any of these phrases. Latin ones have to be whole words, because "lohn" is also in Iserlohn, where a `*` stands for
 * more letters and a space may be missing. The others are found anywhere, compared the way `matchText` writes them.
 */
function lexicon(...phrases: string[]) {
  const run = phrases.filter(phrase => /[\u3000-\u9fff\uac00-\ud7af]/.test(phrase)), words = phrases.filter(phrase => !run.includes(phrase));
  const packed = run.length ? new RegExp(run.map(matchText).join("|")) : null;
  const apart = words.length ? new RegExp(` (?:${words.map(phrase => phrase.replaceAll(" ", " ?").replaceAll("*", "\\p{L}*")).join("|")})(?= )`, "u") : null;
  return (text: Said) => Boolean(apart?.test(text.apart) || packed?.test(text.packed));
}

const OUT = /^(d|dr|db|dbit|debit|debito|debet|debe|dare|withdrawal|withdrawals|s|soll|belastung|af|ut|uttag|out|outgoing|expense|cargo|gasto|uscita|addebito|sortie|saida|transferout|paidout|moneyout|sent|fee|charge|cashwithdrawal|支出|借|出金|出|출금|지급|sale|purchase)$/;
/** Words that say the money was earned or paid in, where "credit" may as well be a refund. */
const EARNED = /^(h|haben|haber|avere|bij|income|incoming|ingreso|receipt|deposit|insattning|lodgement|abono|entrata|entree|entrada|transferin|paidin|moneyin|interest|interestearned|이자|收入|入金|입금)$/;
const IN = /^(c|cr|crdt|credit|credito|kredit|k|gutschrift|accredito|in|inn|received|贷|貸|入|return|refund)$/;
const GONE = lexicon("purchase", "sale", "debit", "withdrawal", "paid out", "money out", "charge", "fee", "sent"), CAME = lexicon("credit", "deposit", "paid in", "money in", "received", "refund", "return", "reversal", "cashback");
/** Whether a type of transaction names the way the money went. `cell` is the word as the file writes it. */
function wayOf(word: string, cell = word): "out" | "in" | "payment" | "neither" | null {
  if (OUT.test(word)) return "out";
  if (EARNED.test(word) || IN.test(word)) return "in";
  if (word === "payment") return "payment";
  if (/不计收支/.test(word)) return "neither";
  // "Bank credit" and "Visa purchase". A debit card can also be refunded, and a credit card used.
  const text = said(cell.replace(/_/g, " ").replace(/\b(debit|credit)[ -]card\b/gi, "card")), gone = GONE(text), came = CAME(text);
  return gone === came ? null : gone ? "out" : "in";
}
/** Money that was earned. A pension can also be paid into, so it says nothing about which way the money went. */
const INCOME = lexicon("salary", "salaries", "payroll", "wages?", "direct dep(osit)?", "gehalt*", "lohn", "(monats|arbeits)lohn", "lohnzahlung", "salaires?", "(?<!cuenta )nominas?", "stipendio", "salarios?", "salaris", "wynagrodzenie",
  "dividend*", "credit interest", "給与", "給料", "賞与", "ボーナス", "工资", "薪资", "薪資", "代发", "급여", "월급");
const PENSION = lexicon("pension*", "rente", "年金", "연금");
const REFUND = lexicon("refund*", "reversal", "reversed", "*erstattung*", "ruckzahlung*", "retouren?", "*storno*", "stornierung", "remboursement*", "annulation", "reembolso", "devolucion", "devolucao", "estorno", "anulacion", "rimborso", "zwrot",
  "terugbetaling", "retour ?pin", "charge ?backs?", "merchandise (credit|return)", "purchase return", "退款", "退货", "退貨", "返金", "返品", "払戻", "払い戻し", "取消", "撤销", "冲正", "환불", "취소", "반품");
/** "Return" is also in the names of shops, so it only counts at either end. */
const RETURN = /^ (returns?|retur|retour) | returns? $/;
const refunds = (text: Said) => REFUND(text) || RETURN.test(text.apart);
const LOAN = lexicon("remboursement (de )?(pret|emprunt|credit)", "loans?", "*darlehen*", "*kredit*", "prestamo", "hypothe*", "mortgage", "fees?", "charges?", "gebuhr*");
/** Income tax that comes back isn't money back from a shop, or from the council. */
const TAX = lexicon("(income|inland) (tax|revenue)", "hmrc", "irs", "*steuererstattung*", "(einkommen|lohn)steuer*", "finanzamt", "aeat", "agencia tributaria", "impots?", "dgfip", "irpef", "agenzia (delle )?entrate", "belastingdienst", "skatte(verket|etaten|styrelsen)", "urzad skarbowy", "国税", "還付金", "退税", "소득세", "국세");

/** The words a card uses for its own bill being paid, such as "ONLINE PAYMENT - THANK YOU". A name beside them means someone else paid. */
const THANKED = ["received", "thank", "thanks", "you", "thankyou", "dankend", "erhalten", "besten", "vielen", "dank", "merci", "gracias", "recibido", "ricevuto", "grazie", "ontvangen", "geincasseerd"];
const PAID = ["payment", "pymt", "pmt", "autopay", "directpay", "epay", "epayment", "bpay", "zahlung", "einzahlung", "zahlungseingang", "lastschrift", "einzug", "ausgleich", "abrechnung", "paiement", "prelevement", "reglement", "pago", "pagamento", "addebito", "betaling", "incasso"];
const BESIDE = ["online", "mobile", "web", "internet", "electronic", "automatic", "auto", "automatique", "direct", "debit", "full", "balance", "by", "from", "for", "your", "the", "bank", "transfer", "app", "checking", "chk", "savings", "account", "acct", "ref", "card", "credit",
  "fur", "ihre", "per", "kreditkartenkonto", "enregistre", "su", "por", "tarjeta", "c", "conto", "corrente", "in", "salvo", "buon", "fine", "vorig", "saldo", "u", "voor", "uw", "capital", "one", "barclaycard", "amex", "american", "express", "chase", "citi", "discover"];
const onlySays = (text: Said, ...needs: string[][]) => {
  const words = text.apart.trim().split(" ").filter(word => !/^\p{N}+$/u.test(word));
  return needs.every(need => words.some(word => need.includes(word))) && words.every(word => THANKED.includes(word) || PAID.includes(word) || BESIDE.includes(word));
};
const thanks = (text: Said) => onlySays(text, THANKED, [...PAID, "thank", "thankyou", "geincasseerd"]);
/** Its bill being paid, and nothing else. */
const billPaid = (text: Said) => thanks(text) || onlySays(text, PAID);
/** Words that may be its bill being paid, and in a bank account may be a customer paying. */
const RECEIVED = lexicon("autopay", "(automatic|online|mobile|web|internet|electronic|direct debit) (payment|pymt|pmt)", "pymt", "pmt", "payment received", "ご入金", "还款", "還款", "결제대금", "선결제");
const PAID_IN = lexicon(...PAID, "direct debit", "(transfer )?from (checking|chk|current|savings)", "お支払", "口座振替", "引落", "引き落とし", "入金", "还款", "還款", "결제대금", "선결제", "납부");
/** Lines only a bank account has when money went out. A purchase with a debit card is often written "CARD PAYMENT TO …". */
const FROM_BANK = lexicon("card (payment|purchase)", "debit card", "direct debit", "standing order", "withdrawal", "faster payment", "bill payment", "*lastschrift", "kartenzahlung", "口座振替", "振込", "デビットカード");
const DEPOSITS = /deposit|lodgement|moneyin|fundsin|insattning|einzahlung|入金|預入|預け|預か|預り|受入|存入|입금|맡기신/;
/** Ways to be paid that only a bank account has. */
const TO_BANK = lexicon("faster payment", "standing order", "振込");
const FROM_SOMEONE = lexicon("payments receipt", "received from", "(transfer|credit|deposit) from");
/** Of the words for money going out, the ones that can't be money coming in, or a card's bill being paid. */
const SPENT = lexicon("(?<!credit )card (payment|pymt|purchase) to", "debit card purchase", "purchase authorized", "cash withdrawal", "atm withdrawal", "kartenzahlung");

/** Moving money between accounts of one's own, or into a wallet. */
const OWN = lexicon("(to|from) (\\p{L}+ ){0,3}(savings|sav|chk|checking)", "savings (account|transfer)", "internal transfer", "own account", "between accounts", "pot transfer", "sparkonto", "tagesgeld*", "festgeld*", "umbuchung", "*eigenubertrag*",
  "livret", "epargne", "virement interne", "compte a compte", "cuentas propias", "entre cuentas", "traspaso interno", "cuenta (de )?ahorro", "giroconto", "conto (deposito|risparmio)", "spaarrekening", "(naar|van) spaar*", "eigen rekening", "poupanca", "entre contas",
  "przelew wlasny", "oszczednosci*", "sparekonto", "opsparing*", "貯蓄預金", "定期預金", "積立定期", "定期積金", "余额宝", "零钱通", "本人账户", "本人賬戶", "自己账户", "적금", "정기예금", "본인계좌", "페이충전", "페이머니충전");
/** Money put on a travel card or into a wallet. A car can also be charged. */
const CHARGED = new RegExp(`(${["Suica", "PASMO", "ICOCA", "TOICA", "manaca", "SUGOCA", "nimoca", "はやかけん", "PayPay", "ペイペイ", "nanaco", "ナナコ", "WAON", "ワオン", "Edy", "エディ", "楽天ペイ", "楽天キャッシュ", "メルペイ", "LINEPay", "auPAY", "d払い", "Kyash"].map(matchText).join("|")})(残高|オート|へ|に|の)*${matchText("チャージ")}`);
/** What the money earned, or what the bank took for it. */
const YIELD = lexicon("interests?", "zinsen", "interets?", "intereses", "interessi", "juros", "rente", "odsetki", "ranta", "renter", "fees?", "gebuhr*", "frais", "利息", "利子", "收益", "이자", "手数料", "手续费", "수수료");
const ownMove = (text: Said) => (OWN(text) || CHARGED.test(text.packed)) && !YIELD(text);
const TOP_UP = lexicon("top ?up*", "added to balance", "deposit to pp account");

/** Paying a credit card's bill from a bank account. Its purchases are on the card's statement, so this one isn't spending. */
const BILL = lexicon("payment", "pymt", "pmt", "autopay", "auto pay", "e ?pay", "e ?payment", "repayment", "bill", "direct debit", "dd", "lastschrift", "einzug", "*abrechnung", "ausgleich", "pago", "recibo", "liquidacion", "adeudo", "pagamento", "addebito",
  "paiement", "prelevement", "reglement", "incasso", "afrekening", "betaling", "transfer to", "支払", "引落", "引き落とし", "口座振替", "还款", "還款", "繳款", "扣款", "대금");
const CARD = lexicon("credit c(a?r)?d", "creditcard", "card repayment", "cc (payment|pymt|pmt|autopay|epay)", "amex", "american express", "barclay ?card", "capital one(?! (auto|cafe))", "mbna", "apple ?card",
  "(chase|citi|citibank|synchrony|wells fargo|us bank|bank of america|bofa|amazon|costco|target|tesco bank|john lewis|natwest|lloyds|halifax|santander|hsbc) card", "discover(?= (card|bank|financial|e ?payment|payment|pymt|dd|it) )",
  "(payment|pymt|pay)( to)?( my| your| the)? (visa|master ?card)(?= (card|ending|\\p{N}+) | $)", "(visa|master ?card)(?= abrechnung)", "*kreditkarte*", "kredi?t+kort*", "tarjeta (de )?credito", "carta (di )?credito", "cartao (de )?credito", "carte (de )?credit",
  "jcb", "カード", "信用卡", "신용카드", "카드대금", "삼성카드", "신한카드", "현대카드", "롯데카드", "국민카드", "우리카드", "하나카드", "비씨카드");
const NOT_BILL = lexicon("(?<!credit )(?<!(chase|citi|citibank|synchrony|wells fargo|target|amazon|costco) )card (payment|pymt|purchase)", "(con|en|com|par|avec|mit|met|per|by)( la)? (tarjeta|carta|cartao|carte|kreditkarte|credit ?card)", "loans?", "mortgage", "fees?", "(apple|google|samsung) pay",
  "annual", "jahresgebuhr", "デビットカード", "ギフトカード", "図書カード", "カードローン", "カードショップ", "プリペイドカード", "ポイントカード", "年会費");
/** カード支払 followed by a shop is a purchase with the card. */
const PAID_BY_CARD = new RegExp(`^${matchText("カード")}(支払|利用)い?[^\\p{N}]`, "u");
/** A line that says no more than whose card it is. */
const CARD_ONLY = /^ (barclay ?card|american express|amex|mbna|capital one|(\p{L}+ ){0,3}credit card)( (ltd|limited|plc|uk|europe|bank|services|account|dd|\p{N}+))* $/u;
const paysCard = ({ shop: name, row }: Pick<Line, "shop" | "row">, shop = /\p{L}/u.test(name.packed) ? name : row) => !NOT_BILL(shop) && !PAID_BY_CARD.test(shop.packed) && (CARD_ONLY.test(shop.apart) || (BILL(row) && CARD(shop)));

type Line = { line: number; date: string | null; value: number | null; cells: readonly string[]; merchant: string; /** What the description says, and the whole row without whose account it is. */ shop: Said; row: Said; /** It says the money went to another account of one's own. */ own: boolean; way: ReturnType<typeof wayOf>; word: string; mark: "in" | "out" | null; moved: number | null; /** The bank says it never went through. */ void: boolean; /** It says how much there was, not what was paid. */ balance: boolean };
const VOID = /^(revert|declin|failed|failure|cancel|reject|denied|void|expired|refus|annul|abgelehnt|storniert|zuruckgewiesen|ruckgangig|fehlgeschlagen|rechaz|fallid|rifiut|respint|recus|negad|echou|echec|geweigerd|geannuleerd|mislukt|odrzucon|anulowan|avvis|avbrut|取消|已取消|失败|失敗|支付失败|キャンセル|無効|취소|실패|거절)/;
const BALANCE = lexicon("(opening|closing|starting|ending|previous|beginning) balance", "balance (brought|carried) (forward|down)", "(brought|carried) forward", "saldo (anterior|inicial|final|iniziale|finale|precedente)", "(anfangs|end|schluss|start)saldo", "(alter|neuer) (konto)?(saldo|kontostand)",
  "(ancien|nouveau) solde", "solde (precedent|initial|final|anterieur|crediteur|debiteur|au)", "(begin|eind)saldo", "(ingaende|utgaende) saldo", "前月繰越", "前回残高", "繰越残高", "期初余额", "上期余额", "期末余额", "전월이월", "이월잔액");
const counts = (line: Line) => line.date && line.value && !line.void && !line.balance;
const cell = (row: readonly string[], index: number) => index >= 0 ? row[index] ?? "" : "";
type Rows = readonly (readonly string[])[];
/** The tables of a file that are read with these columns, and the rows of any other, whose header puts them somewhere else. */
function tablesOf(table: readonly string[][], columns: Columns): { read: Rows[]; other: Rows } {
  if (columns.header < 0) return { read: [table], other: [] };
  const heads = table.flatMap((row, i) => i === columns.header || namesColumns(row) ? [i] : []), read: Rows[] = [], other: (readonly string[])[] = table.slice(0, heads[0]);
  for (const [at, head] of heads.entries()) {
    const rows = table.slice(head + 1, heads[at + 1]);
    if (table[head].join() === table[columns.header].join() || sameColumns(table.slice(head, heads[at + 1]), columns)) read.push(rows); else other.push(...rows);
  }
  return { read, other };
}
/** Whether a table that starts with its header has everything that is read in the same places. */
function sameColumns(table: readonly string[][], columns: Columns) {
  const own = detectColumns(table);
  return own?.header === 0 && (["date", "merchant", "amount", "debit", "credit", "currency", "direction"] as const).every(role => own[role] === columns[role] || (own[role] < 0 && columns[role] >= table[0].length));
}
const body = (table: readonly string[][], columns: Columns) => tablesOf(table, columns).read.flat();
const cellsOf = (table: readonly string[][], columns: Columns, ...roles: Role[]) => body(table, columns).flatMap(row => roles.map(role => cell(row, columns[role]))).filter(Boolean);

/** Names of columns that say whose account it is, and what something was paid with. Neither is what happened on the line. */
const ACCOUNT = /^((my|own|source)?account(name|holder|type|title|nickname)?|(auftrags)?konto(name|bezeichnung|inhaber)?|cuenta|compte|conto|conta|rekening|(ご?利用)?口座(名義?|種別)?|(本方)?[账帳][户戶](名称?|名稱|类型|類型)?|계좌(명|종류)?)$/;
const MEANS = /payment(method|source|instrument)|fundingsource|paidwith|zahlungsmethode|(forma|medio|metodo)de?pago|(moyen|mode)depaiement|metododipagamento|betaalmethode|付款方式|支付方式|支払い?方法|決済(方法|手段)|결제(수단|방법)/;

/** Each line's date, amount and the words that say which way its money went. */
function linesOf(table: readonly string[][], columns: Columns, order: DateOrder, decimal: Decimal): Line[] {
  const { read: tables } = tablesOf(table, columns), rows = tables.flat(), read = (row: readonly string[], index: number) => SPLIT.has(row) ? null : parseMoney(cell(row, index), decimal);
  const cost = (row: readonly string[]) => columns.amount >= 0 ? read(row, columns.amount) : read(row, columns.debit) || read(row, columns.credit);
  // Each table has a balance and an order of its own.
  const balance = columns.balance >= 0 ? tables.flatMap(part => changes(part.map(cost), part.map(row => read(row, columns.balance)), isRising(part.map(row => parseDate(cell(row, columns.date), order)))) ?? part.map(() => null)) : null;
  const sided = (index: number) => { const values = rows.map(row => read(row, index) ?? 0); return { minus: values.some(v => v < 0) && !values.some(v => v > 0) }; };
  const debits = sided(columns.debit), credits = sided(columns.credit);
  const state = columns.header < 0 ? -1 : table[columns.header].findIndex(name => /^((transaction|payment)?stat(e|us)|statut|estado|situacao|stato|etat|zustand|状态|狀態|交易状态|当前状态|状態|処理状況|상태|거래상태)$/.test(matchText(name)));
  const named = (pattern: RegExp) => columns.header < 0 ? [] : table[columns.header].flatMap((name, i) => i !== columns.merchant && pattern.test(matchText(name)) ? [i] : []);
  const accounts = named(ACCOUNT), means = [...accounts, ...named(MEANS), state];
  const saying = (row: readonly string[], except: readonly number[]) => said(row.filter((_, i) => !except.includes(i)).join(" "));
  const directions = waysIn(rows, columns.direction);
  const buys = rows.some(row => /^(sale|purchase)$/.test(matchText(cell(row, columns.direction))));
  return rows.map((row, index) => {
    let value = read(row, columns.amount), way: Line["way"] = null;
    if (columns.amount < 0) {
      // Some banks repeat a zero in the column that doesn't apply. Some write every debit, or every credit, as a minus.
      const debit = read(row, columns.debit), credit = read(row, columns.credit);
      value = debit || credit;
      if (value) way = debit ? value < 0 && !debits.minus ? "in" : "out" : value < 0 && !credits.minus ? "out" : "in";
    }
    const { word, way: told } = directions[index];
    // A line without a description takes the next best words on it, such as the type of transaction.
    const others = () => row.filter((text, i) => text && !Object.entries(columns).some(([role, at]) => at === i && role !== "header" && role !== "direction") && /\p{L}/u.test(text) && !dateParts(text) && !isMoney(text) && !/^[A-Z]{3}$/.test(text));
    const merchant = (cell(row, columns.merchant) || others()[0] || "").slice(0, 120);
    const mark = /(?:^|[^\p{L}])(cr|dr|[cdhs])\.?$/iu.exec(cell(row, columns.amount).normalize("NFKC").trim())?.[1].toLowerCase();
    return {
      line: STARTS.get(row) ?? index + columns.header + 2, date: parseDate(cell(row, columns.date), order), value: value || null, cells: row, merchant, shop: said(merchant), row: saying(row, accounts), own: ownMove(saying(row, means)),
      // Interest on a card's purchases is a charge.
      way: way ?? (word === "interest" && (buys || /charge/.test(matchText(merchant))) ? "out" : told), word, mark: mark ? /^[ds]/.test(mark) ? "out" : "in" : null, moved: balance?.[index] ?? null,
      void: VOID.test(matchText(cell(row, state))),
      // Some files end with a short line that only has the balance.
      balance: BALANCE(said(merchant)) || (columns.merchant >= 0 && !cell(row, columns.merchant) && (index === 0 || index === rows.length - 1) && rows.length > 2 && rows.every(other => other === row || other.length > row.length + 1)),
    };
  });
}

/** A type of "Payment" pays the card where purchases are listed beside it, and pays someone else where deposits are. */
function paymentWay(lines: readonly Line[]) {
  const has = (test: RegExp) => lines.some(l => test.test(l.word));
  return has(/^(sale|purchase|return|refund)$/) ? "in" as const : has(EARNED) || has(/^(credit|cr)$/) ? "out" as const : null;
}

/** Whether a column that isn't used seems to tell money in from money out, in words that aren't all known. */
const unread = (table: readonly string[][], columns: Columns) => {
  const rows = dated(body(table, columns)), used = Object.values(columns).slice(1), names = columns.header < 0 ? [] : table[columns.header].map(name => matchText(name));
  return Array.from({ length: Math.max(0, ...rows.map(row => row.length)) }, (_, i) => i).some(i => {
    if (used.includes(i)) return false;
    const values = new Map(waysIn(rows, i).filter(({ word }) => word).map(({ word, way }) => [word, way])), ways = [...values.values()];
    if (values.size < 2 || values.size > 12 || ways.every(Boolean)) return false;
    return ways.includes("in") || (values.size <= 4 && HEADERS.direction[0].test(names[i] ?? ""));
  });
};

/** Whether most of the lines that name this direction are above zero. */
const mostlyPlus = (lines: readonly Line[], way: "in" | "out") => lines.reduce((sum, l) => l.way === way ? sum + Math.sign(l.value!) : sum, 0) > 0;
/** What the file as a whole says money went by: a minus sign, a balance that follows, a column that names it, or a type of "Payment". */
type Told = { minus: boolean; /** Lines named as money in are above zero as well, so where purchases are too, the minus isn't what tells them apart. */ plain: boolean; follows: boolean; named: boolean; /** Some lines name it in words that aren't known. */ partly: boolean; payment: "in" | "out" | null };
const toldBy = (lines: readonly Line[]): Told => ({ minus: lines.some(l => l.value! < 0), plain: mostlyPlus(lines, "in"), follows: lines.some(l => l.moved), named: lines.some(l => l.way === "in") && lines.some(l => l.way === "out"), partly: lines.some(l => l.way) && lines.some(l => l.word && !l.way), payment: paymentWay(lines) });
/** What a line's own words say about it, for the few that can only mean one thing. */
const wordsSay = ({ shop, row }: Line) => INCOME(row) || thanks(shop) || FROM_SOMEONE(row) || ((refunds(shop) || REFUND(row)) && !LOAN(row)) ? "in" as const : SPENT(row) ? "out" as const : null;

/** Whether a line's money left the account, or null when the file doesn't say. */
function leaves(line: Line, columns: Columns, reading: Pick<Reading, "spending">, { minus, plain, follows, named, partly, payment }: Told): boolean | null {
  if (columns.amount < 0) return line.way === "out";
  if (line.mark) return line.mark === "out";
  const worded = minus && plain && reading.spending === "positive";
  if (minus && !worded) return line.value! < 0 === (reading.spending === "negative");
  const way = line.way === "payment" ? payment : line.way;
  // A debit below zero was taken back, and so was a credit.
  if (way === "out" || way === "in") return (way === "out") === line.value! > 0;
  if (line.moved && !worded) return line.moved < 0 === (reading.spending === "negative");
  const says = wordsSay(line);
  // Where a balance or a column shows the direction of the other lines, one it leaves out isn't guessed.
  if (follows || named || (partly && line.word && !line.way)) return says === "in" ? false : says === "out" || FROM_BANK(line.row) ? true : null;
  if (thanks(line.shop)) return false;
  // Nothing in the file is below zero, so every line is what the user says a plain number is, except where its words say otherwise.
  const out = reading.spending === "positive";
  return says && says !== (out ? "out" : "in") ? null : out;
}

/**
 * How the file writes dates and amounts, and what it leaves open. `chosen` is what the user already
 * answered. `digits` is how many decimals the statement's currency has.
 */
export function detectReading(table: readonly string[][], columns: Columns, today: string, chosen: Partial<Reading> = {}, digits = 2): { reading: Reading; doubts: Doubt[]; /** Whether the sign of an amount decides anything. */ signs: boolean } {
  const dates = detectDateOrder(cellsOf(table, columns, "date"), today);
  const order = chosen.order ?? dates.order;
  const decimal = chosen.decimal ?? detectDecimal(cellsOf(table, columns, "amount", "debit", "credit"), digits);
  const lines = linesOf(table, columns, order, decimal).filter(counts);
  const told = toldBy(lines), { minus, payment } = told, hasBalance = columns.balance >= 0;
  const doubts: Doubt[] = [];
  if (columns.date < 0) doubts.push("date");
  if (columns.merchant < 0) doubts.push("merchant");
  if (columns.amount < 0 && columns.debit < 0 && columns.credit < 0) doubts.push("amount");
  if (!dates.sure && !chosen.order) doubts.push("order");

  /* Which sign is a purchase? Most lines of a statement are purchases, and some words can only mean one thing. When the two disagree, the user decides. */
  let spending: Reading["spending"] = "positive", clear = true;
  if (columns.amount >= 0) {
    const sign = (l: Line) => minus ? Math.sign(l.value!) : Math.sign(l.moved ?? 0);
    const votes = { negative: 0, positive: 0 };
    for (const l of lines) {
      const way = l.way === "payment" ? payment : l.way;
      const said = way === "in" || way === "out" ? way : wordsSay(l);
      if (said && sign(l)) votes[(said === "out") === sign(l) < 0 ? "negative" : "positive"]++;
    }
    const count = { negative: lines.filter(l => sign(l) < 0).length, positive: lines.filter(l => sign(l) > 0).length };
    // Debits and credits that are both plain numbers go by their names.
    const plain = minus && told.plain && mostlyPlus(lines, "out");
    const marked = lines.every(l => l.mark || (!minus && (l.way === "neither" || (l.way === "payment" ? payment : l.way))));
    if (plain) spending = "positive";
    else if (votes.negative || votes.positive) {
      spending = votes.negative >= votes.positive ? "negative" : "positive";
      const other = spending === "negative" ? "positive" : "negative", most = votes[spending], few = count[spending], many = count[other];
      // Words on a few lines don't turn around what most of the lines look like.
      clear = votes[other] * 3 <= most && few > 0 && (few >= many || most * 2 >= many);
    } else if (marked || lines.some(l => l.mark === "in")) spending = "positive";
    else if (count.negative && (!count.positive || (count.negative > 1 && count.negative > count.positive) || (hasBalance && count.negative >= count.positive))) spending = "negative";
    // Nothing is below zero. A list of purchases looks like this, and so does one that leaves out which lines are income.
    else if (!count.negative && !minus) { spending = count.positive && hasBalance ? "negative" : "positive"; clear = !hasBalance && !lines.some(l => INCOME(l.row)); }
    else clear = false;
    // A column that should name the direction, in words that aren't known. A plain number may be money received.
    if (columns.direction < 0 && !minus && !lines.some(l => l.mark || l.moved) && unread(table, columns)) clear = false;
    if (chosen.spending) spending = chosen.spending;
    else if (!clear && lines.length) doubts.push("spending");
  }

  /* A bank account or a card? It decides whether money coming in is income or money back. */
  const reading: Reading = { order, decimal, spending, account: "bank" };
  const coming = lines.filter(l => leaves(l, columns, reading, told) === false), going = lines.filter(l => leaves(l, columns, reading, told));
  const rises = going.filter(l => (l.moved ?? 0) > 0).length, falls = going.filter(l => (l.moved ?? 0) < 0).length;
  // What is in an account goes down with a purchase. What is owed on a card goes up.
  const owed = rises > falls, held = falls > rises;
  // Only an account that holds money has deposits.
  const deposits = columns.header >= 0 && columns.credit >= 0 && DEPOSITS.test(matchText(table[columns.header][columns.credit]));
  const bank = held || deposits || coming.some(l => INCOME(l.row) || PENSION(l.row) || TO_BANK(l.row) || EARNED.test(l.word)) || going.some(l => FROM_BANK(l.row) || paysCard(l) || l.own);
  const card = owed || coming.some(l => thanks(l.shop) || (!held && billPaid(l.shop)));
  const plus = minus && !told.plain && columns.amount >= 0 && spending === "positive";
  reading.account = chosen.account ?? (bank !== card ? bank ? "bank" : "card" : hasBalance ? "bank" : plus || columns.amount < 0 ? "card" : "bank");
  const settled = bank !== card || (!bank && !coming.some(l => RECEIVED(l.shop)) && (plus || (hasBalance && !coming.some(l => PAID_IN(l.shop)))));
  if (!chosen.account && !settled && coming.some(l => kindOfLine(l, false, { ...reading, account: "bank" }, lines) !== kindOfLine(l, false, { ...reading, account: "card" }, lines))) doubts.push("account");
  return { reading, doubts, signs: minus || told.follows || doubts.includes("spending") || chosen.spending !== undefined || columns.direction < 0 };
}

function kindOfLine(line: Line, out: boolean, reading: Pick<Reading, "account">, lines: readonly Line[]): EntryKind | "refund" {
  const { shop, row } = line, bank = reading.account === "bank";
  if (out) return bank && (paysCard(line) || line.own) ? "transfer" : "spend";
  const bought = shop.packed.length > 2 ? lines.filter(l => l !== line && l.shop.packed === shop.packed && l.value && (l.way !== null ? l.way !== line.way : l.value !== line.value)) : [];
  // The shop can be in one column and what happened in another.
  const refund = line.way === "out" || /^(return|refund)$/.test(line.word) || refunds(shop) || (bank && refunds(row));
  if (!bank) return !refund && (line.word === "payment" || billPaid(shop) || (!bought.length && (RECEIVED(shop) || PAID_IN(shop) || ownMove(shop)))) ? "transfer" : "refund";
  if (line.own || TOP_UP(shop)) return "transfer";
  if (refund) return TAX(row) ? "income" : "refund";
  // The same amount back from the same shop is a return, whatever kind of account it is.
  return bought.some(l => Math.abs(l.value!) === Math.abs(line.value!) && l.date! <= line.date!) ? "refund" : "income";
}

/** Every line as an entry to review. One with only a date or only an amount is named, never dropped in silence. */
export function readStatement(table: readonly string[][], columns: Columns, reading: Reading, unit?: string | null): { rows: StatementRow[]; skipped: StatementSkip[] } {
  const rows: StatementRow[] = [], skipped: StatementSkip[] = [];
  const all = linesOf(table, columns, reading.order, reading.decimal);
  const lines = all.filter(counts);
  const told = toldBy(lines);
  const costs = (row: readonly string[]) => [columns.amount, columns.debit, columns.credit].map(i => cell(row, i)).find(text => parseMoney(text, reading.decimal)) ?? "";
  const mixed = new Set(lines.map(line => unitIn(costs(line.cells)))).size > 1;
  const skip = (row: readonly string[], reason: StatementSkip["reason"]) => skipped.push({ line: STARTS.get(row) ?? table.indexOf(row as string[]) + 1, reason, text: row.filter(Boolean).join(" · ").slice(0, 160) });
  for (const row of tablesOf(table, columns).other) if (row.some(text => dateParts(text)) && row.some(text => isMoney(text) && !dateParts(text))) skip(row, row.some(text => BALANCE(said(text))) ? "balance" : "table");
  for (const line of all) {
    const { date, cells: row } = line;
    const value = line.value && Math.abs(line.value) <= MAX_AMOUNT ? Math.abs(line.value) : null;
    const named = currencyIn(cell(row, columns.currency), unit);
    if (!date || !value || line.void || line.balance || named === undefined) {
      if (date || line.value) skip(row, SPLIT.has(row) ? "cells" : !date ? "date" : !value ? "amount" : line.void ? "state" : line.balance ? "balance" : "currency");
      continue;
    }
    const common = { line: line.line, date, merchant: line.merchant, currency: named ?? (mixed ? codeOf(unitIn(costs(row)), unit) : null) };
    if (!told.minus && line.way === "neither") { rows.push({ ...common, amount: value, kind: "transfer", back: refunds(line.row) }); continue; }
    const out = leaves(line, columns, reading, told);
    const kind = kindOfLine(line, out !== false, reading, lines);
    rows.push({ ...common, amount: kind === "refund" ? -value : value, kind: kind === "refund" ? "spend" : kind, back: out === false, ...(out === null ? { unsure: true as const } : {}) });
  }
  return { rows, skipped };
}

/** The signs only one currency has, and the ones several share. */
const SIGNS: [string, RegExp][] = [["EUR", /€|\beuros?\b|[欧歐]元|ユーロ/i], ["GBP", /£|英[镑鎊]/], ["JPY", /円|日[元圆圓]/], ["KRW", /₩|원|[韩韓]元/], ["INR", /₹/], ["BRL", /R\$/], ["SGD", /S\$/], ["HKD", /HK\$|港[币幣元]/], ["TWD", /NT\$|[台臺][币幣]/], ["AUD", /AU?\$|澳元/], ["CAD", /CA?\$|加元/], ["NZD", /NZ\$/], ["USD", /US\$|美元|米ドル/], ["MXN", /MX\$/], ["PLN", /zł/i], ["CZK", /Kč/i], ["CNY", /人民[币幣元]|RMB/]];
const SHARED: [string, RegExp, string][] = [["$", /\$/, "USD AUD CAD NZD HKD SGD TWD MXN CLP COP ARS"], ["¥", /[¥￥]/, "JPY CNY"], ["元", /元(?![の金本])/, "CNY TWD HKD"]];
/** The code or sign written beside an amount. */
function unitIn(cell: string): string | null {
  const text = cell.normalize("NFKC"), code = /(?<![A-Z])[A-Z]{3}(?![A-Z])/.exec(text)?.[0];
  return code && CODES.has(code) ? code : SIGNS.find(([, sign]) => sign.test(text))?.[0] ?? SHARED.find(([, sign]) => sign.test(text))?.[0] ?? null;
}
/** The currencies a code or sign can stand for. */
const standsFor = (unit: string) => SHARED.find(([sign]) => sign === unit)?.[2].split(" ") ?? [unit];
/** The currency of one line in a file that has several. A shared sign is the statement's own currency if that uses it. */
function codeOf(unit: string | null, own: string | null | undefined) {
  const codes = unit ? standsFor(unit) : [];
  return codes.length < 2 ? unit : own && codes.includes(own) ? null : codes[0];
}
/** The currency in a cell of its own, or null for the statement's. Undefined when it says something else than that and can't be read. */
function currencyIn(cell: string, own: string | null | undefined): string | null | undefined {
  if (isBlank(cell)) return null;
  const unit = codeNamed(cell) ?? unitIn(cell), codes = unit ? standsFor(unit) : [];
  return codes.length === 1 ? codes[0] : own && codes.includes(own) ? null : undefined;
}

const headingsOf = (table: readonly string[][], columns: Columns) => columns.header < 0 ? "" : [columns.amount, columns.debit, columns.credit].filter(i => i >= 0).map(i => table[columns.header][i] ?? "").join(" ").normalize("NFKC");
/** What is written beside the amounts and in their heading, for a file without a currency column. `all` is whether that covers every amount. */
function unitsOf(table: readonly string[][], columns: Columns): { codes: string[]; all: boolean } {
  if (cellsOf(table, columns, "currency").some(text => !isBlank(text))) return { codes: [], all: false };
  const beside = cellsOf(table, columns, "amount", "debit", "credit").filter(isMoney).map(unitIn), above = SHARED.find(([, sign]) => sign.test(headingsOf(table, columns)))?.[0] ?? null;
  const units = [...new Set([above, ...beside])].filter(unit => unit !== null).map(standsFor);
  return { codes: units.length ? units[0].filter(code => units.every(list => list.includes(code))) : [], all: above !== null || !beside.includes(null) };
}
/** The currency a file without a currency column names in the amount's heading or beside every amount. Signs that several currencies share say nothing. */
export function statementCurrency(table: readonly string[][], columns: Columns): string | null {
  if (cellsOf(table, columns, "currency").some(text => !isBlank(text))) return null;
  const heading = headingsOf(table, columns), code = headingCode(heading) ?? SIGNS.find(([, sign]) => sign.test(heading))?.[0];
  if (code) return code;
  const { codes, all } = unitsOf(table, columns);
  return codes.length === 1 && all && CODES.has(codes[0]) ? codes[0] : null;
}
/** The currencies the signs in a file leave open. Empty when it has none, or names its currency, or has several. */
export const openCurrencies = (table: readonly string[][], columns: Columns) => statementCurrency(table, columns) ? [] : unitsOf(table, columns).codes;

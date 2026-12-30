import { describe, expect, it } from "vitest";
import {
  decodeStatement, detectColumns, detectDateOrder, detectDecimal, detectReading, fileProblem, parseDate, parseMoney, parseTable, readStatement,
  type Encoding,
} from "./statement";

const today = "2026-12-30";

/** Encodes text by looking each character up in the decoder's own table. */
function encode(text: string, encoding: Encoding) {
  if (encoding === "utf-8") return new TextEncoder().encode(text);
  if (encoding.startsWith("utf-16")) {
    const bytes = [...text].flatMap(c => { const n = c.charCodeAt(0); return encoding === "utf-16le" ? [n & 255, n >> 8] : [n >> 8, n & 255]; });
    return new Uint8Array(bytes);
  }
  const wanted = new Set(text), table = new Map<string, number[]>();
  const decoder = new TextDecoder(encoding);
  const learn = (bytes: number[]) => { const c = decoder.decode(new Uint8Array(bytes)); if (wanted.has(c) && !table.has(c)) table.set(c, bytes); };
  for (let a = 0; a < 256; a++) learn([a]);
  for (let a = 0x81; a < 0xff; a++) for (let b = 0x40; b < 0xff; b++) learn([a, b]);
  return new Uint8Array([...text].flatMap(c => { const bytes = table.get(c); if (!bytes) throw new Error(`no ${c} in ${encoding}`); return bytes; }));
}
function read(text: string, order?: "dmy" | "mdy") {
  const table = parseTable(text), columns = detectColumns(table)!;
  const { reading } = detectReading(table, columns, today, order ? { order } : {});
  return { columns, reading, ...readStatement(table, columns, reading) };
}

describe("which encoding", () => {
  const files: [Encoding, string][] = [
    ["utf-8", "日付,店名,金額\n2026/12/01,セブンイレブン,540\n"],
    ["shift_jis", "ご利用日,ご利用店名,お支払金額\n2026/12/01,セブンイレブン渋谷店,540\n2026/12/02,ｽﾀｰﾊﾞｯｸｽ,620\n"],
    ["gb18030", "交易时间,交易对方,金额(元)\n2026-12-01,便利蜂,12.50\n2026-12-02,海底捞火锅,238.00\n"],
    ["big5", "交易日期,說明,金額\n2026/12/01,全家便利商店,85\n2026/12/02,台灣高鐵,1490\n"],
    ["euc-kr", "거래일,내용,금액\n2026-12-01,스타벅스 강남점,5500\n2026-12-02,이마트,32000\n"],
    ["windows-1252", "Buchungstag;Empfänger;Betrag\n01.12.2026;Bäckerei Müller;-3,50\n02.12.2026;Café Süß;-8,20\n"],
    ["utf-16le", "Date,Description,Amount\n2026-12-01,Café,-3.50\n"],
    ["utf-16be", "Date,Description,Amount\n2026-12-01,Café,-3.50\n"],
  ];
  it.each(files)("recognises %s", (encoding, text) => {
    expect(decodeStatement(encode(text, encoding))).toEqual({ encoding, text });
  });
  it("recognises text without any known header word", () => {
    expect(decodeStatement(encode("2026/12/01,セブンイレブン,540\n2026/12/02,東京電力,8200\n", "shift_jis")).encoding).toBe("shift_jis");
    expect(decodeStatement(encode("2026-12-01,便利蜂,12.50\n2026-12-02,北京地铁,4.00\n", "gb18030")).encoding).toBe("gb18030");
  });
  it("drops a byte order mark and follows the user's choice", () => {
    expect(decodeStatement(new Uint8Array([0xef, 0xbb, 0xbf, 0x41])).text).toBe("A");
    expect(decodeStatement(encode("é", "windows-1252"), "windows-1252")).toEqual({ encoding: "windows-1252", text: "é" });
  });
});

describe("files that aren't tables of text", () => {
  const bytes = (text: string) => Uint8Array.from(text, c => c.charCodeAt(0));
  it.each([
    ["", "empty"], ["%PDF-1.7\n1 0 obj", "pdf"], ["%PDF-1.7\n<</Encrypt 5 0 R>>", "pdf-locked"], ["PK\u0003\u0004...xl/workbook.xml", "excel"], ["PK\u0003\u0004 photo.jpg", "zip"],
    ["\u00d0\u00cf\u0011\u00e0 W\0o\0r\0k", "excel"], ["\u00d0\u00cf\u0011\u00e0 E\0n\0c\0r\0y\0p\0t\0e\0d\0P\0a\0c\0k\0a\0g\0e\0", "excel-locked"],
    ["OFXHEADER:100\n<OFX>", "ofx"], ["<html><table>", "web"], ["\u0001\u0002\0\0\0abc", "binary"],
  ])("names the problem with %j: %s", (text, problem) => expect(fileProblem(bytes(text))).toBe(problem));
  it("refuses a file over the size limit and accepts text", () => {
    expect(fileProblem(new Uint8Array(5_000_001).fill(65))).toBe("large");
    expect(fileProblem(bytes("Date,Amount\n"))).toBeNull();
    expect(fileProblem(encode("Date,Amount\n2026-12-01,3\n", "utf-16le"))).toBeNull();
  });
});

describe("rows and cells", () => {
  it("handles quotes, embedded separators and line breaks, and blank lines", () => {
    expect(parseTable('a,b\r\n"x, ""y""","two\nlines"\r\n\r\n,\r\n1,2')).toEqual([["a", "b"], ['x, "y"', "two lines"], ["1", "2"]]);
  });
  it.each([";", "\t", "|"])("finds the separator %j even when amounts contain commas", (s) => {
    expect(parseTable(["Date", "Shop", "Amount"].join(s) + "\n" + ["1.12.26", "A", "1,50"].join(s) + "\n" + ["2.12.26", "B", "2,50"].join(s))[1]).toEqual(["1.12.26", "A", "1,50"]);
  });
  it("follows a sep= line and survives a stray quotation mark", () => {
    expect(parseTable("sep=;\na;b\n1;2")).toEqual([["a", "b"], ["1", "2"]]);
    expect(parseTable('Date,Shop,Amount\n2026-12-01,"Joe\'s,5\n2026-12-02,Bar,6')).toHaveLength(3);
  });
});

describe("one cell", () => {
  it.each([
    ["1,234.56", ".", 1234.56], ["1.234,56", ",", 1234.56], ["1 234,56", ",", 1234.56], ["1'234.56", ".", 1234.56], ["(12.30)", ".", -12.3], ["12.30-", ".", -12.3],
    ["−12", ".", -12], ["¥1,234", ".", 1234], ["-US$12.00", ".", -12], ["１，２３４円", ".", 1234], ["12.30 CR", ".", 12.3], ["EUR 5,00", ",", 5], ["+7.5", ".", 7.5], ["▲500", ".", -500],
    ["", ".", null], ["n/a", ".", null], ["1回払い", ".", null], ["12:30", ".", null],
  ] as const)("reads the amount %j", (text, decimal, value) => expect(parseMoney(text, decimal)).toBe(value));

  it.each([
    [["1.234,56", "3,50"], ","], [["1,234.56", "3.50"], "."], [["1,234", "12,500"], "."], [["1.234", "12.500"], ","], [["1234"], "."], [["-3,5", "1.000"], ","],
  ] as const)("knows the decimal mark in %j", (values, mark) => expect(detectDecimal(values)).toBe(mark));

  it.each([
    ["2026-12-01", "ymd", "2026-12-01"], ["2026/1/5 13:45", "ymd", "2026-01-05"], ["20261201", "ymd", "2026-12-01"], ["2026年12月1日", "ymd", "2026-12-01"], ["令和8年12月1日", "ymd", "2026-12-01"],
    ["R8.12.01", "ymd", "2026-12-01"], ["01.12.2026", "dmy", "2026-12-01"], ["12/01/2026", "mdy", "2026-12-01"], ["1/12/26", "dmy", "2026-12-01"], ["26/12/01", "ymd", "2026-12-01"],
    ["1 Dec 2026", "dmy", "2026-12-01"], ["Dec 1, 2026", "mdy", "2026-12-01"], ["01-Dez-26", "dmy", "2026-12-01"], ["31/02/2026", "dmy", null], ["Total", "dmy", null], ["12345678", "ymd", null],
  ] as const)("reads the date %s", (text, order, date) => expect(parseDate(text, order)).toBe(date));

  it("works out which number is the day, and says when it can't be sure", () => {
    expect(detectDateOrder(["01/12/2026", "13/12/2026"], today)).toEqual({ order: "dmy", sure: true });
    expect(detectDateOrder(["12/01/2026", "12/13/2026"], today)).toEqual({ order: "mdy", sure: true });
    expect(detectDateOrder(["26/11/28", "26/12/01"], today)).toEqual({ order: "ymd", sure: true });
    expect(detectDateOrder(["05/06/2026"], today).sure).toBe(false);
    // Read as day and month these cover a month. The other way round they spread over the year.
    expect(detectDateOrder(["08/11/2026", "02/12/2026", "05/12/2026"], today)).toMatchObject({ order: "dmy", sure: true });
    // Rent on the 1st of every month and five days of January are written the same way.
    expect(detectDateOrder(["01/08/2026", "01/09/2026", "01/10/2026", "01/11/2026", "01/12/2026"], today).sure).toBe(false);
    expect(detectDateOrder(["01/12/2026", "02/12/2026", "03/12/2026", "08/12/2026"], today)).toMatchObject({ order: "dmy", sure: false });
  });
});

describe("whole statements", () => {
  it("reads a bank account with an introduction, a balance and a total", () => {
    const { rows, skipped, columns } = read([
      "Account;DE00 1234;;;", "Period;01.12.2026 - 31.12.2026;;;", "", "Buchungstag;Empfänger;Verwendungszweck;Betrag;Saldo",
      "01.12.2026;Hausverwaltung;Miete;-1.450,00;3.000,00", "03.12.2026;Bäckerei Müller;;-3,50;2.996,50", "15.12.2026;Arbeitgeber GmbH;Gehalt;2.900,00;5.896,50",
      "16.12.2026;Schuhladen;Gutschrift;59,90;5.956,40", ";;Summe;1.506,40;",
    ].join("\n"));
    expect(columns).toMatchObject({ header: 2, date: 0, merchant: 1, amount: 3 });
    expect(rows.map(r => [r.date, r.merchant, r.amount, r.kind])).toEqual([
      ["2026-12-01", "Hausverwaltung", 1450, "spend"], ["2026-12-03", "Bäckerei Müller", 3.5, "spend"], ["2026-12-15", "Arbeitgeber GmbH", 2900, "income"], ["2026-12-16", "Schuhladen", 59.9, "income"],
    ]);
    // The total has no date, so it isn't a payment. It is still named, by its place in the file with the empty line counted.
    expect(skipped).toEqual([{ line: 9, reason: "date", text: "Summe · 1.506,40" }]);
  });
  it("reads a credit card, where a purchase is plus, a return is minus and the payment is a transfer", () => {
    const { rows, reading } = read("Transaction Date,Post Date,Description,Amount\n12/01/2026,12/02/2026,Blue Bottle,4.50\n12/14/2026,12/15/2026,Shoe Store,-60.00\n12/20/2026,12/20/2026,PAYMENT THANK YOU,-500.00\n12/21/2026,12/22/2026,Market,32.10\n12/22/2026,12/22/2026,Kiosk,3.00");
    expect(reading).toMatchObject({ order: "mdy", spending: "positive" });
    expect(rows.map(r => [r.date, r.amount, r.kind])).toEqual([["2026-12-01", 4.5, "spend"], ["2026-12-14", -60, "spend"], ["2026-12-20", 500, "transfer"], ["2026-12-21", 32.1, "spend"], ["2026-12-22", 3, "spend"]]);
  });
  it("reads separate columns for money out and in", () => {
    const { rows } = read("年月日,お引出し,お預入れ,お取り扱い内容,残高\n2026/12/01,\"85,000\",,家賃,\"200,000\"\n2026/12/25,,\"280,000\",給与,\"480,000\"");
    expect(rows.map(r => [r.merchant, r.amount, r.kind])).toEqual([["家賃", 85000, "spend"], ["給与", 280000, "income"]]);
  });
  it("reads a wallet export with a direction column", () => {
    const { rows } = read("微信支付账单明细\n起始时间：[2026-12-01 00:00:00]\n\n交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式\n2026-12-01 12:30:00,商户消费,便利蜂,早餐,支出,¥12.50,零钱\n2026-12-02 09:00:00,转账,小明,/,收入,¥50.00,/\n2026-12-03 09:00:00,零钱提现,招商银行,/,/,¥100.00,零钱");
    expect(rows.map(r => [r.merchant, r.amount, r.kind])).toEqual([["便利蜂", 12.5, "spend"], ["小明", 50, "income"], ["招商银行", 100, "transfer"]]);
  });
  it("reads a file without a header", () => {
    const { rows, columns } = read("2026/12/01,セブンイレブン,ご本人,1回払い,,540\n2026/12/03,ヨドバシカメラ,ご本人,1回払い,,\"12,800\"");
    expect(columns).toMatchObject({ header: -1, date: 0, merchant: 1, amount: 5 });
    expect(rows.map(r => r.amount)).toEqual([540, 12800]);
  });
  it("marks returns named as such, and keeps a line's own currency", () => {
    const { rows } = read("Date,Type,Description,Amount,Currency\n2026-12-01,Sale,Hotel,-80.00,EUR\n2026-12-02,Return,Hotel,20.00,EUR\n2026-12-03,Sale,Shop,-5.00,usd");
    expect(rows.map(r => [r.amount, r.kind, r.currency])).toEqual([[80, "spend", "EUR"], [-20, "spend", "EUR"], [5, "spend", "USD"]]);
  });
  it("reports a line it can't read and never guesses its amount", () => {
    const { rows, skipped } = read("Date,Description,Amount\n2026-12-01,Fine,-3.00\n2026-12-02,Pending,\nsoon,Odd,-4.00\n2026-12-03,Free,0.00");
    expect(rows).toHaveLength(1);
    expect(skipped.map(s => s.reason)).toEqual(["amount", "date", "amount"]);
  });
  it("finds no columns in text that isn't a statement", () => {
    expect(detectColumns(parseTable("hello,world\nfoo,bar"))).toBeNull();
    expect(detectColumns([])).toBeNull();
  });
});

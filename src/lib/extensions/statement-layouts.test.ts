import { describe, expect, it } from "vitest";
import { detectColumns, detectReading, NO_COLUMNS, parseTable, readStatement, statementCurrency, type Doubt, type Reading } from "./statement";

/**
 * Made-up statements in the shapes banks and cards use. For each: the lines as they should be
 * recorded, and what the page has to ask first because the file doesn't say it clearly.
 */
type Expected = [merchant: string, amount: number, kind: "spend" | "income" | "transfer", currency?: string | null];
const today = "2026-12-30";
function read(text: string, chosen: Partial<Reading> = {}) {
  const table = parseTable(text), columns = detectColumns(table) ?? NO_COLUMNS;
  const { reading, doubts } = detectReading(table, columns, today, chosen);
  const { rows, skipped } = readStatement(table, columns, reading);
  return { columns, reading, doubts, skipped, rows, short: rows.map(r => [r.merchant, r.amount, r.kind]) };
}
const lines = (...rows: string[]) => rows.join("\n");

const CLEAR: Record<string, [string, Expected[]]> = {
  "UK current account, one signed amount and a balance": [lines(
    "Date,Type,Description,Value,Balance,Account Name,Account Number",
    '22/12/2026,POS,"CARD PAYMENT TO TESCO STORES 2041",-12.50,987.50,ANA,000000-12345678', '21/12/2026,POS,CARD PAYMENT TO GREGGS,-4.20,1000.00,ANA,000000-12345678',
    '20/12/2026,POS,CARD PAYMENT TO GREGGS,-4.20,1004.20,ANA,000000-12345678', '19/12/2026,BAC,ACME LTD SALARY,2000.00,1008.40,ANA,000000-12345678'),
  [["CARD PAYMENT TO TESCO STORES 2041", 12.5, "spend"], ["CARD PAYMENT TO GREGGS", 4.2, "spend"], ["CARD PAYMENT TO GREGGS", 4.2, "spend"], ["ACME LTD SALARY", 2000, "income"]]],
  "UK account whose purchases all read CARD PAYMENT TO, without a balance": [lines(
    "Date,Description,Amount", "22/12/2026,CARD PAYMENT TO TESCO STORES 2041,-12.50", "21/12/2026,CARD PAYMENT TO GREGGS,-4.20", "20/12/2026,ACME LTD SALARY,2000.00", "19/12/2026,ACME LTD SALARY PAYMENT,1500.00"),
  [["CARD PAYMENT TO TESCO STORES 2041", 12.5, "spend"], ["CARD PAYMENT TO GREGGS", 4.2, "spend"], ["ACME LTD SALARY", 2000, "income"], ["ACME LTD SALARY PAYMENT", 1500, "income"]]],
  "UK account with debit and credit amounts": [lines(
    "Transaction Date,Transaction Type,Sort Code,Account Number,Transaction Description,Debit Amount,Credit Amount,Balance",
    "22/12/2026,DEB,'30-12-34,12345678,CORNER CAFE,4.50,,1995.50", "21/12/2026,DD,'30-12-34,12345678,CITY WATER,31.00,,2000.00", "19/12/2026,FPI,'30-12-34,12345678,J SMITH,,250.00,2031.00", "18/12/2026,DEB,'30-12-34,12345678,BARCLAYCARD PAYMENT,120.00,,1781.00"),
  [["CORNER CAFE", 4.5, "spend"], ["CITY WATER", 31, "spend"], ["J SMITH", 250, "income"], ["BARCLAYCARD PAYMENT", 120, "transfer"]]],
  "UK building society with pound signs and an introduction": [lines(
    '"Account Name:","FlexAccount ****12345"', '"Account Balance:","£1,995.50"', "", '"Date","Transaction type","Description","Paid out","Paid in","Balance"',
    '"19 Dec 2026","Bank credit","ACME LTD","","£1,900.00","£2,031.00"', '"21 Dec 2026","Direct debit","CITY WATER","£31.00","","£2,000.00"', '"22 Dec 2026","Visa purchase","CORNER CAFE","£4.50","","£1,995.50"'),
  [["ACME LTD", 1900, "income"], ["CITY WATER", 31, "spend"], ["CORNER CAFE", 4.5, "spend"]]],
  "no header: date, amount, description and balance": [lines(
    '22/12/2026,"-4.50","CORNER CAFE","+987.50"', '21/12/2026,"-4.50","CORNER CAFE","+992.00"', '20/12/2026,"-60.00","SHOES","+996.50"', '19/12/2026,"+1000.00","ACME SALARY","+1056.50"'),
  [["CORNER CAFE", 4.5, "spend"], ["CORNER CAFE", 4.5, "spend"], ["SHOES", 60, "spend"], ["ACME SALARY", 1000, "income"]]],
  "no header: money out, money in and balance": [lines(
    "19/12/2026,ACME LTD,,1900.00,2031.00", "21/12/2026,CITY WATER,31.00,,2000.00", "22/12/2026,CORNER CAFE,4.50,,1995.50", "23/12/2026,CORNER CAFE,4.50,,1991.00"),
  [["ACME LTD", 1900, "income"], ["CITY WATER", 31, "spend"], ["CORNER CAFE", 4.5, "spend"], ["CORNER CAFE", 4.5, "spend"]]],
  "US checking account with a running balance and trailing commas": [lines(
    "Details,Posting Date,Description,Amount,Type,Balance,Check or Slip #", 'DEBIT,12/22/2026,"BLUE BOTTLE",-4.50,DEBIT_CARD,995.50,,', 'DEBIT,12/21/2026,"CHASE CREDIT CRD AUTOPAY",-300.00,ACH_DEBIT,1000.00,,', 'DEBIT,12/20/2026,"VERIZON AUTOPAY",-80.00,ACH_DEBIT,1300.00,,', 'CREDIT,12/19/2026,"ACME INC PAYROLL",1200.00,ACH_CREDIT,1380.00,,'),
  [["BLUE BOTTLE", 4.5, "spend"], ["CHASE CREDIT CRD AUTOPAY", 300, "transfer"], ["VERIZON AUTOPAY", 80, "spend"], ["ACME INC PAYROLL", 1200, "income"]]],
  "US checking account with a summary above the table": [lines(
    "Description,,Summary Amt.", 'Beginning balance as of 12/01/2026,,"1,000.00"', 'Ending balance as of 12/22/2026,,"2,195.50"', "", "Date,Description,Amount,Running Bal.", '12/01/2026,Beginning balance as of 12/01/2026,,"1,000.00"', '12/19/2026,"ACME INC PAYROLL","1,200.00","2,200.00"', '12/22/2026,"BLUE BOTTLE","-4.50","2,195.50"'),
  [["ACME INC PAYROLL", 1200, "income"], ["BLUE BOTTLE", 4.5, "spend"]]],
  "US card with debit and credit columns and no balance": [lines(
    "Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit", "2026-12-20,2026-12-21,1234,AMAZON,Merchandise,45.00,", "2026-12-21,2026-12-22,1234,SHOE STORE,Merchandise,60.00,", "2026-12-22,2026-12-23,1234,AMAZON,Merchandise,,45.00", "2026-12-23,2026-12-23,1234,CAPITAL ONE MOBILE PYMT,Payment/Credit,,300.00"),
  [["AMAZON", 45, "spend"], ["SHOE STORE", 60, "spend"], ["AMAZON", -45, "spend"], ["CAPITAL ONE MOBILE PYMT", 300, "transfer"]]],
  "US card whose credits are minus in a column of their own": [lines(
    "Status,Date,Description,Debit,Credit", 'Cleared,12/20/2026,"MARKET",32.10,', 'Cleared,12/21/2026,"ONLINE PAYMENT, THANK YOU",,-500.00', 'Cleared,12/22/2026,"SHOE STORE",,-60.00'),
  [["MARKET", 32.1, "spend"], ["ONLINE PAYMENT, THANK YOU", 500, "transfer"], ["SHOE STORE", -60, "spend"]]],
  "US card with purchases as plus": [lines(
    "Trans. Date,Post Date,Description,Amount,Category", "12/01/2026,12/02/2026,BLUE BOTTLE,4.50,Restaurants", "12/14/2026,12/15/2026,SHOE STORE,-60.00,Merchandise", "12/20/2026,12/20/2026,DIRECTPAY FULL BALANCE THANK YOU,-500.00,Payments and Credits"),
  [["BLUE BOTTLE", 4.5, "spend"], ["SHOE STORE", -60, "spend"], ["DIRECTPAY FULL BALANCE THANK YOU", 500, "transfer"]]],
  "US card with purchases as minus and a type": [lines(
    "Transaction Date,Post Date,Description,Category,Type,Amount,Memo", "12/22/2026,12/23/2026,BLUE BOTTLE,Food & Drink,Sale,-4.50,", "12/21/2026,12/22/2026,SHOE STORE,Shopping,Return,60.00,", "12/20/2026,12/20/2026,Payment Thank You-Mobile,,Payment,500.00,", "12/19/2026,12/19/2026,LATE FEE,Fees & Adjustments,Fee,-39.00,"),
  [["BLUE BOTTLE", 4.5, "spend"], ["SHOE STORE", -60, "spend"], ["Payment Thank You-Mobile", 500, "transfer"], ["LATE FEE", 39, "spend"]]],
  "card that marks credits with CR": [lines("Date,Description,Amount", "2026-12-01,SHOE STORE,45.00", "2026-12-02,SHOE STORE,45.00CR", "2026-12-03,PAYMENT RECEIVED,300.00 CR", "2026-12-04,CAFE,3.20"),
    [["SHOE STORE", 45, "spend"], ["SHOE STORE", -45, "spend"], ["PAYMENT RECEIVED", 300, "transfer"], ["CAFE", 3.2, "spend"]]],
  "German account with a balance": [lines(
    "Buchungstag;Wertstellung;Auftraggeber/Empfänger;Verwendungszweck;Betrag;Währung;Saldo", "22.12.2026;22.12.2026;Bäckerei Müller;Kartenzahlung;-3,50;EUR;1.996,50", "21.12.2026;21.12.2026;Stadtwerke;Abschlag Dezember;-85,00;EUR;2.000,00", "15.12.2026;15.12.2026;Beispiel GmbH;Lohn 12/2026;2.900,00;EUR;2.085,00"),
  [["Bäckerei Müller", 3.5, "spend"], ["Stadtwerke", 85, "spend"], ["Beispiel GmbH", 2900, "income"]]],
  "German account where Valuta is a date and Soll and Haben are columns": [lines(
    "Buchung;Valuta;Beschreibung;Soll;Haben;Kontostand", "22.12.2026;23.12.2026;Bäckerei Müller;3,50;;1.996,50", "21.12.2026;21.12.2026;Miete;1.450,00;;2.000,00", "15.12.2026;15.12.2026;Beispiel GmbH;;2.900,00;3.450,00"),
  [["Bäckerei Müller", 3.5, "spend"], ["Miete", 1450, "spend"], ["Beispiel GmbH", 2900, "income"]]],
  "Swiss account with Belastung and Gutschrift": [lines(
    "Datum;Buchungstext;Belastung;Gutschrift;Saldo", "22.12.2026;Beschreibung Café Süss;-8.20;;1'991.80", "21.12.2026;Beschreibung Miete;-1'450.00;;2'000.00", "15.12.2026;Beschreibung Lohn;;2'900.00;3'450.00"),
  [["Beschreibung Café Süss", 8.2, "spend"], ["Beschreibung Miete", 1450, "spend"], ["Beschreibung Lohn", 2900, "income"]]],
  "Dutch account with Af and Bij": [lines(
    '"Datum";"Naam / Omschrijving";"Rekening";"Tegenrekening";"Code";"Af Bij";"Bedrag (EUR)";"Mutatiesoort";"Mededelingen"', '"20261222";"Bakker";"NL00TEST";"";"BA";"Af";"3,50";"Betaalautomaat";"Pas 1"', '"20261221";"Voorbeeld BV";"NL00TEST";"";"GT";"Bij";"2100,00";"Overschrijving";"Salaris"'),
  [["Bakker", 3.5, "spend"], ["Voorbeeld BV", 2100, "income"]]],
  "French account with Débit and Crédit": [lines("Date;Libellé;Débit euros;Crédit euros;Solde", "22/12/2026;BOULANGERIE;3,50;;1 996,50", "21/12/2026;LOYER;850,00;;2 000,00", "15/12/2026;VIR SALAIRE EXEMPLE SA;;2 100,00;2 850,00"),
    [["BOULANGERIE", 3.5, "spend"], ["LOYER", 850, "spend"], ["VIR SALAIRE EXEMPLE SA", 2100, "income"]]],
  "Italian account with Dare and Avere": [lines("Data operazione;Data valuta;Descrizione;Dare;Avere", "22/12/2026;22/12/2026;PANIFICIO;3,50;", "21/12/2026;21/12/2026;STIPENDIO ESEMPIO SRL;;1.800,00"),
    [["PANIFICIO", 3.5, "spend"], ["STIPENDIO ESEMPIO SRL", 1800, "income"]]],
  "Spanish account with one amount and Saldo": [lines("Fecha;Concepto;Importe;Saldo", "22/12/2026;PANADERIA;-3,50;1.996,50", "21/12/2026;ALQUILER;-850,00;2.000,00", "15/12/2026;NOMINA EJEMPLO SL;2.100,00;2.850,00"),
    [["PANADERIA", 3.5, "spend"], ["ALQUILER", 850, "spend"], ["NOMINA EJEMPLO SL", 2100, "income"]]],
  "Swedish account with Belopp": [lines("Bokföringsdag;Beskrivning;Belopp;Saldo", "2026-12-22;BAGERI;-35,00;1965,00", "2026-12-21;HYRA;-8500,00;2000,00", "2026-12-15;EXEMPEL AB;25000,00;10500,00"),
    [["BAGERI", 35, "spend"], ["HYRA", 8500, "spend"], ["EXEMPEL AB", 25000, "income"]]],
  "Japanese bank with 支払い金額 and 預かり金額": [lines(
    '"日付","摘要","摘要内容","支払い金額","預かり金額","差引残高","メモ"', '"2026/12/1","カード","ローソン","540","","200,000",""', '"2026/12/10","口座振替","東京電力","8,200","","191,800",""', '"2026/12/25","給与","カ）アクメ","","300,000","491,800",""', '"2026/12/26","利息","","","12","491,812",""'),
  [["ローソン", 540, "spend"], ["東京電力", 8200, "spend"], ["カ）アクメ", 300000, "income"], ["利息", 12, "income"]]],
  "Japanese bank with お引出し and お預入れ": [lines(
    "年月日,お引出し,お預入れ,お取り扱い内容,残高", '2026/12/01,"85,000",,家賃,"200,000"', '2026/12/25,,"280,000",給料振込,"480,000"'),
  [["家賃", 85000, "spend"], ["給料振込", 280000, "income"]]],
  "Japanese net bank with one column for both": [lines("取引日,入出金(円),取引後残高(円),入出金内容", "20261222,-540,199460,ローソン", "20261223,-8200,191260,東京電力", "20261225,300000,491260,アクメ（カ"),
    [["ローソン", 540, "spend"], ["東京電力", 8200, "spend"], ["アクメ（カ", 300000, "income"]]],
  "Japanese post office with 受入 and 払出": [lines("取引日,受入金額（円）,払出金額（円）,詳細１,詳細２,現在（貸付）高", "20261201,,540,カード,ローソン,199460", "20261225,300000,,給与,アクメ,499460"),
    [["ローソン", 540, "spend"], ["アクメ", 300000, "income"]]],
  "Japanese card, purchases only": [lines("利用日,利用店名・商品名,利用者,支払方法,利用金額,支払手数料,支払総額", '2026/12/01,セブンイレブン,本人,1回払い,540,0,540', '2026/12/03,ヨドバシカメラ,本人,3回払い,"12,800",130,"12,930"'),
    [["セブンイレブン", 540, "spend"], ["ヨドバシカメラ", 12800, "spend"]]],
  "Japanese card without a header, with a column of ones": [lines("2026/12/01,セブンイレブン,540,１,１,540,", "2026/12/03,ヨドバシカメラ,12800,１,１,12800,", "2026/12/04,スターバックス,620,１,１,620,"),
    [["セブンイレブン", 540, "spend"], ["ヨドバシカメラ", 12800, "spend"], ["スターバックス", 620, "spend"]]],
  "Chinese bank with signed amounts": [lines("记账日期,货币,交易金额,联机余额,交易摘要,对手信息", "2026-12-01,人民币,-12.50,987.50,快捷支付,便利蜂", "2026-12-02,人民币,-300.00,687.50,信用卡还款,信用卡还款", "2026-12-10,人民币,8000.00,8687.50,代发工资,示例公司"),
    [["快捷支付", 12.5, "spend"], ["信用卡还款", 300, "transfer"], ["代发工资", 8000, "income"]]],
  "Alipay, with purchases paid from 余额宝": [lines(
    "交易时间,交易分类,交易对方,对方账号,商品说明,收/支,金额,收/付款方式,交易状态", "2026-12-14 08:10:00,餐饮美食,便利蜂,a***@example.com,早餐,支出,12.50,余额宝,交易成功", "2026-12-14 19:00:00,日用百货,超市,/,日用品,支出,88.00,余额宝,交易成功",
    "2026-12-15 08:00:00,交通出行,地铁,/,地铁出行,支出,4.00,花呗,交易成功", "2026-12-15 12:00:00,转账红包,小明,/,转账,收入,50.00,余额宝,交易成功", "2026-12-16 09:00:00,投资理财,示例基金,/,余额宝-单次转入,不计收支,300.00,示例银行储蓄卡,交易成功"),
  [["便利蜂", 12.5, "spend"], ["超市", 88, "spend"], ["地铁", 4, "spend"], ["小明", 50, "income"], ["示例基金", 300, "transfer"]]],
  "WeChat, with purchases paid from 零钱通": [lines(
    "交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态", "2026-12-14 08:10:00,商户消费,便利蜂,早餐,支出,¥12.50,零钱通,支付成功", "2026-12-14 19:00:00,商户消费,海底捞,晚餐,支出,¥238.00,零钱,支付成功",
    "2026-12-15 12:00:00,转账,小明,/,收入,¥50.00,零钱通,已存入零钱通", "2026-12-16 09:00:00,转入零钱通-来自零钱,/,/,/,¥100.00,零钱,支付成功"),
  [["便利蜂", 12.5, "spend"], ["海底捞", 238, "spend"], ["小明", 50, "income"], ["/", 100, "transfer"]]],
  ...Object.fromEntries(["SAVINGS ACCOUNT", "SALARY ACCOUNT", "JOINT CREDIT CARD"].map((name): [string, [string, Expected[]]] => [`UK account its owner named ${name}`, [lines(
    "Date,Type,Description,Value,Balance,Account Name,Account Number", `14/12/2026,DD,COUNCIL TAX,-120.00,880.00,${name},000000-12345678`, `15/12/2026,BAC,ACME LTD SALARY,500.00,1380.00,${name},000000-12345678`, `16/12/2026,POS,TESCO,-12.50,1367.50,${name},000000-12345678`),
  [["COUNCIL TAX", 120, "spend"], ["ACME LTD SALARY", 500, "income"], ["TESCO", 12.5, "spend"]]]])),
  "Japanese card whose way to pay is a wallet that was charged": [lines("利用日,利用店名,支払方法,利用金額", "2026/12/14,ローソン,PayPayチャージ残高,540", "2026/12/15,ヨドバシ,カード1回払い,12800"),
    [["ローソン", 540, "spend"], ["ヨドバシ", 12800, "spend"]]],
  "a card that says Debit and Credit, with a reversal below zero": [lines("Date,Description,Type,Amount", ...Array.from({ length: 10 }, (_, i) => `2026-12-${String(i + 1).padStart(2, "0")},SHOP ${i},Debit,${i + 5}.50`),
    "2026-12-13,ACME SALARY,Credit,2000.00", "2026-12-14,SHOP 3,Debit,-7.50"),
  [...Array.from({ length: 10 }, (_, i): Expected => [`SHOP ${i}`, i + 5.5, "spend"]), ["ACME SALARY", 2000, "income"], ["SHOP 3", -7.5, "spend"]]],
  "Korean bank with 찾으신금액 and 맡기신금액": [lines("거래일시,적요,기재내용,찾으신금액,맡기신금액,거래후잔액", '2026-12-01 12:00:00,체크카드,스타벅스,"5,500",,"194,500"', '2026-12-25 09:00:00,급여,예시회사,,"3,000,000","3,194,500"'),
    [["체크카드", 5500, "spend"], ["급여", 3000000, "income"]]],
  "amounts without a sign beside a balance that shows which way they went": [lines("Date,Description,Amount,Balance", "2026-12-19,ACME LTD SALARY,1900.00,2031.00", "2026-12-21,CITY WATER,31.00,2000.00", "2026-12-22,CORNER CAFE,4.50,1995.50", "2026-12-23,J SMITH,20.00,2015.50"),
    [["ACME LTD SALARY", 1900, "income"], ["CITY WATER", 31, "spend"], ["CORNER CAFE", 4.5, "spend"], ["J SMITH", 20, "income"]]],
};

/** Purchases as minus with a balance that follows, and one more line whose words could be taken the wrong way. */
const purchases = Array.from({ length: 14 }, (_, i) => -(i + 5.5));
function bankWith(words: string, amount: number, merchant = "SHOP"): string {
  let balance = 3000;
  return lines("Date,Description,Amount,Balance", ...[...purchases, amount].map((value, i) => { balance += value; return `2026-12-${String(i + 1).padStart(2, "0")},${value === amount ? words : `${merchant} ${i}`},${value.toFixed(2)},${balance.toFixed(2)}`; }));
}
const bought = purchases.map((value, i): Expected => [`SHOP ${i}`, -value, "spend"]);
const TRICKY: Record<string, [string, Expected[]]> = {
  "a bank account that pays into a pension": [bankWith("NEST PENSION", -50), [...bought, ["NEST PENSION", 50, "spend"]]],
  "a bank account that pays a national pension": [bankWith("国民年金保険料", -16980), [...bought, ["国民年金保険料", 16980, "spend"]]],
  "a bank account with a faster payment coming in": [bankWith("FASTER PAYMENT J SMITH", 250), [...bought, ["FASTER PAYMENT J SMITH", 250, "income"]]],
  "a bank account with a 振込 coming in": [bankWith("振込 カ）アクメ", 300000), [...bought, ["振込 カ）アクメ", 300000, "income"]]],
  "a bank account with a tax adviser's fee": [bankWith("TAX REFUND SERVICE FEE", -15), [...bought, ["TAX REFUND SERVICE FEE", 15, "spend"]]],
  "a bank account with a Lohnsteuerhilfe": [bankWith("Lohnsteuerhilfe e.V.", -90), [...bought, ["Lohnsteuerhilfe e.V.", 90, "spend"]]],
  "a bank account with more received than spent": [lines("Date,Description,Amount,Balance", "2026-12-01,ACME SALARY,2000.00,3000.00", "2026-12-02,FASTER PAYMENTS RECEIPT ANA,20.00,3020.00", "2026-12-03,FASTER PAYMENTS RECEIPT BEN,30.00,3050.00", "2026-12-04,FASTER PAYMENTS RECEIPT CAM,40.00,3090.00", "2026-12-05,CAFE,-4.50,3085.50"),
    [["ACME SALARY", 2000, "income"], ["FASTER PAYMENTS RECEIPT ANA", 20, "income"], ["FASTER PAYMENTS RECEIPT BEN", 30, "income"], ["FASTER PAYMENTS RECEIPT CAM", 40, "income"], ["CAFE", 4.5, "spend"]]],
  "a card with debit, credit and what is owed": [lines("Date,Description,Debit,Credit,Balance", "2026-12-14,STARBUCKS,4.50,,1204.50", "2026-12-15,AMAZON,45.00,,1249.50", "2026-12-16,PAYMENT RECEIVED THANK YOU,,500.00,749.50"),
    [["STARBUCKS", 4.5, "spend"], ["AMAZON", 45, "spend"], ["PAYMENT RECEIVED THANK YOU", 500, "transfer"]]],
  "a card without a header, with debit, credit and what is owed": [lines("12/14/2026,STARBUCKS,4.50,,1204.50", "12/15/2026,AMAZON,45.00,,1249.50", "12/16/2026,PAYMENT - THANK YOU,,500.00,749.50", "12/17/2026,LOBLAWS,55.00,,804.50"),
    [["STARBUCKS", 4.5, "spend"], ["AMAZON", 45, "spend"], ["PAYMENT - THANK YOU", 500, "transfer"], ["LOBLAWS", 55, "spend"]]],
  "a card with one signed amount and what is owed": [lines("Date,Description,Amount,Balance", "2026-12-14,COLES,4.50,1204.50", "2026-12-15,KMART,45.00,1249.50", "2026-12-16,PAYMENT RECEIVED THANK YOU,-500.00,749.50", "2026-12-17,ALDI,20.00,769.50"),
    [["COLES", 4.5, "spend"], ["KMART", 45, "spend"], ["PAYMENT RECEIVED THANK YOU", 500, "transfer"], ["ALDI", 20, "spend"]]],
  "one signed column called Debit/Credit": [lines("Date,Description,Debit/Credit,Balance", "2026-12-14,TESCO,-12.50,1987.50", "2026-12-15,GREGGS,-4.20,1983.30", "2026-12-16,ACME LTD SALARY,2000.00,3983.30"),
    [["TESCO", 12.5, "spend"], ["GREGGS", 4.2, "spend"], ["ACME LTD SALARY", 2000, "income"]]],
  "one signed column called 收入/支出": [lines("日期,摘要,收入/支出,余额", "2026-12-14,便利店,-12.50,1987.50", "2026-12-15,超市,-4.20,1983.30", "2026-12-16,工资,2000.00,3983.30"),
    [["便利店", 12.5, "spend"], ["超市", 4.2, "spend"], ["工资", 2000, "income"]]],
  "one signed column called Money In/Out, with purchases only": [lines("Date,Description,Money In/Out", "2026-12-14,TESCO,-12.50", "2026-12-15,GREGGS,-4.20"), [["TESCO", 12.5, "spend"], ["GREGGS", 4.2, "spend"]]],
  "a Brazilian account with D/C": [lines("Data;Histórico;Valor;D/C", "14/12/2026;PADARIA;8,00;D", "15/12/2026;PIX RECEBIDO;500,00;C", "16/12/2026;MERCADO;45,00;D", "17/12/2026;SALARIO EXEMPLO;4.500,00;C"),
    [["PADARIA", 8, "spend"], ["PIX RECEBIDO", 500, "income"], ["MERCADO", 45, "spend"], ["SALARIO EXEMPLO", 4500, "income"]]],
  "a Spanish account with Cargo and Abono": [lines("Fecha;Concepto;Tipo;Importe", "14/12/2026;PANADERIA;Cargo;8,00", "15/12/2026;NOMINA EJEMPLO;Abono;1.500,00", "16/12/2026;MERCADO;Cargo;45,00"),
    [["PANADERIA", 8, "spend"], ["NOMINA EJEMPLO", 1500, "income"], ["MERCADO", 45, "spend"]]],
  "a Japanese account with 入払区分": [lines("取引日,入払区分,取引金額,摘要", "2026/12/14,出金,540,ローソン", "2026/12/15,入金,300000,給与 アクメ", "2026/12/16,出金,8200,東京電力"),
    [["ローソン", 540, "spend"], ["給与 アクメ", 300000, "income"], ["東京電力", 8200, "spend"]]],
  "a German account with S and H in a column without a name": [lines("Buchungstag;Verwendungszweck;Umsatz;", "14.12.2026;Bäckerei;3,50;S", "15.12.2026;Lohn Beispiel GmbH;2.900,00;H", "16.12.2026;Miete;850,00;S"),
    [["Bäckerei", 3.5, "spend"], ["Lohn Beispiel GmbH", 2900, "income"], ["Miete", 850, "spend"]]],
  "a foreign amount before the local one": [lines("Transaction Date,Description,Transaction Amount(Foreign),Transaction Amount(Local)", "2026-12-14,TOKYO HOTEL,12000.00,105.40", "2026-12-15,KYOTO CAFE,800.00,7.10"), [["TOKYO HOTEL", 105.4, "spend"], ["KYOTO CAFE", 7.1, "spend"]]],
  "a fee before the total": [lines("Date,Merchant,Fee Amount,Total Amount", "2026-12-14,HOTEL,0.55,120.55", "2026-12-15,CAFE,0.10,7.10"), [["HOTEL", 120.55, "spend"], ["CAFE", 7.1, "spend"]]],
  "交易金额 before 入账金额": [lines("交易日期,交易描述,交易币种,交易金额,入账金额", "2026-12-14,TOKYO HOTEL,JPY,12000.00,560.00", "2026-12-15,KYOTO CAFE,JPY,800.00,38.20"), [["TOKYO HOTEL", 560, "spend", null], ["KYOTO CAFE", 38.2, "spend", null]]],
  "現地通貨金額 before ご利用金額": [lines("ご利用日,ご利用店名,現地通貨金額,ご利用金額", "2026/12/14,NEW YORK HOTEL,120.00,19800", "2026/12/15,NEW YORK CAFE,8.00,1320"), [["NEW YORK HOTEL", 19800, "spend"], ["NEW YORK CAFE", 1320, "spend"]]],
  "withdrawals and lodgements with zeros": [lines("Date,Details,Withdrawals,Lodgements,Balance", "2026-12-14,TESCO,12.50,0.00,1987.50", "2026-12-15,ACME SALARY,0.00,2000.00,3987.50"), [["TESCO", 12.5, "spend"], ["ACME SALARY", 2000, "income"]]],
  "Retiros and Depósitos with zeros": [lines("Fecha,Descripción,Retiros,Depósitos,Saldo", "2026-12-14,PANADERIA,12.50,0.00,1987.50", "2026-12-15,NOMINA EJEMPLO,0.00,2000.00,3987.50"), [["PANADERIA", 12.5, "spend"], ["NOMINA EJEMPLO", 2000, "income"]]],
  "借方金额 and 贷方金额 with zeros": [lines("交易日期,摘要,借方金额,贷方金额,余额", "2026-12-14,便利店,12.50,0.00,1987.50", "2026-12-15,工资,0.00,2000.00,3987.50"), [["便利店", 12.5, "spend"], ["工资", 2000, "income"]]],
  "a Korean bank with 지급금액 and 입금금액": [lines("거래일자,적요,지급금액,입금금액,잔액", "2026-12-14,스타벅스,5500,0,194500", "2026-12-15,급여,0,3000000,3194500"), [["스타벅스", 5500, "spend"], ["급여", 3000000, "income"]]],
  "card bills paid from a Japanese account": [lines("日付,摘要,出金,入金,残高", "2026/12/01,楽天カード 引落,52000,,248000", "2026/12/02,三井住友カード 支払,30000,,218000", "2026/12/03,デビットカード 支払 ローソン,540,,217460", "2026/12/04,ボーナス,,400000,617460"),
    [["楽天カード 引落", 52000, "transfer"], ["三井住友カード 支払", 30000, "transfer"], ["デビットカード 支払 ローソン", 540, "spend"], ["ボーナス", 400000, "income"]]],
  "card bills paid from an English account": [lines("Date,Description,Amount,Balance", "2026-12-01,DIRECT DEBIT PAYMENT TO BARCLAYCARD,-120.00,1880.00", "2026-12-02,BILL PAYMENT TO AMERICAN EXPRESS,-80.00,1800.00", "2026-12-03,PAYMENT TO VISA CARD 4242,-60.00,1740.00", "2026-12-04,APPLECARD GSBANK PAYMENT,-40.00,1700.00", "2026-12-05,CARD PAYMENT TO TESCO,-12.50,1687.50", "2026-12-06,DISCOVER E-PAYMENT,-30.00,1657.50"),
    [["DIRECT DEBIT PAYMENT TO BARCLAYCARD", 120, "transfer"], ["BILL PAYMENT TO AMERICAN EXPRESS", 80, "transfer"], ["PAYMENT TO VISA CARD 4242", 60, "transfer"], ["APPLECARD GSBANK PAYMENT", 40, "transfer"], ["CARD PAYMENT TO TESCO", 12.5, "spend"], ["DISCOVER E-PAYMENT", 30, "transfer"]]],
  "subscriptions and loans named like a card": [lines("Date,Description,Amount,Balance", "2026-12-01,RECURRING PAYMENT AUTHORIZED ON 12/20 DISCOVERYPLUS.COM,-10.99,1989.01", "2026-12-02,CAPITAL ONE AUTO FINANCE PYMT,-310.00,1679.01", "2026-12-03,DISCOVER PERSONAL LOAN PAYMENT,-200.00,1479.01"),
    [["RECURRING PAYMENT AUTHORIZED ON 12/20 DISCOVERYPLUS.COM", 10.99, "spend"], ["CAPITAL ONE AUTO FINANCE PYMT", 310, "spend"], ["DISCOVER PERSONAL LOAN PAYMENT", 200, "spend"]]],
  "a refund named in the type column": [lines("Date,Type,Description,Amount,Balance", "2026-12-01,CARD_PAYMENT,Amazon,-45.00,1955.00", "2026-12-02,CARD_REFUND,Amazon,20.00,1975.00", "2026-12-03,TRANSFER,Ana,30.00,2005.00"), [["Amazon", 45, "spend"], ["Amazon", -20, "spend"], ["Ana", 30, "income"]]],
  "refunds in other words": [lines("Date,Description,Amount,Balance", "2026-12-01,CAFE,-4.50,1995.50", "2026-12-02,AMAZON RETURN,20.00,2015.50", "2026-12-03,DEVOLUCION COMPRA,10.00,2025.50", "2026-12-04,返品 ヨドバシ,30.00,2055.50", "2026-12-05,카드취소,5.00,2060.50"),
    [["CAFE", 4.5, "spend"], ["AMAZON RETURN", -20, "spend"], ["DEVOLUCION COMPRA", -10, "spend"], ["返品 ヨドバシ", -30, "spend"], ["카드취소", -5, "spend"]]],
  "account numbers beside a plain amount": [lines("Date,Debit Account,Credit Account,Amount,Description", "2026-12-14,12345678,87654321,45.00,TESCO", "2026-12-15,12345678,11223344,8.00,CAFE"), [["TESCO", 45, "spend"], ["CAFE", 8, "spend"]]],
  "decimals split by a comma that isn't quoted": [lines("Date,Description,Amount", "14.12.2026,REWE,-3,50", "15.12.2026,EDEKA,-44,20"), [["REWE", 3.5, "spend"], ["EDEKA", 44.2, "spend"]]],
  "thousands split by a comma that isn't quoted": [lines("Date,Description,Amount", "2026-12-14,RENT,-1,250.00", "2026-12-15,TESCO,-4.20", "2026-12-16,LIDL,-5.00"), [["RENT", 1250, "spend"], ["TESCO", 4.2, "spend"], ["LIDL", 5, "spend"]]],
  "thousands split in the amount and the balance": [lines("Date,Description,Amount,Balance", "2026-12-14,RENT,-1,250.00,3,750.00", "2026-12-15,TESCO,-4.20,3,745.80", "2026-12-16,BONUS PAYROLL,1,250,000.00,1,253,745.80", "2026-12-17,CAR,-1,253,000.00,745.80"),
    [["RENT", 1250, "spend"], ["TESCO", 4.2, "spend"], ["BONUS PAYROLL", 1250000, "income"], ["CAR", 1253000, "spend"]]],
  "yen in thousands split by a comma that isn't quoted": [lines("日付,摘要,出金,入金,残高", "2026/12/14,家賃,85,000,,200,000", "2026/12/15,ローソン,540,,199,460"), [["家賃", 85000, "spend"], ["ローソン", 540, "spend"]]],
  "thousands split below an introduction with dates": [lines("Period,2026-12-01,2026-12-31", "", "Date,Description,Amount", "2026-12-14,RENT,-1,250.00", "2026-12-15,TESCO,-4.20"), [["RENT", 1250, "spend"], ["TESCO", 4.2, "spend"]]],
  "a decimal comma and four decimals": [lines("Datum;Text;Betrag", "2026-12-14;REWE;-12,5000", "2026-12-15;LIDL;-3,1000"), [["REWE", 12.5, "spend"], ["LIDL", 3.1, "spend"]]],
  "a decimal point and four decimals": [lines("Datum;Text;Betrag", "2026-12-14;REWE;-12.5000", "2026-12-15;LIDL;-1,203.1000"), [["REWE", 12.5, "spend"], ["LIDL", 1203.1, "spend"]]],
  "a yen sign that arrives as a backslash": [lines("利用日,利用店名,利用金額", "2026/12/14,ローソン,\\540", '2026/12/15,ヨドバシ,"\\12,800"'), [["ローソン", 540, "spend"], ["ヨドバシ", 12800, "spend"]]],
  "an Indian account that writes Dr. and Cr.": [lines("Date,Particulars,Amount,Description", "2026-12-14,x,450.00 Dr.,GROCER", "2026-12-15,x,9000.00 Cr.,ACME SALARY"), [["GROCER", 450, "spend"], ["ACME SALARY", 9000, "income"]]],
  "lines that never went through": [lines("Type,Started Date,Description,Amount,State,Balance", "CARD_PAYMENT,2026-12-14,Cafe,-4.50,COMPLETED,95.50", "CARD_PAYMENT,2026-12-15,Hotel,-90.00,REVERTED,", "CARD_PAYMENT,2026-12-16,Kiosk,-3.00,COMPLETED,92.50"), [["Cafe", 4.5, "spend"], ["Kiosk", 3, "spend"]]],
};
describe("statements with words or columns that could mislead", () => {
  it.each(Object.entries(TRICKY))("%s", (_, [text, expected]) => {
    const { rows, doubts, reading, columns } = read(text);
    const short = rows.map((r, i) => [r.merchant, r.amount, r.kind, ...(expected[i]?.length === 4 ? [r.currency] : [])]);
    expect({ short, doubts }, JSON.stringify({ reading, columns })).toEqual({ short: expected, doubts: [] });
  });
});

describe("statements that say what they mean", () => {
  it.each(Object.entries(CLEAR))("%s", (_, [text, expected]) => {
    const { rows, doubts, reading, columns } = read(text);
    const short = rows.map((r, i) => [r.merchant, r.amount, r.kind, ...(expected[i]?.length === 4 ? [r.currency] : [])]);
    expect({ short, doubts }, JSON.stringify({ reading, columns })).toEqual({ short: expected, doubts: [] });
  });
});

const UNCLEAR: Record<string, [string, Doubt[]]> = {
  "two columns of amounts under names nobody knows": [lines("Date,Description,Alpha,Beta", "2026-12-01,CAFE,4.50,19.20", "2026-12-02,SHOES,60.00,7.30", "2026-12-03,MARKET,32.10,88.00"), ["amount"]],
  "one known column that is empty where another isn't": [lines("Date,Description,Amount,Sisään", "2026-12-01,CAFE,4.50,", "2026-12-02,ACME,,2000.00"), ["amount"]],
  "no header and two columns of amounts that don't add up": [lines("2026-12-01,CAFE,4.50,19.20", "2026-12-02,SHOES,60.00,7.30", "2026-12-03,MARKET,32.10,88.00"), ["amount"]],
  "mostly plus with a minus or two and no words to go by": [lines("Date,Description,Amount", "2026-12-01,ALPHA,40.00", "2026-12-02,BETA,60.00", "2026-12-03,GAMMA,-10.00", "2026-12-04,DELTA,25.00"), ["spending"]],
  "only plus, although a salary is among them": [lines("Date,Description,Amount", "2026-12-01,CAFE,4.50", "2026-12-02,ACME SALARY,2000.00"), ["spending"]],
  "only plus beside a balance that doesn't follow the amounts": [lines("Date,Description,Amount,Balance", "2026-12-01,CAFE,4.50,100.00", "2026-12-02,SHOES,60.00,90.00", "2026-12-03,MARKET,32.10,70.00"), ["spending"]],
  "words that contradict each other": [lines("Date,Description,Amount", "2026-12-01,CARD PAYMENT TO CAFE,-4.50", "2026-12-02,ACME SALARY,-2000.00"), ["spending"]],
  "money in that could be income or a refund": [lines("Date,Description,Debit,Credit", "2026-12-01,CAFE,4.50,", "2026-12-02,SHOE STORE,,60.00"), ["account"]],
  "purchases as minus and money in without a word": [lines("Date,Description,Amount", "2026-12-01,CAFE,-4.50", "2026-12-02,MARKET,-32.10", "2026-12-03,SHOE STORE,60.00"), ["account"]],
  "a card whose bill is paid by direct debit, in words that say nothing else": [lines("Date,Description,Amount", "2026-12-14,TESCO,12.50", "2026-12-15,AMAZON,30.00", "2026-12-16,GREGGS,4.20", "2026-12-17,DIRECT DEBIT PAYMENT,-300.00"), ["spending"]],
  "a card with what is owed and no word for its payment": [lines("Date,Description,Amount,Balance", "2026-12-14,COLES,4.50,1204.50", "2026-12-15,KMART,45.00,1249.50", "2026-12-16,ONLINE PAYMENT,-500.00,749.50", "2026-12-17,ALDI,20.00,769.50"), ["spending"]],
  "two amounts whose names don't say which was charged": [lines("Date,Description,Amount One,Amount Two", "2026-12-14,HOTEL,12000.00,105.40", "2026-12-15,CAFE,800.00,7.10"), ["amount"]],
  "a type column with two words nobody knows": [lines("Date,Description,Type,Amount", "2026-12-14,CAFE,Ulos,4.50", "2026-12-15,ACME,Sisään,2000.00"), ["spending"]],
  "a type column where only the word for money in is known": [lines("Date,Description,Kind,Amount", "2026-12-14,CAFE,Ulos,4.50", "2026-12-15,ACME,Ulos,45.00", "2026-12-16,ACME,CR,2000.00"), ["spending"]],
  "money in only, under a name nobody knows beside an empty column": [lines("Date,Transaction Details,Alpha,Beta", "12/14/2026,TRANSFER,,50.00", "12/16/2026,TRANSFER,,2100.00"), ["amount"]],
  "two columns called Amount with nothing to tell them apart": [lines("Date,Description,Amount,Amount", "2026-12-14,HOTEL,12000.00,620.00", "2026-12-15,CAFE,800.00,41.30"), ["amount"]],
  "one known money column beside another of amounts": [lines("Date,Merchant,Withdrawn,Whatever", "2026-12-14,CAFE,4.50,12.10", "2026-12-15,MARKET,32.10,7.00").replace("Withdrawn", "Withdrawal"), ["amount"]],
  "bills on two fixed days of each month": [lines("Date,Description,Amount", ...Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, "0")).flatMap(month => [`01/${month}/2026,RENT,-850.00`, `02/${month}/2026,COUNCIL TAX,-120.00`])), ["order"]],
  "a decimal comma that could belong to either amount": [lines("Date,Description,Amount,Balance", "14.12.2026,REWE,-3,50,20", "15.12.2026,EDEKA,-4,30,10"), ["amount"]],
  "one incoming line that thanks someone by name": [lines("Date,Description,Amount", "2026-12-14,LIDL,-18.20", "2026-12-15,R PATEL RENT,-900.00", "2026-12-16,NORTHWIND LTD,2100.00", "2026-12-17,SAM LEE THANK YOU,40.00", "2026-12-18,OCTOPUS ENERGY,-31.00"), ["account"]],
  "a client who pays online, without a balance": [lines("Date,Description,Amount", "2026-12-14,TARGET,-60.00", "2026-12-15,CLIENT LLC WEB PMT,900.00", "2026-12-16,VERIZON,-80.00", "2026-12-17,ZELLE FROM BOB,50.00", "2026-12-18,CITY WATER,-31.00"), ["account"]],
  "a refund sent to a friend, in a short file": [lines("Date,Description,Amount", "2026-12-14,LIDL,-18.20", "2026-12-15,SAM LEE REFUND,-20.00", "2026-12-16,ALDI,-9.10", "2026-12-17,NORTHWIND LTD,2100.00"), ["spending"]],
  "a reference number beside charges that are all the same": [lines("2026-12-05,10023451,NETFLIX,-9.99", "2026-11-05,10023397,NETFLIX,-9.99"), ["amount"]],
  "the same day every month": [lines("Date,Description,Amount", "01/08/2026,RENT,-850.00", "01/09/2026,RENT,-850.00", "01/10/2026,RENT,-850.00"), ["order"]],
  "dates that could be either way round": [lines("Date,Description,Amount", "05/06/2026,CAFE,-4.50"), ["order"]],
};
describe("statements that leave something open", () => {
  it.each(Object.entries(UNCLEAR))("asks about %s", (_, [text, expected]) => {
    const { doubts, reading, columns } = read(text);
    expect(doubts, JSON.stringify({ reading, columns })).toEqual(expected);
  });
  it("stops asking once it is answered, and reads the lines that way", () => {
    const [text] = UNCLEAR["money in that could be income or a refund"];
    expect(read(text, { account: "card" })).toMatchObject({ doubts: [], short: [["CAFE", 4.5, "spend"], ["SHOE STORE", -60, "spend"]] });
    expect(read(text, { account: "bank" })).toMatchObject({ doubts: [], short: [["CAFE", 4.5, "spend"], ["SHOE STORE", 60, "income"]] });
    const [plus] = UNCLEAR["mostly plus with a minus or two and no words to go by"];
    expect(read(plus, { spending: "positive" }).short).toEqual([["ALPHA", 40, "spend"], ["BETA", 60, "spend"], ["GAMMA", -10, "spend"], ["DELTA", 25, "spend"]]);
    expect(read(plus, { spending: "negative", account: "bank" }).short).toEqual([["ALPHA", 40, "income"], ["BETA", 60, "income"], ["GAMMA", 10, "spend"], ["DELTA", 25, "income"]]);
  });
});

describe("debits and credits that are both plain numbers", () => {
  const debits = Array.from({ length: 15 }, (_, i) => `2026-12-${String(i + 1).padStart(2, "0")},SHOP ${i},Debit,${i + 5}.50`);
  const credits = ["2026-12-16,NORTHWIND LTD,Credit,2000.00", "2026-12-17,J SMITH,Credit,20.00"];
  const file = (...more: string[]) => lines("Date,Description,Type,Amount", ...debits, ...credits, ...more);
  it("go by their names, and a minus takes one back", () => {
    const more = ["2026-12-18,J SMITH,Credit,-20.00", "2026-12-18,SHOP 3,Debit,-7.50"];
    // Without a word for it a credit may be income or a refund, as it is in the same file without the minus.
    expect(read(file()).doubts).toEqual(["account"]);
    expect(read(file(...more)).doubts).toEqual(["account"]);
    const { doubts, short } = read(file(...more), { account: "bank" });
    expect({ doubts, short: short.slice(14) }).toEqual({ doubts: [], short: [["SHOP 14", 19.5, "spend"], ["NORTHWIND LTD", 2000, "income"], ["J SMITH", 20, "income"], ["J SMITH", 20, "spend"], ["SHOP 3", -7.5, "spend"]] });
  });
  it("go by their names when there are more credits than debits", () => {
    const { doubts, short } = read(lines("Date,Description,Type,Amount", "2026-12-01,CAFE,Debit,4.50", "2026-12-02,MARKET,Debit,32.10", ...Array.from({ length: 10 }, (_, i) => `2026-12-${i + 10},CLIENT ${i} PAYROLL,Credit,90.00`), "2026-12-21,CLIENT 3 PAYROLL,Credit,-90.00"));
    expect({ doubts, short: [...short.slice(0, 3), short.at(-1)] }).toEqual({ doubts: [], short: [["CAFE", 4.5, "spend"], ["MARKET", 32.1, "spend"], ["CLIENT 0 PAYROLL", 90, "income"], ["CLIENT 3 PAYROLL", 90, "spend"]] });
  });
  it("leave a line whose word isn't known to the user", () => {
    expect(read(file("2026-12-18,EXAMPLE LTD,Whatever,-30.00"), { account: "bank" }).rows.at(-1)).toMatchObject({ merchant: "EXAMPLE LTD", amount: 30, unsure: true });
  });
});

describe("a card's own statement", () => {
  const card = (words: string, amount = "500.00") => read(lines("Date,Description,Debit,Credit", "2026-12-14,CAFE,65.00,", `2026-12-15,${words},,${amount}`), { account: "card" }).short[1];
  it.each(["BPAY", "DIRECT DEBIT - BARCLAYS", "DIRECTPAY FULL BALANCE", "Pagamento recebido", "PAGO RECIBIDO", "PAIEMENT MERCI", "선결제", "Per Lastschrift dankend erhalten", "ONLINE PAYMENT", "口座振替"])("knows %s as its bill being paid", words => {
    expect(card(words)).toEqual([words, 500, "transfer"]);
  });
  it.each(["GUTSCHRIFT ZALANDO", "AMAZON", "SHOE STORE RETURN"])("takes %s off spending", words => {
    expect(card(words)).toEqual([words, -500, "spend"]);
  });
  it("reads a German card paid by direct debit", () => {
    expect(read(lines("Datum;Beschreibung;Betrag", "14.12.2026;REWE;-42,50", "15.12.2026;EDEKA;-10,00", "16.12.2026;Per Lastschrift dankend erhalten;300,00"))).toMatchObject({ doubts: [], short: [["REWE", 42.5, "spend"], ["EDEKA", 10, "spend"], ["Per Lastschrift dankend erhalten", 300, "transfer"]] });
  });
});

/** An account whose balance goes down with a purchase, and a few more lines, each with what it should become. */
type Said = [words: string, amount: number, kind: Expected[2] | "refund"];
function account(...said: Said[]) {
  let balance = 90_000;
  const all: Said[] = [["CAFE", -4.5, "spend"], ...said, ["MARKET", -32.1, "spend"], ["GREGGS", -4.2, "spend"]];
  const text = lines("Date;Description;Amount;Balance", ...all.map(([words, amount], i) => { balance += amount; return `2026-${i < 28 ? 11 : 12}-${String(i % 28 + 1).padStart(2, "0")};${words};${amount.toFixed(2)};${balance.toFixed(2)}`; }));
  return { text, expected: all.map(([words, amount, kind]): Expected => [words, kind === "refund" ? -amount : Math.abs(amount), kind === "refund" ? "spend" : kind]) };
}
const both = (kind: Said[2], ...words: string[]) => words.map((word): Said => [word, -150, kind]);
const back = (kind: Said[2], ...words: string[]) => words.map((word): Said => [word, 150, kind]);
describe("a bank account's own words", () => {
  const MOVED = ["TRANSFER TO SAVINGS", "TRANSFER FROM SAVINGS", "INTERNAL TRANSFER", "Übertrag auf Sparkonto", "Umbuchung Tagesgeld", "VIREMENT VERS LIVRET A", "TRASPASO ENTRE CUENTAS PROPIAS", "GIROCONTO", "NAAR SPAARREKENING", "定期預金 振替", "PayPayチャージ", "モバイルSuicaチャージ", "余额宝转入", "本人账户互转", "적금 이체"];
  it.each([
    ["moves to and from one's own accounts", [...both("transfer", ...MOVED.filter(words => !words.includes("FROM"))), ...back("transfer", ...MOVED)]],
    ["interest and shops with the same words", [...back("income", "INTEREST FROM SAVINGS ACCOUNT", "Zinsen Tagesgeld", "INTERETS LIVRET A", "定期預金 利息", "余额宝收益", "적금 이자", "TRANSFER FROM ANA PEREZ"), ...both("spend", "SAVERS HEALTH AND BEAUTY", "SAVINGS CLUB MEMBERSHIP", "TOP UP GIFFGAFF", "VODAFONE TOPUP", "EVチャージ", "チャーシュー麺", "定期券", "TRANSFER TO ANA PEREZ")]],
    ["credit card bills", both("transfer", "BARCLAYCARD", "AMERICAN EXPRESS", "HSBC CREDIT CARD", "MBNA LIMITED", "CAPITAL ONE", "TRANSFER TO CREDIT CARD 1234", "CITI CARD PAYMENT", "CHASE CARD PAYMENT", "CC PYMT", "VISA-Abrechnung", "Ausgleich Kreditkarte", "LIQUIDACION TARJETA CREDITO", "RECIBO TARJETA CREDITO", "INCASSO CREDITCARD ICS", "口座振替 JCB", "口座振替 ラクテンカ－ドサ－ビス", "信用卡自动扣款", "삼성카드 결제대금", "DISCOVER E-PAYMENT", "DISCOVER BANK ONLINE PAYMENT", "AMEX EPAYMENT ACH PMT")],
    ["purchases that sound like card bills", both("spend", "AMERICAN EXPRESS TRAVEL", "AMEX TRAVEL", "CREDIT CARD FEE", "MONTHLY CREDIT CARD FEE PAYMENT", "PAIEMENT CARTE FNAC", "PAGO CON TARJETA ZARA", "BIRTHDAY CARD COMPANY", "APPLE PAY VISA 4242 LIDL", "GOOGLE PAY DISCOVER BOOKS", "DISCOVER CARS PAYMENT", "PAGAMENTO CON CARTA DI CREDITO COOP", "ギフトカード 支払", "ポケモンカードショップ 支払", "カードローン 返済 引落", "クレジットカード年会費 引落")],
    ["refunds", back("refund", "PURCHASE RETURN AUTHORIZED ON 12/03 TARGET", "CHARGEBACK HOTEL", "MERCHANDISE CREDIT", "Rückzahlung Beispiel", "Retoure Zalando", "Stornierung Bahn", "ANNULATION SNCF", "RETOUR ZARA", "ANULACION COMPRA", "TERUGBETALING BOL.COM", "払戻 JR", "撤销 便利蜂", "冲正 便利蜂", "반품 쿠팡", "COUNCIL TAX REFUND", "KFZ-STEUER ERSTATTUNG", "TAX FREE REFUND GLOBAL BLUE")],
    ["income tax that comes back", back("income", "HMRC TAX REFUND", "Steuererstattung Finanzamt", "DEVOLUCION AEAT RENTA", "REMBOURSEMENT IMPOTS", "RIMBORSO IRPEF", "国税還付金", "CHILD BENEFIT", "J SMITH")],
    ["outgoing lines with words for income and refunds", both("spend", "Restaurant Iserlohn", "SEWAGE SERVICES", "REMBOURSEMENT PRET IMMO", "COMISION CUENTA NOMINA", "SNCF ALLER RETOUR", "Rückzahlung Kredit", "HMRC SELF ASSESSMENT", "Lohnsteuerhilfe e.V.")],
  ] as [string, Said[]][])("tells %s apart", (_, said) => {
    const { text, expected } = account(...said);
    const { short, doubts, reading } = read(text);
    expect({ short, doubts, account: reading.account }).toEqual({ short: expected, doubts: [], account: "bank" });
  });
  it.each(["REMBOURSEMENT PRET IMMO", "Restaurant Iserlohn", "SEWAGE SERVICES", "NANNY SALARY", "SNCF ALLER RETOUR", "VIR REMBOURSEMENT MARIE", "SAM LEE THANK YOU"])("never turns a file around because of %s", words => {
    const { short, doubts } = read(lines("Date,Description,Amount", `2026-12-01,${words},-120.00`, "2026-12-02,CARREFOUR,-32.10", "2026-12-03,VIR MAIRIE DE LYON,2100.00", "2026-12-04,BOULANGERIE,-3.20"));
    expect(doubts.includes("spending") || short[1][1] === 32.1, JSON.stringify({ short, doubts })).toBe(true);
  });
  it("keeps a salary as income when a friend says thank you", () => {
    const { short } = read(lines("Date,Description,Amount,Balance", "2026-12-13,R PATEL RENT,-900.00,1000.00", "2026-12-14,LIDL,-18.20,981.80", "2026-12-14,OCTOPUS ENERGY,-31.00,950.80", "2026-12-14,ALDI,-10.00,940.80", "2026-12-15,NORTHWIND LTD,2100.00,3040.80", "2026-12-16,SAM LEE THANK YOU,40.00,3080.80", "2026-12-17,PAYMENT RECEIVED SAM LEE,40.00,3120.80"));
    expect(short.slice(3)).toEqual([["ALDI", 10, "spend"], ["NORTHWIND LTD", 2100, "income"], ["SAM LEE THANK YOU", 40, "income"], ["PAYMENT RECEIVED SAM LEE", 40, "income"]]);
  });
});

describe("words on a card", () => {
  it.each(["SU PAGO - GRACIAS", "ABONO PAGO TARJETA", "PRELEVEMENT AUTOMATIQUE", "ADDEBITO IN C/C", "ADDEBITO SU CONTO CORRENTE", "GEINCASSEERD VORIG SALDO", "BETALING ONTVANGEN", "口座引落", "AUSGLEICH", "TRANSFER FROM CHECKING", "납부", "DIRECT DEBIT PAYMENT", "Payment Thank You-Mobile", "ONLINE PAYMENT 1234567890 FROM CHK 4321"])("takes %s as its bill, whichever way it writes purchases", words => {
    for (const [sign, spending] of [["", "positive"], ["-", "negative"]] as const) {
      const { short } = read(lines("Date,Description,Amount", `2026-12-14,CAFE,${sign}65.00`, `2026-12-15,HOTEL,${sign}90.00`, `2026-12-16,${words},${sign ? "" : "-"}640.00`), { account: "card", spending });
      expect(short[2]).toEqual([words, 640, "transfer"]);
    }
  });
  it.each(["PAYMENT THANK YOU", "Payment Thank You-Mobile", "AUTOMATIC PAYMENT - THANK YOU", "DIRECTPAY FULL BALANCE THANK YOU", "PAYMENT RECEIVED - THANK YOU", "ONLINE PAYMENT", "WEB PMT", "MOBILE PYMT", "CAPITAL ONE MOBILE PYMT", "AUTOPAY PYMT 1234", "ONLINE PAYMENT 1234567890 FROM CHK 4321"])("knows a card by %s", words => {
    const { doubts, reading, short } = read(lines("Date,Description,Amount", "2026-12-14,CAFE,-65.00", "2026-12-15,HOTEL,-90.00", "2026-12-16,SHOES,-30.00", `2026-12-17,${words},150.00`, "2026-12-18,SHOES REFUND,30.00"));
    expect({ doubts, account: reading.account, short: short.slice(3) }).toEqual({ doubts: [], account: "card", short: [[words, 150, "transfer"], ["SHOES REFUND", -30, "spend"]] });
  });
  it("takes a refund off spending when the shop has Payments in its name", () => {
    const { short } = read(lines("Date,Description,Amount", "2026-12-14,AMAZON PAYMENTS UK,20.00", "2026-12-15,HOTEL,90.00", "2026-12-16,AMAZON PAYMENTS UK,-20.00", "2026-12-17,PAYMENT RECEIVED - THANK YOU,-150.00"));
    expect(short).toEqual([["AMAZON PAYMENTS UK", 20, "spend"], ["HOTEL", 90, "spend"], ["AMAZON PAYMENTS UK", -20, "spend"], ["PAYMENT RECEIVED - THANK YOU", 150, "transfer"]]);
  });
  it("counts interest on purchases as spending", () => {
    const { short, doubts } = read(lines("Date,Description,Type,Amount", "2026-12-14,HOTEL,Purchase,300.00", "2026-12-15,INTEREST CHARGE ON PURCHASES,Interest,22.10", "2026-12-16,LATE FEE,Fee,5.00"));
    expect({ short, doubts }).toEqual({ doubts: [], short: [["HOTEL", 300, "spend"], ["INTEREST CHARGE ON PURCHASES", 22.1, "spend"], ["LATE FEE", 5, "spend"]] });
  });
});

describe("a column that says which way the money went", () => {
  it.each([["DB/CR", "DB", "CR"], ["Sign", "-", "+"], ["+/-", "-", "+"], ["Type", "Debet", "Kredit"], ["Type", "Charge", "Credit"], ["D/K", "D", "K"], ["Typ", "Belastung", "Gutschrift"], ["Typ", "Uttag", "Insättning"], ["Tipo", "Gasto", "Ingreso"], ["Tipo", "Debe", "Haber"], ["Direction", "Paid out", "Paid in"], ["구분", "출금", "입금"], ["Transaction type", "Visa purchase", "Bank credit"], ["Buchungsart", "Soll", "Haben"]])("reads %s with %s and %s", (heading, out, coming) => {
    const { short, doubts } = read(lines(`Date,Description,${heading},Amount`, `2026-12-14,ICA MAXI,${out},125.50`, `2026-12-15,RENT,${out},850.00`, `2026-12-16,EXAMPLE LTD PAYROLL,${coming},2100.00`));
    expect({ short, doubts }).toEqual({ doubts: [], short: [["ICA MAXI", 125.5, "spend"], ["RENT", 850, "spend"], ["EXAMPLE LTD PAYROLL", 2100, "income"]] });
  });
  it("points out the lines where its word isn't known", () => {
    const { rows, doubts } = read(lines("Date,Description,Type,Amount", "2026-12-14,ICA MAXI,Debit,125.50", "2026-12-15,RENT,Debit,850.00", "2026-12-16,EXAMPLE LTD,Whatever,2100.00"));
    expect(doubts).toEqual([]);
    expect(rows.map(row => row.unsure ?? false)).toEqual([false, false, true]);
  });
});

describe("the currency of a line", () => {
  const money = (text: string, home: string | null = null) => { const table = parseTable(text), columns = detectColumns(table)!, { reading, doubts } = detectReading(table, columns, today); return { doubts, file: statementCurrency(table, columns), rows: readStatement(table, columns, reading, home).rows.map(row => [row.merchant, row.amount, row.currency]) }; };
  it.each([
    ["Transaction Date,Description,Currency,Foreign Amount,SGD Amount", ["14 Dec 2026,HOTEL TOKYO,JPY,12000.00,105.40", "15 Dec 2026,GRAB,,,18.20", "16 Dec 2026,NETFLIX,USD,10.00,13.55"], "SGD", [["HOTEL TOKYO", 105.4, null], ["GRAB", 18.2, null], ["NETFLIX", 13.55, null]]],
    ["Date,Description,Currency,Foreign amount,Amount (GBP)", ["2026-12-14,HOTEL,JPY,12000.00,62.10", "2026-12-15,CAFE,,,4.50"], "GBP", [["HOTEL", 62.1, null], ["CAFE", 4.5, null]]],
    ["Transaction Date,Description,Transaction Currency,Amount,Billing Currency,Amount", ["14/12/2026,HOTEL TOKYO,JPY,12000,HKD,620.00", "15/12/2026,CAFE TOKYO,JPY,800,HKD,41.30"], null, [["HOTEL TOKYO", 620, "HKD"], ["CAFE TOKYO", 41.3, "HKD"]]],
    ["Date,Description,Amount,Posted Currency", ["2026-12-14,REWE,-12.50,EUR", "2026-12-15,LIDL,-3.10,EUR"], null, [["REWE", 12.5, "EUR"], ["LIDL", 3.1, "EUR"]]],
    ["Date,Description,Amount,Whatever", ["2026-12-14,REWE,-12.50,EUR", "2026-12-15,LIDL,-3.10,EUR"], null, [["REWE", 12.5, "EUR"], ["LIDL", 3.1, "EUR"]]],
  ] as [string, string[], string | null, unknown[]][])("isn't the one a purchase had abroad: %s", (heading, rows, file, expected) => {
    expect(money(lines(heading, ...rows))).toEqual({ doubts: [], file, rows: expected });
  });
  const MONZO = "Transaction ID,Date,Time,Type,Name,Emoji,Category,Amount,Currency,Local amount,Local currency,Notes and #tags,Address,Receipt,Description,Category split";
  it.each([
    ["the shop's own in columns of its own", [`${MONZO},Money Out,Money In`, "tx_1,14/12/2026,10:00:00,Card payment,CAFE ROMA,,Eating out,-10.00,GBP,-12.00,EUR,,,,CAFE ROMA,,-10.00,", "tx_2,15/12/2026,11:00:00,Card payment,TESCO,,Groceries,-20.00,GBP,-20.00,GBP,,,,TESCO,,-20.00,"], [["CAFE ROMA", 10, "spend", "GBP"], ["TESCO", 20, "spend", "GBP"]]],
    ["the same without money out and in", [MONZO, "tx_1,14/12/2026,10:00:00,Card payment,CAFE ROMA,,Eating out,-10.00,GBP,-12.00,EUR,,,,CAFE ROMA,", "tx_2,15/12/2026,11:00:00,Card payment,TESCO,,Groceries,-20.00,GBP,-20.00,GBP,,,,TESCO,"], [["CAFE ROMA", 10, "spend", "GBP"], ["TESCO", 20, "spend", "GBP"]]],
    ["a local currency and none for the amount", ["Date,Description,Amount,Local amount,Local currency", "2026-12-14,CAFE ROMA,-10.00,-12.00,EUR", "2026-12-15,TESCO,-20.00,-20.00,GBP"], [["CAFE ROMA", 10, "spend", null], ["TESCO", 20, "spend", null]]],
    ["money out and in beside a local amount", ["Date,Description,Currency,Money Out,Money In,Local amount,Local currency", "2026-12-14,CAFE ROMA,GBP,10.00,,12.00,EUR", "2026-12-15,ACME SALARY,GBP,,900.00,900.00,GBP"], [["CAFE ROMA", 10, "spend", "GBP"], ["ACME SALARY", 900, "income", "GBP"]]],
    ["the original amount in columns of its own", ["Date,Description,Amount,Currency,Original amount,Original currency", "2026-12-14,CAFE ROMA,-10.00,GBP,-12.00,EUR", "2026-12-15,TESCO,-20.00,GBP,-20.00,GBP"], [["CAFE ROMA", 10, "spend", "GBP"], ["TESCO", 20, "spend", "GBP"]]],
    ["the transaction's currency before what was billed", ["Date,Description,Transaction Currency,Transaction Amount,Billing Amount", "2026-12-14,HOTEL TOKYO,JPY,12000.00,620.00", "2026-12-15,CAFE TOKYO,JPY,800.00,41.30"], [["HOTEL TOKYO", 620, "spend", null], ["CAFE TOKYO", 41.3, "spend", null]]],
    ["a plain currency beside the transaction's amount", ["Date,Description,Currency,Transaction Amount,Billing Amount", "2026-12-14,HOTEL TOKYO,JPY,12000.00,620.00", "2026-12-15,CAFE TOKYO,JPY,800.00,41.30"], [["HOTEL TOKYO", 620, "spend", null], ["CAFE TOKYO", 41.3, "spend", null]]],
    ["a plain currency beside what was billed", ["Date,Description,Transaction Amount,Billing Amount,Currency", "2026-12-14,HOTEL TOKYO,12000.00,620.00,HKD", "2026-12-15,CAFE TOKYO,800.00,41.30,HKD"], [["HOTEL TOKYO", 620, "spend", "HKD"], ["CAFE TOKYO", 41.3, "spend", "HKD"]]],
    ["both currencies, each beside its amount", ["交易日期,交易描述,交易币种,交易金额,入账币种,入账金额", "2026-12-14,TOKYO HOTEL,JPY,12000.00,CNY,560.00", "2026-12-15,KYOTO CAFE,JPY,800.00,CNY,38.20"], [["TOKYO HOTEL", 560, "spend", "CNY"], ["KYOTO CAFE", 38.2, "spend", "CNY"]]],
    ["a total with a tip, in the currency the file names", ["Date,Description,Currency,Amount,Total Amount", "2026-12-14,BISTRO,EUR,40.00,44.00", "2026-12-15,CAFE,EUR,5.00,5.50"], [["BISTRO", 44, "spend", "EUR"], ["CAFE", 5.5, "spend", "EUR"]]],
  ] as [string, string[], Expected[]][])("goes with the amount that counts: %s", (_, rows, expected) => {
    const found = read(lines(...rows));
    expect({ doubts: found.doubts, rows: found.rows.map(r => [r.merchant, r.amount, r.kind, r.currency]) }, JSON.stringify(found.columns)).toEqual({ doubts: [], rows: expected });
  });
  it("is read from a name or another common code", () => {
    const chinese = money(lines("交易日期,摘要,币种,支出,收入,余额", "2026-12-14,便利店,RMB,12.50,,987.50", "2026-12-15,工资,RMB,,8000.00,8987.50"));
    expect(chinese.rows).toEqual([["便利店", 12.5, "CNY"], ["工资", 8000, "CNY"]]);
    const card = (...codes: string[]) => money(lines("交易日期,交易描述,币种,金额", ...codes.map((code, i) => `2026-12-${14 + i},SHOP ${i},${code},15.49`))).rows.map(row => row[2]);
    expect(card("人民币", "人民币", "人民币", "美元", "港币", "日元", "欧元", "英镑", "CNH")).toEqual(["CNY", "CNY", "CNY", "USD", "HKD", "JPY", "EUR", "GBP", "CNY"]);
    expect(card("美元", "美元")).toEqual(["USD", "USD"]);
    expect(card("JPY", "円", "JPY", "米ドル", "ドル", "ユーロ", "US Dollar", "€", "usd")).toEqual(["JPY", "JPY", "JPY", "USD", "USD", "EUR", "USD", "EUR", "USD"]);
  });
  it("is never taken for the statement's own where it can't be read", () => {
    const { rows, skipped } = read(lines("Date,Description,Currency,Amount", "2026-12-14,CAFE,GBP,-4.50", "2026-12-15,TESCO,GBP,-20.00", "2026-12-16,KIOSK,,-3.00", "2026-12-17,MARKET,GBP,-9.00", "2026-12-18,NETFLIX,Doubloons,-15.49", "2026-12-19,HOTEL,XQQ,-80.00"));
    expect(rows.map(r => [r.merchant, r.currency])).toEqual([["CAFE", "GBP"], ["TESCO", "GBP"], ["KIOSK", null], ["MARKET", "GBP"]]);
    expect(skipped.map(({ line, reason }) => [line, reason])).toEqual([[6, "currency"], [7, "currency"]]);
    expect(read(lines("Date,Description,Currency,Amount", "2026-12-14,CAFE,Doubloons,-4.50")).skipped).toMatchObject([{ line: 2, reason: "currency" }]);
  });
  it("is found under German, Swedish and Finnish names", () => {
    for (const name of ["Waehrung", "Divisa", "Account currency", "Valuutta"]) expect(money(lines(`Buchungstag;Beguenstigter/Zahlungspflichtiger;Betrag;${name}`, "14.12.2026;REWE;-12,50;EUR")).rows).toEqual([["REWE", 12.5, "EUR"]]);
    expect(money(lines("Datum;Beskrivning;Valuta;Utl. belopp;Belopp", "2026-12-14;HOTEL;EUR;100,00;-1120,00", "2026-12-15;ICA;;;-85,00")).rows).toEqual([["HOTEL", 1120, null], ["ICA", 85, null]]);
  });
  it.each([["-12,50EUR", "EUR"], ["-12,50 PLN", "PLN"], ["EUR -12,50", "EUR"], ["-R$ 12,50", "BRL"], ["-12,50 zł", "PLN"], ["-S$12.50", "SGD"], ["A$12.50", "AUD"], ["12,50 Kč", "CZK"], ["Rs.12.50", null], ["12,50 kr", null], ["$12.50", null]])("is read from %s", (amount, code) => {
    const text = lines("Datum;Text;Betrag", `14.12.2026;REWE;${amount}`, `15.12.2026;LIDL;${amount}`);
    expect(money(text)).toMatchObject({ file: code, rows: [["REWE", 12.5, null], ["LIDL", 12.5, null]] });
  });
  it("is read line by line where a file has several", () => {
    const text = lines("Date;Description;Amount", "2026-12-14;CAFE;£12.50", "2026-12-15;HOTEL;€100.00", "2026-12-16;APP;$10.00");
    expect(money(text, "GBP").rows).toEqual([["CAFE", 12.5, "GBP"], ["HOTEL", 100, "EUR"], ["APP", 10, "USD"]]);
    expect(money(text, "CAD").rows[2]).toEqual(["APP", 10, null]);
  });
});

describe("cells that aren't what they look like", () => {
  it.each([
    ["a number of instalments", ["ご利用日,ご利用店名,支払回数,ご利用額", "2026/11/14,セブンイレブン,1,540", '2026/11/15,ヨドバシカメラ,3,"30,000"', "2026/11/16,ローソン,1,620"], [["セブンイレブン", 540, "spend"], ["ヨドバシカメラ", 30000, "spend"], ["ローソン", 620, "spend"]]],
    ["a month of payment", ["ご利用日,ご利用店名,お支払月,ご利用額", "2026/11/14,セブンイレブン,202612,540", "2026/11/15,ヨドバシカメラ,202701,30000"], [["セブンイレブン", 540, "spend"], ["ヨドバシカメラ", 30000, "spend"]]],
    ["the last digits of a card", ["Date,Merchant,Debit Card,Total", "2026-12-14,CAFE,1234,4.50", "2026-12-15,MARKET,1234,32.10"], [["CAFE", 4.5, "spend"], ["MARKET", 32.1, "spend"]]],
    ["a dash where there is no amount", ["Date,Transaction Details,Withdrawal,Deposit,Balance", "14/12/2026,TESCO,12.50,-,987.50", "15/12/2026,GREGGS,4.20,-,983.30", "16/12/2026,ACME LTD SALARY,-,21000.00,21983.30"], [["TESCO", 12.5, "spend"], ["GREGGS", 4.2, "spend"], ["ACME LTD SALARY", 21000, "income"]]],
    ["a transaction number in a wallet", ["取引日,出金金額（円）,入金金額（円）,海外出金金額,取引内容,取引先,取引番号", "2026/12/14 10:00:00,540,-,-,支払い,ローソン,00932852", "2026/12/15 10:00:00,-,300,-,ポイント,ペイ,00932853", '2026/12/16 10:00:00,"1,200",-,-,支払い,スーパー,00932854'], [["ローソン", 540, "spend"], ["ペイ", 300, "income"], ["スーパー", 1200, "spend"]]],
    ["the time of day beside a card bill", ['"交易日期","交易时间","收入","支出","余额","交易类型","交易备注"', '"20261214","12:01:01","","12.50","987.50","快捷支付","便利蜂"', '"20261216","09:00:01","8000.00","","8987.50","代发工资","示例公司"', '"20261217","09:00:01","","300.00","8687.50","信用卡还款","信用卡还款"'], [["便利蜂", 12.5, "spend"], ["示例公司", 8000, "income"], ["信用卡还款", 300, "transfer"]]],
    ["money out and in as Funds Out and Funds In", ["Date, Transaction Details, Funds Out, Funds In", "12/14/2026,TRANSFER,,50.00", "12/16/2026,TRANSFER,,2100.00"], [["TRANSFER", 50, "income"], ["TRANSFER", 2100, "income"]]],
    ["the balance before each line", ["Date,Description,Balance before,Amount", "2026-12-14,TESCO,1000.00,-12.50", "2026-12-15,GREGGS,987.50,-4.20", "2026-12-16,J SMITH,983.30,250.00", "2026-12-17,CITY WATER,1233.30,-31.00"], [["TESCO", 12.5, "spend"], ["GREGGS", 4.2, "spend"], ["J SMITH", 250, "income"], ["CITY WATER", 31, "spend"]]],
    ["some decimals split by a comma", ["Date,Description,Amount", "14.12.2026,REWE,-3,50", "15.12.2026,EDEKA,-44", "16.12.2026,DM,-7,95"], [["REWE", 3.5, "spend"], ["EDEKA", 44, "spend"], ["DM", 7.95, "spend"]]],
    ["decimals split in the amount and the balance", ["Date,Description,Amount,Balance", "14.12.2026,REWE,-3,50,996,50", "15.12.2026,EDEKA,-44,20,952,30", "16.12.2026,BEISPIEL GMBH LOHN,2100,00,3052,30"], [["REWE", 3.5, "spend"], ["EDEKA", 44.2, "spend"], ["BEISPIEL GMBH LOHN", 2100, "income"]]],
  ] as [string, string[], Expected[]][])("reads a file with %s", (_, rows, expected) => {
    const { short, doubts, columns, reading } = read(lines(...rows));
    expect({ short, doubts }, JSON.stringify({ columns, reading })).toEqual({ short: expected, doubts: [] });
  });
  it.each([
    ["at either end", ["Date,Description,Amount", "01/12/2026,OPENING BALANCE,1000.00", "14/12/2026,CAFE,-12.50", "16/12/2026,EXAMPLE PAYROLL,2100.00", "22/12/2026,CLOSING BALANCE,3087.50"], [2, 5]],
    ["carried forward", ["Date,Description,Debit,Credit", "01/12/2026,BALANCE BROUGHT FORWARD,,1000.00", "14/12/2026,CAFE,12.50,", "16/12/2026,EXAMPLE PAYROLL,,2100.00"], [2]],
    ["on a short last line", ["14/12/2026;-12,50;Carte;;CB MONOPRIX LYON;;0;Divers", "16/12/2026;2100,00;Virement;;EXAMPLE PAYROLL;;0;Divers", "17/12/2026;-85,00;Prelevement;;PRLV SEPA EDF;;0;Divers", "22/12/2026;2002,50;;01234 567890A"], [4]],
  ] as [string, string[], number[]][])("leaves out a balance %s, and says so", (_, rows, left) => {
    const { short, skipped } = read(lines(...rows));
    expect(skipped.map(({ line, reason }) => [line, reason])).toEqual(left.map(line => [line, "balance"]));
    expect(short.filter(([, , kind]) => kind === "income")).toEqual([["EXAMPLE PAYROLL", 2100, "income"]]);
  });
  it("keeps shops with Balance in their name", () => {
    expect(read(lines("Date,Description,Amount", "2026-12-14,NEW BALANCE STORE,-90.00", "2026-12-15,BALANCE TRANSFER FEE,-3.00")).skipped).toEqual([]);
  });
  it.each([["Status", "Denied"], ["Status", "Voided"], ["Status", "Expired"], ["Status", "Refused"], ["Status", "Zurückgewiesen"], ["Estado", "Rechazado"], ["Stato", "Annullato"], ["Statut", "Annulé"], ["状态", "已取消"], ["상태", "취소"]])("leaves out a payment whose %s is %s", (heading, word) => {
    const { short, skipped } = read(lines(`Date,Description,Amount,${heading}`, "2026-12-14,CAFE,-4.50,Completed", `2026-12-15,HOTEL,-90.00,${word}`, "2026-12-16,KIOSK,-3.00,Completed"));
    expect(short.map(([name]) => name)).toEqual(["CAFE", "KIOSK"]);
    expect(skipped).toMatchObject([{ line: 3, reason: "state" }]);
  });
});

describe("lines that are hard to read", () => {
  it("names a line that commas cut in a way that could be joined differently, or that moved the amount along", () => {
    const yen = read(lines("日付,摘要,出金,入金,残高", "2026/12/14,家賃,85,000,,200,000", "2026/12/15,ローソン,540,,199,460", "2026/12/25,給与,,280,000,479,460"));
    expect(yen).toMatchObject({ doubts: [], short: [["家賃", 85000, "spend"], ["ローソン", 540, "spend"]], skipped: [{ line: 4, reason: "cells" }] });
    const moved = read(lines("Date,Description,Amount", "2026-12-14,CAFE,-4.50", "2026-12-15,LUNCH FOR 2, 12,-31.00", "2026-12-16,MARKET,-9.00,a note"));
    expect(moved).toMatchObject({ doubts: [], short: [["CAFE", 4.5, "spend"], ["MARKET", 9, "spend"]], skipped: [{ line: 3, reason: "cells" }] });
    const halves = read(lines("Date,Description,Money out,Money in,Note", "2026-12-14,CAFE,4.50,,", "2026-12-15,JONES, SMITH,31.00,,", "2026-12-16,LUNCH FOR 2, 12,31.00,,work", "2026-12-17,MARKET,9.00,,, a note"));
    expect(halves).toMatchObject({ doubts: [], short: [["CAFE", 4.5, "spend"], ["MARKET", 9, "spend"]], skipped: [{ line: 3, reason: "cells" }, { line: 4, reason: "cells" }] });
    // The question comes up when no line can be joined. Its answer doesn't make the lines any clearer.
    const open = UNCLEAR["a decimal comma that could belong to either amount"][0], table = parseTable(open), columns = { ...detectColumns(table)!, amount: 2 };
    expect(readStatement(table, columns, detectReading(table, columns, today).reading)).toMatchObject({ rows: [], skipped: [{ line: 2, reason: "cells" }, { line: 3, reason: "cells" }] });
  });
  it("reads a second table with the same columns, and names the lines of one with others", () => {
    const pending = ["Pending transactions", "Date,Description,Amount", "2026-12-15,CAFE,-4.50", "2026-12-16,TAXI,-18.00"];
    const posted = ["Posted transactions", "Date,Description,Amount,Balance", "2026-12-10,TESCO,-12.50,987.50", "2026-12-12,SHOES,-60.00,927.50"], all = [["CAFE", 4.5, "spend"], ["TAXI", 18, "spend"], ["TESCO", 12.5, "spend"], ["SHOES", 60, "spend"]];
    for (const rows of [[...pending, ...posted], [...pending, "", "Date,Description,Amount", ...posted.slice(2).map(row => row.replace(/,[^,]*$/, ""))]]) expect(read(lines(...rows))).toMatchObject({ doubts: [], skipped: [], short: all });
    expect(read(lines(...posted, ...pending)).short).toEqual([...all.slice(2), ...all.slice(0, 2)]);
    const other = ["Fees", "Date,Amount,Fee Amount,Description", "2026-12-15,-4.50,-0.10,WIRE", "2026-12-16,-18.00,-0.20,LOAN"];
    expect(read(lines(...other.slice(0, 2).map(row => row.replace(",Fee Amount", "")), "2026-12-15,-4.50,WIRE", ...posted))).toMatchObject({ doubts: [], short: all.slice(2), skipped: [{ line: 3, reason: "table", text: "2026-12-15 · -4.50 · WIRE" }] });
    expect(read(lines(...posted, ...other))).toMatchObject({ doubts: [], short: all.slice(2), skipped: [{ line: 7, reason: "table" }, { line: 8, reason: "table" }] });
  });
  it("names a dated balance above the table as a balance", () => {
    expect(read(lines("Account 12345,2026-12-31", 'Opening balance,2026-12-01,"1,200.00"', "Date,Description,Amount", "2026-12-10,CAFE,-4.50"))).toMatchObject({ short: [["CAFE", 4.5, "spend"]], skipped: [{ line: 2, reason: "balance" }] });
  });
  it("names an amount written another way than the rest instead of misreading it", () => {
    expect(read(lines("Date;Description;Amount", "2026-12-14;CAFE;-4.50", "2026-12-15;HOTEL;-1.250,00", "2026-12-16;TAXI;-18,50", "2026-12-17;RENT;-1,250.00"))).toMatchObject({ short: [["CAFE", 4.5, "spend"], ["RENT", 1250, "spend"]], skipped: [{ line: 3, reason: "amount" }, { line: 4, reason: "amount" }] });
  });
  it("names lines by where they are in the file, with the empty ones counted", () => {
    const { rows, skipped } = read(lines("Statement of December", "", "", "Date,Description,Amount", "2026-12-01,CAFE,-3.00", "", "2026-12-02,SHOP,", '2026-12-03,"TWO', 'LINES",-5.00', "2026-12-04,END,-6.00"));
    expect(rows.map(r => r.line)).toEqual([5, 8, 10]);
    expect(skipped).toMatchObject([{ line: 7, reason: "amount" }]);
  });
  it("leaves out what the bank says never went through, and says so", () => {
    expect(read(TRICKY["lines that never went through"][0]).skipped).toMatchObject([{ line: 3, reason: "state" }]);
  });
  it("keeps a refund that a wallet leaves out of its totals apart from the purchase", () => {
    const { rows } = read(lines("交易时间,交易对方,商品说明,收/支,金额,交易状态", "2026-12-14 10:00:00,优衣库,外套,支出,299.00,交易成功", "2026-12-15 10:00:00,优衣库,退款-外套,不计收支,100.00,退款成功"));
    expect(rows).toMatchObject([{ amount: 299, kind: "spend", back: false }, { amount: 100, kind: "transfer", back: true }]);
  });
  it("finds the currency a file names", () => {
    const named = (text: string) => { const table = parseTable(text); return statementCurrency(table, detectColumns(table)!); };
    expect(named(lines("Date,Description,Amount (EUR)", "2026-12-01,CAFE,-3.50"))).toBe("EUR");
    expect(named(lines("Date,Description,Amount", "2026-12-01,CAFE,-€3.50", "2026-12-02,BAR,-€4.50"))).toBe("EUR");
    // Several countries write a dollar sign.
    expect(named(lines("Date,Description,Amount", "2026-12-01,CAFE,-$3.50"))).toBeNull();
    expect(named(lines("Date,Description,Amount", "2026-12-01,CAFE,-3.50"))).toBeNull();
  });
  it("keeps a line without a description and names it by what else it says", () => {
    const { rows } = read(lines("Date,Type,Description,Amount", "2026-12-01,Fee,,-3.00", "2026-12-02,Purchase,Shop,-4.00"));
    expect(rows.map(r => [r.line, r.merchant, r.amount])).toEqual([[2, "Fee", 3], [3, "Shop", 4]]);
    expect(read(lines("Date,Description,Amount", "2026-12-01,,-3.00", "2026-12-02,Shop,-4.00")).rows.map(r => r.merchant)).toEqual(["", "Shop"]);
  });
  it("names an amount too large to record instead of passing it on", () => {
    expect(read(lines("Date,Description,Amount", "2026-12-01,Typo,-999999999999.00", "2026-12-02,Shop,-4.00")).skipped).toMatchObject([{ line: 2, reason: "amount" }]);
  });
  it("marks a line whose direction the balance can't show", () => {
    const { rows } = read(lines("Date,Description,Amount,Balance", "2026-12-19,J SMITH,900.00,2031.00", "2026-12-21,CITY WATER,31.00,2000.00", "2026-12-22,CORNER CAFE,4.50,1995.50"));
    expect(rows.map(r => r.unsure ?? false)).toEqual([true, false, false]);
  });
  it("reads three decimals where the currency has them", () => {
    const table = parseTable(lines("Date,Description,Amount", "2026-12-01,CAFE,-4.500", "2026-12-02,MARKET,-12.250")), columns = detectColumns(table)!;
    expect(readStatement(table, columns, detectReading(table, columns, today, {}, 3).reading).rows.map(r => r.amount)).toEqual([4.5, 12.25]);
    expect(readStatement(table, columns, detectReading(table, columns, today, {}, 0).reading).rows.map(r => r.amount)).toEqual([4500, 12250]);
  });
});

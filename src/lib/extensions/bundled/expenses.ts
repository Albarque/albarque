import type { ExtensionField, ExtensionManifest, Localized, RecordFilter } from "../manifest";
import { billCollections, billLabel, EXPENSE_BOOK } from "../bills";
import { MAX_AMOUNT } from "../expense-book";
const CATEGORIES = ["groceries", "dining", "social", "entertainment", "transport", "housing", "utilities", "shopping", "personal", "health", "travel", "subscriptions", "education", "gifts", "fees", "other"];
const CATEGORY_LABELS: Record<string, Localized> = {
  groceries: { en: "Groceries", "zh-CN": "买菜", ja: "食料品" },
  dining: { en: "Eating out", "zh-CN": "外出就餐", ja: "外食" },
  social: { en: "Social", "zh-CN": "社交", ja: "交際費" },
  transport: { en: "Transport", "zh-CN": "交通", ja: "交通" },
  housing: { en: "Housing", "zh-CN": "住房", ja: "住居" },
  utilities: { en: "Bills", "zh-CN": "水电网费", ja: "光熱費・通信" },
  shopping: { en: "Shopping", "zh-CN": "购物", ja: "買い物" },
  personal: { en: "Personal care", "zh-CN": "个人护理", ja: "日用品・美容" },
  health: { en: "Health", "zh-CN": "医疗健康", ja: "医療・健康" },
  entertainment: { en: "Entertainment", "zh-CN": "娱乐", ja: "娯楽" },
  travel: { en: "Travel", "zh-CN": "旅行", ja: "旅行" },
  subscriptions: { en: "Subscriptions", "zh-CN": "订阅", ja: "サブスク" },
  education: { en: "Education", "zh-CN": "教育", ja: "教育" },
  gifts: { en: "Gifts and giving", "zh-CN": "礼物与捐赠", ja: "贈り物・寄付" },
  fees: { en: "Fees and interest", "zh-CN": "手续费与利息", ja: "手数料・利息" },
  other: { en: "Other", "zh-CN": "其他", ja: "その他" },
};
const incomeLabels: Record<string, Localized> = {
  salary: { en: "Salary", "zh-CN": "工资", ja: "給与" },
  freelance: { en: "Freelance and business", "zh-CN": "自由职业及经营收入", ja: "事業・副業" },
  stipend: { en: "Stipends and scholarships", "zh-CN": "津贴及奖学金", ja: "手当・奨学金" },
  investments: { en: "Interest and dividends", "zh-CN": "利息与股息", ja: "利息・配当" },
  gifts: { en: "Gifts", "zh-CN": "礼金", ja: "贈与" },
  other: { en: "Other income", "zh-CN": "其他收入", ja: "その他の収入" },
  unclassified: { en: "Unclassified", "zh-CN": "未分类", ja: "未分類" },
};
const incomeLabel = { en: "Income source", "zh-CN": "收入来源", ja: "収入源" };
const optionFields: ExtensionField[] = [
  { name: "key", type: "string", maxLength: 40, label: { en: "Key", "zh-CN": "键", ja: "キー" } },
  { name: "name", type: "string", maxLength: 40, label: { en: "Name", "zh-CN": "名称", ja: "名前" } },
  { name: "hidden", type: "boolean", label: { en: "Hidden", "zh-CN": "隐藏", ja: "非表示" } },
  { name: "color", type: "string", maxLength: 7, label: { en: "Color", "zh-CN": "颜色", ja: "色" } },
];
const category = (required: boolean): ExtensionField => ({
  name: "category", type: "enum", options: CATEGORIES, optionLabels: CATEGORY_LABELS, required,
  custom: { collection: "categories", fallback: "other" },
  label: { en: "Category", "zh-CN": "类别", ja: "カテゴリ" },
  description: "Food bought to cook is groceries; meals, coffee and takeaway are dining; going out with friends or family, drinks and treating others are social.",
});
/** Spending: purchases, bills and fees, with refunds as negative amounts. Records from before kinds existed are spending. */
const SPEND: RecordFilter[] = [{ field: "kind", not: ["income", "transfer"] }];
const INCOME: RecordFilter[] = [{ field: "kind", is: ["income"] }];
const NOT_SPEND: RecordFilter[] = [{ field: "kind", is: ["income", "transfer"] }];
/** Shared costs the others haven't paid back yet. */
const OWED: RecordFilter[] = [{ field: "owed", set: true }, { field: "settled", not: [true] }];
/**
 * The Official Expense book. Alba logs spending from chat and receipt photos,
 * and, for senders the user lists, from card and bank emails. Amounts are in
 * one home currency; refunds are negative.
 */
export const expensesExtension: ExtensionManifest = {
  id: EXPENSE_BOOK,
  toolPrefix: "expenses",
  name: { en: "Expense book", "zh-CN": "记账本", ja: "家計簿" },
  summary: {
    en: "Spending, income and bills, with monthly budgets.",
    "zh-CN": "记录支出、收入和账单，并设每月预算。",
    ja: "支出、収入、定期支払いを記録し、月の予算を管理します。",
  },
  description: {
    en: "Type an amount and a shop to record a purchase. This month shows where your money went, which bills are coming and whether you are within budget. Year compares the months, and search covers everything you have recorded. You can also bring in a CSV statement from your bank or card. It is read on your device, you check each line before it is saved, and you can undo the whole import. Amounts in other currencies count once you convert them. Budgets and category limits are optional.",
    "zh-CN": "输入金额和商家即可记下一笔消费。「本月」显示钱花在哪里、哪些账单即将到期，以及是否在预算内。「全年」可比较各月支出，搜索可查找所有记录。也可以导入银行或信用卡的 CSV 账单：文件在你的设备上读取，保存前逐条检查，之后也能撤销整次导入。其他货币的金额换算后才会计入。预算和类别上限均为可选。",
    ja: "金額と店名を入力するだけで支出を記録できます。「今月」には、お金の行き先、これからの支払い、予算内かどうかが表示されます。「年間」では月ごとの支出を比べられ、検索ではすべての記録から探せます。銀行やカードの CSV 明細も取り込めます。ファイルはお使いの端末で読み取り、保存する前に1行ずつ確認でき、取り込み全体をあとから取り消せます。ほかの通貨の金額は、換算すると集計に入ります。予算とカテゴリの上限は必要なときだけ設定できます。",
  },
  version: "0.5.0",
  engine: ">=0.1.4",
  schemaVersion: 1,
  tier: "official",
  author: "Albarque",
  licence: "AGPL-3.0-only",
  icon: "wallet",
  topics: ["money"],
  dataTags: ["money"],
  permissions: ["ai", "ai.vision", "chat.attachments", "mail.match"],
  routing: {
    when: "Spending, purchases, receipts, card or bank charges, refunds, budgets, recurring bills, trials, subscription renewals and how to cancel them.",
    examples: ["I spent 42 on groceries", "Log this receipt", "How much have I spent on eating out this month?", "Set my budget to 2000 a month", "Add my card's alert email as a sender"],
  },
  skill: "Manual entry only.",
  collections: [
    ...billCollections,
    {
      id: "expenses",
      dateField: "date",
      label: { en: "Expenses", "zh-CN": "支出", ja: "支出" },
      fields: [
        { name: "date", type: "date", required: true, label: { en: "Date", "zh-CN": "日期", ja: "日付" } },
        { name: "amount", type: "number", min: -MAX_AMOUNT, max: MAX_AMOUNT, required: true, label: { en: "Amount", "zh-CN": "金额", ja: "金額" }, description: "Negative for refunds. Set currency for foreign amounts. Leave it blank for home amounts." },
        { name: "merchant", type: "string", maxLength: 120, required: true, label: { en: "Where", "zh-CN": "商家", ja: "店舗" } },
        { name: "item", type: "string", maxLength: 120, label: { en: "What", "zh-CN": "内容", ja: "内容" }, description: "What it was for, in a few words, such as \"Birthday dinner with Ana\" or \"Running shoes\". Leave empty when unknown." },
        category(false),
        { name: "income_source", type: "enum", label: incomeLabel, options: Object.keys(incomeLabels), optionLabels: incomeLabels, custom: { collection: "income_categories", fallback: "unclassified" } },
        { name: "currency", type: "string", format: "currency", maxLength: 3, label: { en: "Transaction currency", "zh-CN": "交易货币", ja: "取引通貨" }, description: "ISO code from the transaction. Leave empty for the home currency." },
        { name: "original_amount", type: "number", label: { en: "Original amount", "zh-CN": "原金额", ja: "元の金額" } },
        { name: "original_paid", type: "number", label: { en: "Original paid total", "zh-CN": "原实付总额", ja: "元の支払総額" } },
        { name: "original_currency", type: "string", format: "currency", maxLength: 3, label: { en: "Original currency", "zh-CN": "原货币", ja: "元の通貨" } },
        { name: "tag", type: "string", maxLength: 30, vocabulary: true, label: { en: "Tag", "zh-CN": "标签", ja: "タグ" },
          description: "One short lower-case word or two for the kind of thing within its category, such as games, movies, coffee, books, taxi. Never a shop name. Reuse a tag already in use when it fits; leave it out when nothing useful fits." },
        { name: "kind", type: "enum", options: ["spend", "income", "transfer"], label: { en: "Type", "zh-CN": "类型", ja: "種類" },
          description: "spend (default) for purchases, bills and fees; income for money received; transfer for moving the user's own money, such as a prepaid top-up (Suica, PASMO, PayPay), paying a card bill from a bank account or moving to savings.",
          optionLabels: {
            spend: { en: "Spending", "zh-CN": "支出", ja: "支出" },
            income: { en: "Income", "zh-CN": "收入", ja: "収入" },
            transfer: { en: "Transfer", "zh-CN": "转账", ja: "振替" },
          } },
        { name: "card", type: "string", maxLength: 40, label: { en: "Paid with", "zh-CN": "支付方式", ja: "支払い方法" }, description: "Card or account name with at most the last four digits, such as \"Visa ··4821\"." },
        { name: "note", type: "string", maxLength: 200, label: { en: "Note", "zh-CN": "备注", ja: "メモ" } },
        { name: "paid", type: "number", min: -MAX_AMOUNT, max: MAX_AMOUNT, label: { en: "Paid in total", "zh-CN": "实付总额", ja: "支払った総額" }, description: "Only for a shared cost: the whole amount the user paid. amount is then the user's own share." },
        { name: "owed", type: "number", min: 0, max: MAX_AMOUNT, label: { en: "Owed to you", "zh-CN": "别人欠你", ja: "立て替え分" }, description: "Only for a shared cost: what the others still owe the user." },
        { name: "settled", type: "boolean", label: { en: "Paid back", "zh-CN": "已还", ja: "精算済み" }, description: "Only for a shared cost: true once the others have paid the user back." },
        { name: "bill_id", type: "string", maxLength: 50, label: { en: "Linked bill", "zh-CN": "关联账单", ja: "関連する定期支払い" } },
        { name: "bill_due", type: "date", label: { en: "Paid for", "zh-CN": "对应到期日", ja: "対象の期日" }, description: "Only with bill_id: the scheduled date this payment settled." },
        { name: "source", type: "enum", options: ["email", "statement", "order", "import", "receipt", "chat", "manual"], label: { en: "From", "zh-CN": "来源", ja: "記録元" },
          optionLabels: {
            email: { en: "Email", "zh-CN": "邮件", ja: "メール" }, statement: { en: "Statement", "zh-CN": "账单", ja: "明細" }, order: { en: "Order email", "zh-CN": "订单邮件", ja: "注文メール" },
            import: { en: "File import", "zh-CN": "文件导入", ja: "ファイル取り込み" }, receipt: { en: "Receipt", "zh-CN": "小票", ja: "レシート" },
            chat: { en: "Chat", "zh-CN": "聊天", ja: "チャット" }, manual: { en: "Typed in", "zh-CN": "手动输入", ja: "手入力" },
          } },
      ],
    },
    {
      id: "settings",
      single: true,
      label: { en: "Settings", "zh-CN": "设置", ja: "設定" },
      fields: [
        { name: "currency", type: "string", maxLength: 3, format: "currency", label: { en: "Currency", "zh-CN": "货币", ja: "通貨" }, description: "ISO code such as EUR, USD, CNY or JPY." },
        { name: "month_budget", type: "number", min: 0, max: MAX_AMOUNT, label: { en: "Monthly budget", "zh-CN": "每月预算", ja: "月の予算" } },
        { name: "limit_alerts", type: "boolean", defaultValue: true, label: { en: "Notify me when a category nears its limit", "zh-CN": "类别接近上限时通知我", ja: "カテゴリが上限に近づいたら通知" }, description: "Desktop notifications at 80% and 100% of a category limit. Empty means on." },
      ],
    },
    {
      id: "budgets",
      label: { en: "Category limits", "zh-CN": "分类上限", ja: "カテゴリの上限" },
      fields: [
        category(true),
        { name: "monthly", type: "number", min: 0, max: MAX_AMOUNT, required: true, label: { en: "Per month", "zh-CN": "每月", ja: "月あたり" } },
      ],
    },
    {
      id: "categories",
      label: { en: "Categories", "zh-CN": "类别", ja: "カテゴリ" },
      fields: optionFields,
    },
    {
      id: "income_categories", label: incomeLabel, fields: optionFields,
    },
    {
      id: "category_rules",
      label: { en: "Category rules", "zh-CN": "分类规则", ja: "分類ルール" },
      fields: [
        { name: "match", type: "string", maxLength: 120, required: true, label: { en: "Shop", "zh-CN": "商家", ja: "店舗" } },
        { name: "value", type: "string", maxLength: 40, required: true, label: { en: "Remembered as", "zh-CN": "记为", ja: "覚えた値" } },
        { name: "field", type: "string", maxLength: 40, label: { en: "For", "zh-CN": "用于", ja: "対象" }, description: "Empty for the category; kind for the type." },
      ],
    },
    {
      id: "mail_senders",
      label: { en: "Mail senders", "zh-CN": "邮件发件人", ja: "メールの送信元" },
      fields: [
        { name: "address", type: "string", maxLength: 120, required: true, label: { en: "Address", "zh-CN": "地址", ja: "アドレス" }, description: "An exact sender address, or @domain for every address of a domain." },
        { name: "label", type: "string", maxLength: 60, label: { en: "Name", "zh-CN": "名称", ja: "名前" }, description: "Such as \"Visa alerts\"." },
      ],
    },
  ],
  mail: {
    senders: { collection: "mail_senders", field: "address" },
    into: "expenses",
    fields: ["date", "amount", "merchant", "item", "category", "tag", "kind", "income_source", "currency", "card", "note", "source"],
    instructions: "Manual entry only.",
    dedupe: { amount: "amount", text: "merchant", days: 3, kind: "source", merge: ["item", "tag", "card", "note", "bill_id", "bill_due"], detail: { field: "item", take: ["category", "tag"] } },
  },
  learn: { collection: "expenses", key: "merchant", field: "category", rules: "category_rules", also: ["kind", "tag", "income_source"] },
  split: { collection: "expenses", amount: "amount", paid: "paid", owed: "owed", settled: "settled" },
  setup: {
    collection: "settings",
    fields: ["currency"],
    label: { en: "Which currency do you use?", "zh-CN": "你用哪种货币？", ja: "どの通貨を使いますか？" },
    text: {
      en: "Totals and budgets are shown in this currency. Foreign amounts wait for your confirmation before counting toward totals.",
      "zh-CN": "合计和预算都会以这种货币显示。外币交易经你确认换算后才计入总额。",
      ja: "合計と予算はこの通貨で表示されます。外貨の金額は換算の確認後に合計に含まれます。",
    },
  },
  tools: [
    { kind: "insert", name: "add_bill", collection: "bills", description: "Track a user-requested bill schedule; does not record spending." },
    { kind: "update", name: "update_bill", collection: "bills", description: "Edit, accept, dismiss or end an existing bill by id." },
    { kind: "query", name: "list_bills", collection: "bills", description: "List tracked and suggested bills and untracked repeating charges (read-only), with next due dates, evidence and official cancellation pages." },
    { kind: "insert", name: "add_expense", collection: "expenses", fields: ["date", "amount", "merchant", "item", "category", "tag", "kind", "income_source", "currency", "card", "note", "source", "paid", "owed", "settled", "bill_id"], description: "Log one transaction (negative amount for a refund)." },
    { kind: "update", name: "update_expense", collection: "expenses", description: "Correct an expense by id. Pass only the fields that change." },
    { kind: "delete", name: "delete_expense", collection: "expenses", description: "Delete an expense by id." },
    { kind: "query", name: "find_expenses", collection: "expenses", limit: 100, description: "List entries (spending, income and transfers) for a date range (default the last 7 days), newest first, with their ids." },
    { kind: "summary", name: "income_by_source", collection: "expenses", sum: ["amount"], by: "income_source", where: INCOME, description: "Income grouped by source in home currency. Excludes transfers and refunds." },
    { kind: "summary", name: "daily_spend", collection: "expenses", sum: ["amount"], where: SPEND, description: "Total spending per day for a date range (default the last 7 days). Leaves out income and transfers." },
    { kind: "summary", name: "spend_by_category", collection: "expenses", sum: ["amount"], by: "category", where: SPEND, description: "Total spending per category for a date range (default the last 7 days; pass from and to for a month), largest first. Leaves out income and transfers." },
    { kind: "query", name: "list_categories", collection: "categories", limit: 100, description: "The user's own categories and renamed or hidden built-in ones. The full list of keys is in the category field of add_expense." },
    { kind: "insert", name: "save_category", collection: "categories", description: "Add a category (pass name), or rename or hide one (pass its key, the name, and hidden). Only when the user asks." },
    { kind: "frequent", name: "top_merchants", collection: "expenses", field: "merchant", range: "90d", where: SPEND, description: "The merchants paid most often in the last 90 days, with counts and an example expense." },
    { kind: "query", name: "get_settings", collection: "settings", description: "Read the home currency and the overall monthly budget." },
    { kind: "insert", name: "set_settings", collection: "settings", description: "Save a first home currency or the overall monthly budget. Leave out what the user did not change. A home currency that is already set can only be changed by the user, on the page under Budgets & categories." },
    { kind: "query", name: "list_budgets", collection: "budgets", limit: 50, description: "List category limits with their ids." },
    { kind: "insert", name: "add_budget", collection: "budgets", description: "Add a monthly limit for one category." },
    { kind: "update", name: "update_budget", collection: "budgets", description: "Change a category limit by id." },
    { kind: "delete", name: "delete_budget", collection: "budgets", description: "Remove a category limit by id." },
    { kind: "query", name: "list_senders", collection: "mail_senders", limit: 30, description: "List the mail senders whose emails become expenses." },
    {
      kind: "compute",
      name: "month_status",
      input: "settings",
      description: "This calendar month so far: spent, the budget, what is left, the daily pace, where the month is heading, income, and what others owe the user.",
      aggregates: {
        spent: { collection: "expenses", op: "sum", field: "amount", range: "month", where: SPEND },
        transactions: { collection: "expenses", op: "count", range: "month", where: SPEND },
        spent_30d: { collection: "expenses", op: "sum", field: "amount", range: "30d", where: SPEND },
        earned: { collection: "expenses", op: "sum", field: "amount", range: "month", where: INCOME },
        owed_all: { collection: "expenses", op: "sum", field: "owed", range: "all", where: OWED },
      },
      formulas: [
        ["spent_month", "round(spent, 2)"],
        ["budget", "month_budget"],
        ["left", "round(month_budget - spent, 2)"],
        ["per_day", "round(spent / day_of_month, 2)"],
        ["projected", "round(spent / day_of_month * days_in_month)"],
        ["projected_gap", "when(month_budget, round(spent / day_of_month * days_in_month - month_budget), 0)"],
        ["has_budget", "when(month_budget, 1, 0)"],
        ["no_budget", "when(month_budget, 0, 1)"],
        ["left_per_day", "when(month_budget - spent, round((month_budget - spent) / (days_in_month - day_of_month + 1), 2), 0)"],
        ["used_share", "when(month_budget, round(spent / month_budget * 100), 0)"],
        ["count", "transactions"],
        ["last_30_days", "round(spent_30d, 2)"],
        ["income", "round(earned, 2)"],
        ["net", "round(earned - spent, 2)"],
        ["owed_to_you", "round(owed_all, 2)"],
      ],
      units: { spent_month: "currency", budget: "currency", left: "currency", per_day: "currency", projected: "currency", projected_gap: "currency", left_per_day: "currency", used_share: "%", last_30_days: "currency", income: "currency", net: "currency", owed_to_you: "currency" },
    },
    {
      kind: "compute",
      name: "report",
      input: "settings",
      quiet: true,
      description: "Totals for the month shown on the Report tab and the one before. From chat this covers the last 7 days; for a monthly report use spend_by_category with from and to instead.",
      aggregates: {
        now: { collection: "expenses", op: "sum", field: "amount", range: "period", where: SPEND },
        before: { collection: "expenses", op: "sum", field: "amount", range: "prev_period", where: SPEND },
        purchases: { collection: "expenses", op: "count", range: "period", where: SPEND },
        days: { collection: "expenses", op: "days", range: "period", where: SPEND },
        earned: { collection: "expenses", op: "sum", field: "amount", range: "period", where: INCOME },
      },
      formulas: [
        ["spent", "round(now, 2)"],
        ["spent_before", "round(before, 2)"],
        ["change", "round(now - before, 2)"],
        ["change_pct", "when(before, round((now - before) / before * 100), 0)"],
        ["count", "purchases"],
        ["average", "when(purchases, round(now / purchases, 2), 0)"],
        ["spending_days", "days"],
        ["income", "round(earned, 2)"],
        ["kept", "round(earned - now, 2)"],
      ],
      units: { spent: "currency", spent_before: "currency", change: "currency", change_pct: "%", average: "currency", income: "currency", kept: "currency" },
    },
  ],
  views: [
    // Keep This month as the default on existing installs.
    {
      id: "month",
      label: { en: "This month", "zh-CN": "本月", ja: "今月" },
      blocks: [
        { type: "expenses", screen: "month" },
        {
          type: "prompts",
          items: [
            { label: { en: "Log a receipt", "zh-CN": "记录一张小票", ja: "レシートを記録" }, ask: { en: "Here's a receipt. Please log it in my Expense book.", "zh-CN": "这是一张小票，请记到记账本里。", ja: "レシートです。家計簿に記録してください。" } },
            { label: { en: "Where does my money go?", "zh-CN": "钱都花在哪了？", ja: "お金の使い道は？" }, ask: { en: "Where has my money gone over the last 90 days? Point out anything recurring.", "zh-CN": "过去 90 天我的钱都花在哪了？指出有哪些固定支出。", ja: "過去90日でお金を何に使いましたか？定期的な支払いも教えてください。" } },
            { label: { en: "Find subscriptions", "zh-CN": "找出订阅", ja: "サブスクを探す" }, ask: { en: "Which subscriptions or repeating charges do I have, and how much do they add up to a month?", "zh-CN": "我有哪些订阅或重复扣费？每月合计多少？", ja: "サブスクや繰り返しの請求は何がありますか？月にいくらになりますか？" } },
          ],
        },
      ],
    },
    {
      id: "bills", label: billLabel, blocks: [{ type: "bills" }],
    },
    {
      id: "report",
      label: { en: "Year", "zh-CN": "全年", ja: "年間" },
      blocks: [
        { type: "expenses", screen: "year" },
        {
          type: "prompts",
          label: { en: "Advice from Alba", "zh-CN": "Alba 的建议", ja: "Alba のアドバイス" },
          items: [
            { label: { en: "Write my monthly report", "zh-CN": "写我的月度报告", ja: "月次レポートを書いて" }, ask: {
              en: "Write my spending report for last month: the total, how it compares with the month before, the categories that changed most, and two or three practical, specific tips for next month.",
              "zh-CN": "写一份我上个月的消费报告：总额、与前一个月的对比、变化最大的类别，以及两三条下个月可以执行的具体建议。",
              ja: "先月の支出レポートを書いてください。合計、前月との比較、大きく変わったカテゴリ、来月に向けた具体的なアドバイスを2〜3個。" } },
            { label: { en: "Where can I save?", "zh-CN": "哪里可以省钱？", ja: "どこを節約できる？" }, ask: {
              en: "Looking at my last three months, where could I realistically spend less without giving up what matters to me? Be specific.",
              "zh-CN": "看看我近三个月的支出，在不放弃重要东西的前提下，哪里可以实际地少花一些？请具体一点。",
              ja: "過去3か月を見て、大事なことを我慢せずに現実的に減らせるところはどこですか？具体的に教えてください。" } },
            { label: { en: "Am I on track this month?", "zh-CN": "本月进度正常吗？", ja: "今月は順調？" }, ask: {
              en: "How is this month going compared with last month and my budget? Anything I should watch?",
              "zh-CN": "本月与上个月和预算相比怎么样？有什么需要注意的吗？",
              ja: "今月は先月や予算と比べてどうですか？気をつけることはありますか？" } },
          ],
        },
      ],
    },
    {
      id: "sources",
      label: { en: "Import", "zh-CN": "导入", ja: "取り込み" },
      blocks: [
        { type: "expenses", screen: "import" },
        { type: "sources", label: { en: "Where your spending comes from", "zh-CN": "支出来自哪里", ja: "支出の出どころ" }, collection: "expenses", field: "amount", by: "card", range: "90d",
          columns: ["date", "merchant", "item", "category", "tag", "amount"], unit: "=settings.currency", where: SPEND,
          empty: {
            en: "Nothing to group yet. Entries show up here by the card or account they were paid with, and by the email sender they came from. Add senders below.",
            "zh-CN": "还没有可以分组的记录。记录会按支付用的卡或账户，以及来自哪个邮件发件人显示在这里。可在下方添加发件人。",
            ja: "まだまとめられる記録がありません。支払ったカードや口座、届いたメールの送信元ごとにここへ表示されます。送信元は下で追加できます。",
          } },
        { type: "mail", label: { en: "Card and bank emails", "zh-CN": "刷卡与银行邮件", ja: "カード・銀行のメール" } },
        { type: "suggestSenders", label: { en: "Senders found in your mail", "zh-CN": "在你的邮件中找到的发件人", ja: "メールで見つかった送信元" } },
        { type: "list", label: { en: "Senders", "zh-CN": "发件人", ja: "送信元" }, collection: "mail_senders", range: "all", columns: ["label", "address"],
          empty: { en: "No senders yet. Add the address your card or bank sends purchase alerts or monthly statements from.", "zh-CN": "还没有发件人。添加信用卡或银行发送消费提醒或月度账单的地址。", ja: "送信元はまだありません。カードや銀行が利用通知や月次明細を送ってくるアドレスを追加してください。" } },
        { type: "form", label: { en: "Add a sender", "zh-CN": "添加发件人", ja: "送信元を追加" }, collection: "mail_senders", fields: ["label", "address"], submit: { en: "Add", "zh-CN": "添加", ja: "追加" } },
        {
          type: "markdown",
          text: {
            en: "Only mail from these senders is read, and only after you add them. Monthly statements are split into one expense per charge, including PDF statements attached to the email. A charge you already have from a purchase alert, a file or by hand is not added twice; anything it adds, such as the items from an order email or a receipt, goes onto the entry you have. Before the AI sees an email, any long number such as a card or account number is cut to its last four digits. Each email is read once; deleting an expense it made won't bring it back. Turn the extension off or remove a sender to stop.",
            "zh-CN": "只会读取这些发件人的邮件，且只在你添加之后。月度账单（包括邮件附带的 PDF 账单）会拆成每笔消费一条记录；已经从消费提醒、文件或手动记录过的消费不会重复添加，其中的新信息（例如订单邮件或小票里的商品）会补充到已有记录上。AI 看到邮件前，卡号、账号等长数字只保留后四位。每封邮件只读取一次；删除由它生成的支出后不会再出现。关闭扩展或移除发件人即可停止。",
            ja: "読むのはここにある送信元のメールだけで、追加した後に届いたものからです。月次明細（メールに添付された PDF の明細も含む）は利用ごとに1件の支出に分けられます。利用通知やファイル、手入力ですでにある利用は二重に追加されず、注文メールやレシートの品目などの新しい情報は既存の記録に追加されます。AI がメールを見る前に、カード番号や口座番号などの長い数字は下4桁に切り詰められます。各メールは一度だけ読まれ、そこから作られた支出を削除しても復活しません。止めるには拡張機能をオフにするか、送信元を削除してください。",
          },
        },
      ],
    },
    {
      id: "budgets",
      label: { en: "Budgets & categories", "zh-CN": "预算与类别", ja: "予算とカテゴリ" },
      blocks: [
        { type: "expenses", screen: "budgets" },
        { type: "prompts", items: [
          { label: { en: "Suggest budgets", "zh-CN": "推荐预算", ja: "予算を提案" }, ask: { en: "Suggest a monthly budget and category limits based on my last three months of spending.", "zh-CN": "根据我近三个月的支出，推荐每月预算和分类上限。", ja: "過去3か月の支出をもとに、月の予算とカテゴリの上限を提案してください。" } },
        ] },
        { type: "optionTips", label: { en: "Tidy your categories", "zh-CN": "整理你的类别", ja: "カテゴリの見直し" }, collection: "expenses", field: "category",
          amount: "amount", text: "merchant", unit: "=settings.currency", catchAll: ["other", "shopping"], where: SPEND,
          limits: { collection: "budgets", key: "category", field: "monthly" } },
      ],
    },
  ],
};

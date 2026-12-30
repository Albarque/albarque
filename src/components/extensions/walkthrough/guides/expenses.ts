import type { WalkthroughGuide } from "../types";

/** `null` means there is no guide: no offer and no Guide button. */
export const expensesGuide: WalkthroughGuide | null = {
  version: 1,
  offer: {
    en: "New to Expense book? See how it works in five short steps.",
    "zh-CN": "第一次使用记账本？用五个简短步骤了解用法。",
    ja: "家計簿は初めてですか？5つの短いステップで使い方をご案内します。",
  },
  steps: [
    {
      id: "add", view: "month", anchor: '[data-tour="expense-add"]',
      title: { en: "Record a purchase", "zh-CN": "记一笔支出", ja: "支出を記録する" },
      body: {
        en: "On This month, type the amount and where you spent it, then press Enter. A shop you've used before fills in its own category.",
        "zh-CN": "在「本月」中输入金额和商家，然后按回车。以前记过的商家会自动填上类别。",
        ja: "「今月」で金額と店名を入力し、Enter を押します。前に使った店なら、カテゴリは自動で入ります。",
      },
    },
    {
      id: "status", view: "month", anchor: '[data-tour="expense-status"]',
      title: { en: "See how the month is going", "zh-CN": "查看本月情况", ja: "今月の状況を見る" },
      body: {
        en: "This month shows what you've spent and where the month is likely to end. Choose a category under Where it went to see the entries behind its total.",
        "zh-CN": "「本月」会显示已支出的金额和月底的预计支出。在「钱花在哪里」中选择一个类别，就能看到合计由哪些记录组成。",
        ja: "「今月」には、これまでの支出と月末の見込みが表示されます。「お金の行き先」でカテゴリを選ぶと、合計のもとになった記録を確認できます。",
      },
    },
    {
      id: "coming", view: "month", anchor: '[data-tour="expense-coming"]',
      title: { en: "Know what's still to pay", "zh-CN": "了解还要付什么", ja: "これからの支払いを知る" },
      body: {
        en: "Add rent or a subscription under Recurring bills, and it appears here in the month it's due. In the week before, you can choose Paid once it goes out, or Skip if you don't have to pay this time. To record one earlier, open the bill in Recurring bills, which shows the due date it counts for.",
        "zh-CN": "在「固定账单」中添加房租或订阅后，到期的那个月会显示在这里。到期前一周起，付款后可以选择「已付」，这次不用付就选择「跳过」。想更早记录，请在「固定账单」中打开该账单，那里会显示计入哪一期。",
        ja: "家賃やサブスクを「定期支払い」に追加すると、期日の月にここに表示されます。期日の1週間前から、支払ったら「支払い済み」、今回払わないときは「見送る」を選べます。それより早く記録するときは、「定期支払い」でその支払いを開くと、どの期日の分になるかを確認できます。",
      },
    },
    {
      id: "import", view: "sources", anchor: '[data-tour="expense-import"]',
      title: { en: "Catch up from a statement", "zh-CN": "用账单补记", ja: "明細からまとめて記録する" },
      body: {
        en: "Import reads a CSV file from your bank or card. You check every line before it's saved, and you can undo the whole import later.",
        "zh-CN": "「导入」可以读取银行或信用卡的 CSV 文件。保存前可以逐条检查，之后也能撤销整次导入。",
        ja: "「取り込み」では、銀行やカードの CSV ファイルを読み込めます。保存する前に1行ずつ確認でき、あとから取り込み全体を取り消せます。",
      },
    },
    {
      id: "budget", view: "budgets", anchor: '[data-tour="expense-budget"]',
      title: { en: "Set a budget if you want one", "zh-CN": "需要时设置预算", ja: "必要なら予算を決める" },
      body: {
        en: "Budgets & categories is where you set a monthly budget, a limit for any category and your currency. You can leave the budget and limits empty.",
        "zh-CN": "在「预算与类别」中可以设置每月预算、各类别的上限和货币。预算和上限可以不填。",
        ja: "「予算とカテゴリ」では、毎月の予算、カテゴリごとの上限、通貨を設定できます。予算と上限は空のままでもかまいません。",
      },
    },
  ],
};

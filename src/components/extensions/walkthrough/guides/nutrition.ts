import type { WalkthroughGuide } from "../types";

export const nutritionGuide: WalkthroughGuide | null = {
  version: 1,
  offer: {
    en: "New here? Five short steps show how to log a meal and read your day.",
    "zh-CN": "第一次使用？五个简短步骤，了解如何记录一餐并查看当天情况。",
    ja: "はじめてですか？ 食事の記録と1日の見方を、5つの短いステップで紹介します。",
  },
  steps: [
    {
      id: "log", view: "today", anchor: '[data-tour="nutrition-log"]',
      title: { en: "Log what you ate", "zh-CN": "记录吃了什么", ja: "食べたものを記録" },
      body: {
        en: "Pick a food below the search box, or type its name and press Enter. You can add an amount, such as “150 g rice” or “2 eggs”.",
        "zh-CN": "点选搜索框下方的食物，或输入名称后按回车。也可以带上分量，例如“150克米饭”或“2个鸡蛋”。",
        ja: "検索欄の下から食品を選ぶか、名前を入力して Enter を押します。「ご飯 150g」や「卵2個」のように量も入力できます。",
      },
    },
    {
      id: "day", view: "today", anchor: '[data-tour="nutrition-day"]',
      title: { en: "See how the day stands", "zh-CN": "查看当天情况", ja: "1日の様子を見る" },
      body: {
        en: "These are the day's totals. Once you have a daily range, the part between the two marks on each bar is where to aim. ≈ marks an estimate.",
        "zh-CN": "这里是当天的合计。设置每日范围后，进度条上两条竖线之间就是参考目标。≈ 表示估算。",
        ja: "その日の合計です。1日の目安を設定すると、バーの2本の線の間が目指す範囲になります。≈ は推定値です。",
      },
    },
    {
      id: "days", view: "today", anchor: '[data-tour="nutrition-days"]',
      title: { en: "Fill in another day", "zh-CN": "补记其他日期", ja: "別の日を記録" },
      body: {
        en: "Go back with the arrow or pick a date, then log as usual. A day you skip is left out of your averages.",
        "zh-CN": "用箭头或日期返回之前的某天，像平常一样记录。没有记录的日子不计入平均值。",
        ja: "矢印や日付で前の日に戻り、いつもどおり記録できます。記録しなかった日は平均に含まれません。",
      },
    },
    {
      id: "report", view: "week", anchor: '[data-tour="nutrition-next"]',
      title: { en: "Get one thing to try", "zh-CN": "得到一条建议", ja: "試すことを1つ" },
      body: {
        en: "After three whole days, Report suggests one change, using foods you already eat.",
        "zh-CN": "完整记录三天后，报告会用你平时吃的食物给出一条建议。",
        ja: "3日分そろうと、いつもの食品を使った提案がレポートに1つ表示されます。",
      },
    },
    {
      id: "goals", view: "goals", anchor: '[data-tour="nutrition-profile"], [data-tour="nutrition-range"]',
      title: { en: "Set a range if you want one", "zh-CN": "需要时设置范围", ja: "必要なら目安を設定" },
      body: {
        en: "Six details give you a daily calorie range. You can skip this and still log meals. Weigh-ins go here too.",
        "zh-CN": "填写六项信息即可得到每日热量范围。跳过也能记录饮食。体重也在这里记录。",
        ja: "6つの項目を入力すると、1日のカロリーの目安がわかります。省いても食事は記録できます。体重もここで記録します。",
      },
    },
  ],
};

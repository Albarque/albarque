import type { WalkthroughGuide } from "../types";

export const nutritionGuide: WalkthroughGuide | null = {
  version: 2,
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
        en: "Type what you ate. An amount helps, such as “150 g rice” or “2 eggs”.",
        "zh-CN": "输入吃了什么。最好带上分量，例如“150克米饭”或“2个鸡蛋”。",
        ja: "食べたものを入力します。「ご飯 150g」や「卵2個」のように量もあると正確です。",
      },
    },
    {
      id: "day", view: "today", anchor: '[data-tour="nutrition-day"]',
      title: { en: "See how the day stands", "zh-CN": "查看当天情况", ja: "1日の様子を見る" },
      body: {
        en: "Each ring fills towards the range to aim for, marked by the thin line around it. ≈ marks an estimate. The arrows above open earlier days.",
        "zh-CN": "每个圆环会逐渐填满，外侧细线标出建议范围。≈ 表示估算。用上方的箭头可打开之前的日期。",
        ja: "それぞれの輪が、外側の細い線で示した目安に向かって埋まります。≈ は推定値です。上の矢印で前の日を開けます。",
      },
    },
    {
      id: "report", view: "week", anchor: '[data-tour="nutrition-next"]',
      title: { en: "Get one thing to try", "zh-CN": "得到一条建议", ja: "試すことを1つ" },
      body: {
        en: "After three whole days, Report suggests one change, using foods you already eat. Below it, every amount is compared with its range.",
        "zh-CN": "完整记录三天后，报告会用你平时吃的食物给出一条建议。下方会把各项数值与范围对比。",
        ja: "3日分そろうと、いつもの食品を使った提案がレポートに1つ表示されます。その下で、すべての値を目安と比べられます。",
      },
    },
    {
      id: "measurements", view: "measurements", anchor: '[data-tour="nutrition-weight"]',
      title: { en: "Watch a trend", "zh-CN": "查看趋势", ja: "推移を見る" },
      body: {
        en: "Weight has its own chart here. You can add anything else with a number, such as resting heart rate, and give it a target.",
        "zh-CN": "这里有体重的趋势图。也可以添加静息心率等任何能用数字表示的项目，并设置目标。",
        ja: "ここに体重のグラフがあります。安静時心拍数など、数字で表せるものなら何でも追加でき、目標も設定できます。",
      },
    },
    {
      id: "goals", view: "goals", anchor: '[data-tour="nutrition-profile"], [data-tour="nutrition-range"]',
      title: { en: "Set a range if you want one", "zh-CN": "需要时设置范围", ja: "必要なら目安を設定" },
      body: {
        en: "A goal and five details give you ranges of your own, worked out on this device. You can skip this: until then, general ranges for adults are shown.",
        "zh-CN": "选择目标并填写五项信息，即可在本机算出属于你的范围。也可以跳过：在此之前会显示成年人的一般参考范围。",
        ja: "目標と5つの項目を入力すると、あなたの目安をこの端末で計算します。省いてもかまいません。それまでは成人の一般的な目安を表示します。",
      },
    },
  ],
};

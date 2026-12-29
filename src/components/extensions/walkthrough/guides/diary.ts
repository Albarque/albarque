import type { WalkthroughGuide } from "../types";

export const diaryGuide: WalkthroughGuide | null = {
  version: 1,
  offer: { en: "New to Diary? See how it works in under a minute.", "zh-CN": "第一次用日记？不到一分钟就能了解。", ja: "日記は初めてですか？1分ほどで使い方がわかります。" },
  steps: [
    {
      id: "write", view: "today", anchor: '[data-tour="diary-write"]',
      title: { en: "Write today's page", "zh-CN": "写今天这一页", ja: "今日のページを書く" },
      body: {
        en: "Tap a mood, or type on the page. It saves as you write. The arrows next to the date take you to the days before.",
        "zh-CN": "点一个心情，或直接在页面上写，内容会自动保存。日期旁的箭头可以翻到前面的日子。",
        ja: "気分をタップするか、ページにそのまま書きます。書くと自動で保存されます。日付の横の矢印で前の日に移れます。",
      },
    },
    {
      id: "read", view: "month", anchor: '[data-tour="diary-search"]',
      title: { en: "Read back, or find a day", "zh-CN": "重读，或找到某一天", ja: "読み返す、日を探す" },
      body: {
        en: "Entries shows your days in full, newest first. Search for any words you wrote, or pick a day in the calendar.",
        "zh-CN": "「往日日记」从最近的一天开始，完整显示每篇日记。可以搜索写过的任何词，或在日历里选一天。",
        ja: "「日記一覧」には、新しい日から順に全文が並びます。書いた言葉で検索したり、カレンダーで日を選んだりできます。",
      },
    },
    {
      id: "lock", view: "alba", anchor: '[data-tour="lock-settings"]',
      title: { en: "Keep it to yourself", "zh-CN": "只给自己看", ja: "自分だけのものに" },
      body: {
        en: "If other people use this computer, set a PIN here. Diary then asks for it before showing anything.",
        "zh-CN": "如果别人也用这台电脑，可以在这里设置 PIN。之后打开日记需要先输入。",
        ja: "ほかの人もこのパソコンを使うなら、ここで PIN を設定できます。日記を表示する前に入力を求めます。",
      },
    },
  ],
};

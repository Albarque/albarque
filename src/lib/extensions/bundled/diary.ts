import type { ExtensionManifest, JournalFields } from "../manifest";
/**
 * The Official diary: writing, photos, drawings, templates and the look-back
 * views, all on this computer. Alba joins only when the user turns it on
 * (companion settings): it never reads entries marked private, writes at most
 * one entry a day of its own, and everything it finds is a chip or a proposal.
 * Interactive search requires separate chat consent and exposes no photos or write tools.
 */
const fields: JournalFields = { text: "body", mark: "mood", energy: "energy", media: "photos", template: "template", layout: "layout", author: "author", private: "private", status: "status", recap: "recap" };
const l = (en: string, zh: string, ja: string) => ({ en, "zh-CN": zh, ja });
export const diaryExtension: ExtensionManifest = {
  id: "org.albarque.diary",
  toolPrefix: "diary",
  name: { en: "Diary", "zh-CN": "日记", ja: "日記" },
  summary: {
    en: "Write, draw or drop in photos for each day, on pages that look good, and look back by month and year.",
    "zh-CN": "每天写几句、画一画或放几张照片，选一页好看的纸，按月、按年回顾。",
    ja: "毎日、書いたり描いたり写真を貼ったり。好きなページで残して、月や年で振り返れます。",
  },
  description: {
    en: "On a tired day, tap a mood or add a photo and you're done. On other days, pick a page (lined notebook, three good things, travel day and more), write, add photos in a few layouts, or draw. Look back with a month of photos, a year in colours, and a timeline you can search. Turn on the Diary layer in Calendar to see entries next to your events. Everything stays on this computer, and Alba reads it only if you turn that on.",
    "zh-CN": "累的时候，点一个心情或放一张照片就好。其他日子，选一页纸（横线本、三件好事、旅行日等），写下来，用几种排版放照片，或者画几笔。可以按月看照片、按年看心情颜色，也能在时间线里搜索。在日历中打开日记图层，就能在日程旁看到日记。所有内容都保存在这台电脑上，只有你打开后 Alba 才会读取。",
    ja: "疲れた日は、気分をタップするか写真を1枚追加するだけ。ほかの日は、ページ（罫線ノート、3つのよいこと、旅の日など）を選んで書いたり、写真をレイアウトしたり、絵を描いたり。月ごとの写真、1年の気分の色、検索できるタイムラインで振り返れます。カレンダーで日記レイヤーをオンにすると、予定の横に日記が表示されます。すべてこのパソコンに保存され、Alba が読むのはあなたがオンにしたときだけです。",
  },
  version: "0.6.1",
  engine: ">=0.1.4",
  schemaVersion: 1,
  tier: "official",
  author: "Albarque",
  licence: "AGPL-3.0-only",
  icon: "notebook",
  topics: ["journal"],
  dataTags: ["personal"],
  permissions: ["media", "ai", "workspace.propose", "notifications", "maps"],
  routing: { when: "The user's diary or journal.", examples: ["Open my diary"] },
  skill: "Manual entry only.",
  collections: [
    {
      id: "entries",
      label: { en: "Entries", "zh-CN": "日记", ja: "日記" },
      dateField: "date",
      fields: [
        { name: "date", type: "date", required: true, label: { en: "Date", "zh-CN": "日期", ja: "日付" } },
        {
          name: "author", type: "enum", options: ["you", "alba"], label: { en: "Written by", "zh-CN": "作者", ja: "書いた人" },
          optionLabels: { you: { en: "You", "zh-CN": "你", ja: "あなた" }, alba: { en: "Alba", "zh-CN": "Alba", ja: "Alba" } },
        },
        {
          name: "mood", type: "enum", options: ["great", "good", "okay", "low", "bad"], label: { en: "Mood", "zh-CN": "心情", ja: "気分" },
          optionIcons: { great: "😄", good: "🙂", okay: "😐", low: "😕", bad: "😢" },
          optionLabels: {
            great: { en: "Great", "zh-CN": "很好", ja: "最高" },
            good: { en: "Good", "zh-CN": "不错", ja: "よい" },
            okay: { en: "Okay", "zh-CN": "一般", ja: "ふつう" },
            low: { en: "Low", "zh-CN": "低落", ja: "いまいち" },
            bad: { en: "Bad", "zh-CN": "很糟", ja: "つらい" },
          },
        },
        { name: "energy", type: "integer", min: 1, max: 5, label: { en: "Energy", "zh-CN": "精力", ja: "元気" } },
        { name: "body", type: "richtext", label: { en: "Entry", "zh-CN": "正文", ja: "本文" } },
        { name: "photos", type: "media", label: { en: "Photos and drawings", "zh-CN": "照片和手绘", ja: "写真と絵" } },
        { name: "private", type: "boolean", label: l("Private from Alba", "不让 Alba 读", "Alba に見せない") },
        {
          name: "status", type: "enum", options: ["proposed", "kept"], label: l("Alba's entry", "Alba 的日记", "Alba の日記"),
          optionLabels: { proposed: l("Waiting for you", "等你确认", "確認待ち"), kept: l("Kept", "已保留", "保存済み") },
        },
        {
          name: "recap", type: "enum", options: ["week", "year"], label: l("Recap", "回顾", "ふりかえり"),
          optionLabels: { week: l("Week in review", "一周回顾", "1週間のふりかえり"), year: l("Year in review", "年度回顾", "1年のふりかえり") },
        },
        { name: "template", type: "string", maxLength: 32, label: { en: "Page", "zh-CN": "页面", ja: "ページ" } },
        {
          name: "layout", type: "enum", options: ["single", "pair", "grid", "scatter"], label: { en: "Photo layout", "zh-CN": "照片排版", ja: "写真のレイアウト" },
          optionLabels: {
            single: { en: "One large", "zh-CN": "单张大图", ja: "大きく1枚" },
            pair: { en: "Side by side", "zh-CN": "左右并排", ja: "横に並べる" },
            grid: { en: "Grid", "zh-CN": "网格", ja: "グリッド" },
            scatter: { en: "Polaroids", "zh-CN": "拍立得", ja: "ポラロイド" },
          },
        },
      ],
    },
    {
      id: "mentions",
      label: l("Found by Alba", "Alba 找到的", "Alba が見つけたもの"),
      dateField: "date",
      fields: [
        { name: "date", type: "date", required: true, label: l("Date", "日期", "日付") },
        { name: "entry", type: "string", required: true, maxLength: 64, label: l("Entry", "日记", "日記") },
        {
          name: "kind", type: "enum", required: true, options: ["person", "place", "todo", "promise", "fact"], label: l("Kind", "类型", "種類"),
          optionLabels: { person: l("Person", "人", "人"), place: l("Place", "地点", "場所"), todo: l("To-do", "待办", "やること"), promise: l("Follow-up", "跟进", "フォローアップ"), fact: l("About you", "关于你", "あなたについて") },
        },
        { name: "label", type: "string", required: true, maxLength: 160, label: l("What", "内容", "内容") },
        { name: "ref", type: "string", maxLength: 120, label: l("Link", "链接", "リンク") },
        {
          name: "state", type: "enum", options: ["auto", "proposed"], label: l("State", "状态", "状態"),
          optionLabels: { auto: l("Linked", "已关联", "リンク済み"), proposed: l("In Approvals", "待批准", "承認待ち") },
        },
        // Where a place is, once looked up on OpenStreetMap: "found" with lat and lon, "none" when the name gave nothing, "hidden" when you took the pin off.
        { name: "geo", type: "enum", options: ["found", "none", "hidden"], label: l("On the map", "地图上", "地図上") },
        { name: "lat", type: "number", min: -90, max: 90, label: l("Latitude", "纬度", "緯度") },
        { name: "lon", type: "number", min: -180, max: 180, label: l("Longitude", "经度", "経度") },
      ],
    },
    {
      id: "prompts",
      label: l("Evening questions", "晚间提问", "夜の質問"),
      dateField: "date",
      fields: [
        { name: "date", type: "date", required: true, label: l("Date", "日期", "日付") },
        { name: "question", type: "text", required: true, maxLength: 400, label: l("Question", "问题", "質問") },
        { name: "answer", type: "text", maxLength: 4000, label: l("Answer", "回答", "答え") },
        {
          name: "state", type: "enum", options: ["asked", "answered", "dismissed"], label: l("State", "状态", "状態"),
          optionLabels: { asked: l("Asked", "已提问", "質問中"), answered: l("Answered", "已回答", "回答済み"), dismissed: l("Skipped", "已跳过", "スキップ") },
        },
      ],
    },
  ],
  companion: { collection: "entries", fields: fields as Required<Pick<JournalFields, "author" | "private" | "status">> & JournalFields, mentions: "mentions", prompts: "prompts" },
  templates: [
    { id: "plain", label: { en: "Plain page", "zh-CN": "空白页", ja: "無地" }, paper: "plain", font: "sans", accent: "ink" },
    { id: "notebook", label: { en: "Lined notebook", "zh-CN": "横线本", ja: "罫線ノート" }, paper: "lined", font: "serif", accent: "sky" },
    {
      id: "good_things", label: { en: "Three good things", "zh-CN": "三件好事", ja: "3つのよいこと" }, paper: "dots", font: "hand", accent: "amber",
      sections: [{ en: "Three good things today", "zh-CN": "今天的三件好事", ja: "今日の3つのよいこと" }],
    },
    {
      id: "gratitude", label: { en: "Gratitude", "zh-CN": "感恩", ja: "感謝" }, paper: "kraft", font: "hand", accent: "rose",
      sections: [{ en: "I'm grateful for", "zh-CN": "我感谢的事", ja: "感謝していること" }, { en: "Someone who made my day", "zh-CN": "让我今天开心的人", ja: "今日うれしかった人" }],
    },
    {
      id: "travel", label: { en: "Travel day", "zh-CN": "旅行日", ja: "旅の日" }, paper: "grid", font: "sans", accent: "sky",
      sections: [{ en: "Where I went", "zh-CN": "去了哪里", ja: "行った場所" }, { en: "What I ate", "zh-CN": "吃了什么", ja: "食べたもの" }, { en: "Best moment", "zh-CN": "最棒的时刻", ja: "いちばんの瞬間" }],
    },
    {
      id: "reflection", label: { en: "Evening reflection", "zh-CN": "睡前回顾", ja: "夜のふりかえり" }, paper: "lined", font: "serif", accent: "lilac",
      sections: [{ en: "What happened", "zh-CN": "发生了什么", ja: "あったこと" }, { en: "How I felt", "zh-CN": "我的感受", ja: "感じたこと" }, { en: "Tomorrow", "zh-CN": "明天", ja: "あした" }],
    },
    {
      id: "dreams", label: { en: "Dream log", "zh-CN": "梦境记录", ja: "夢日記" }, paper: "night", font: "serif", accent: "lilac",
      sections: [{ en: "The dream", "zh-CN": "梦见了什么", ja: "見た夢" }, { en: "How it felt", "zh-CN": "梦里的感觉", ja: "夢の中の気持ち" }],
    },
    { id: "sketchbook", label: { en: "Sketchbook", "zh-CN": "速写本", ja: "スケッチブック" }, paper: "dots", font: "hand", accent: "sage" },
  ],
  calendarLayer: { collection: "entries", label: { en: "Diary", "zh-CN": "日记", ja: "日記" }, fields },
  discovery: { version: 1, purpose: "companion", output: "owner-text", creations: true, today: { photoField: "photos" } },
  tools: [],
  views: [
    {
      id: "today", label: { en: "Today", "zh-CN": "今天", ja: "今日" },
      blocks: [
        { type: "companion", label: l("Alba", "Alba", "Alba") },
        { type: "onthisday", label: { en: "On this day", "zh-CN": "那年今日", ja: "あの日の今日" }, collection: "entries", fields },
        { type: "composer", label: { en: "Today", "zh-CN": "今天", ja: "今日" }, collection: "entries", fields },
      ],
    },
    { id: "month", label: { en: "Month", "zh-CN": "月", ja: "月" }, blocks: [{ type: "month", label: { en: "Month", "zh-CN": "月", ja: "月" }, collection: "entries", fields }] },
    { id: "timeline", label: { en: "Timeline", "zh-CN": "时间线", ja: "タイムライン" }, blocks: [{ type: "timeline", label: { en: "Timeline", "zh-CN": "时间线", ja: "タイムライン" }, collection: "entries", fields }] },
    // Looking back: the year at a glance, how mood and energy moved, and where you went.
    { id: "trends", label: l("Trends", "趋势", "傾向"), blocks: [
      { type: "pixels", label: { en: "Year in pixels", "zh-CN": "年度心情", ja: "1年のピクセル" }, collection: "entries", fields },
      { type: "trends", label: l("Mood and energy", "心情与精力", "気分と元気"), collection: "entries", fields },
      { type: "map", label: l("Places", "地点", "場所"), collection: "entries", fields },
    ] },
    { id: "book", label: l("Book", "成书", "本"), blocks: [{ type: "book", label: l("Make a book", "做成一本书", "本にする"), collection: "entries", fields }] },
    { id: "alba", label: l("Settings", "设置", "設定"), blocks: [
      { type: "companionSettings", label: l("Alba and privacy", "Alba 与隐私", "Alba とプライバシー") },
      { type: "lockSettings", label: l("Diary lock", "日记锁", "日記のロック") },
    ] },
  ],
};

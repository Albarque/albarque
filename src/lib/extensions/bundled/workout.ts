import type { ExtensionManifest } from "../manifest";
import { WORKOUT } from "../access";
const l = (en: string, zh: string, ja: string) => ({ en, "zh-CN": zh, ja });
const routine = l("Weekly routine", "每周训练安排", "週の運動計画");
const sessions = l("Sessions", "训练记录", "セッション");
const fields = ["date", "activity", "minutes", "intensity", "status"];
export const workoutExtension: ExtensionManifest = {
  id: WORKOUT, toolPrefix: "workout", version: "0.1.0", schemaVersion: 1, engine: ">=0.2.0",
  name: l("Workout", "运动训练", "ワークアウト"), icon: "dumbbell", tier: "official", author: "Albarque", licence: "AGPL-3.0-only",
  topics: ["workout", "exercise", "training"], dataTags: ["health"],
  summary: l("Plan a routine, log sessions and compare training with Nutrition.",
    "安排训练、记录运动，并结合营养记录回顾训练。", "運動を計画・記録し、栄養記録と一緒に振り返ります。"),
  permissions: ["ai", "context.read"],
  routing: { when: "A training routine, planned or completed workouts and exercise sessions.", examples: ["Log this workout", "How often did I train this month?"] },
  skill: "Manual entry only.",
  context: { version: 1, collection: "sessions", visible: "searchable", fields },
  collections: [
    { id: "settings", label: routine, single: true, fields: [
      { name: "focus", type: "enum", required: true, options: ["consistency", "strength", "endurance", "mobility", "general"],
        label: l("Focus", "训练重点", "目的"), optionLabels: { consistency: l("Consistency", "规律运动", "習慣化"), strength: l("Strength", "力量", "筋力"),
          endurance: l("Endurance", "耐力", "持久力"), mobility: l("Mobility", "灵活性", "柔軟性"), general: l("General activity", "日常活动", "日常の運動") } },
      { name: "days_per_week", type: "integer", min: 1, max: 7, required: true, label: l("Days per week", "每周天数", "週の日数") },
    ] },
    { id: "sessions", dateField: "date", label: sessions, fields: [
      { name: "date", type: "date", required: true, label: l("Date", "日期", "日付") },
      { name: "activity", type: "string", maxLength: 80, required: true, label: l("Activity", "运动", "運動") },
      { name: "minutes", type: "integer", min: 1, max: 1440, required: true, label: l("Minutes", "分钟", "分") },
      { name: "intensity", type: "enum", options: ["light", "moderate", "vigorous"], label: l("Intensity", "强度", "強度"),
        optionLabels: { light: l("Light", "轻度", "軽い"), moderate: l("Moderate", "中等", "中程度"), vigorous: l("Vigorous", "高强度", "激しい") } },
      { name: "status", type: "enum", required: true, label: l("Status", "状态", "状態"), options: ["completed", "planned", "cancelled"],
        optionLabels: { completed: l("Completed", "已完成", "完了"), planned: l("Planned", "计划中", "予定"), cancelled: l("Cancelled", "已取消", "キャンセル") } },
      { name: "searchable", type: "boolean", defaultValue: false, label: l("Include in workspace search", "加入工作区搜索", "ワークスペース検索に含める") },
    ] },
  ],
  tools: [
    { kind: "insert", name: "log_session", collection: "sessions", fields, description: "Log one requested workout. Confirm whether planned or completed." },
    { kind: "query", name: "sessions", collection: "sessions", limit: 60, description: "List workouts by date, including status and intensity." },
    { kind: "query", name: "routine", collection: "settings", description: "Read the training focus and weekly frequency." },
  ],
  views: [
    { id: "sessions", label: sessions, blocks: [
      { type: "form", collection: "sessions", label: l("Add a session", "添加训练", "運動を追加"), fields: [...fields, "searchable"] },
      { type: "list", label: l("Last 30 days", "最近30天", "過去30日間"), collection: "sessions", range: "30d", columns: [...fields, "searchable"], edit: ["status", "intensity", "searchable"] },
      { type: "list", label: l("Plans", "计划", "予定"), collection: "sessions", range: "all", where: [{ field: "status", is: ["planned"] }], columns: fields, edit: ["status"], hideEmpty: true },
    ] },
    { id: "routine", label: routine, blocks: [
      { type: "form", collection: "settings", label: routine, fields: ["focus", "days_per_week"] },
    ] },
  ],
};

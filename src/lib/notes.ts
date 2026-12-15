export const DAILY_NOTES_FOLDER = "Daily notes";
export const NOTE_AI_ACTIONS = ["refine", "summarize", "extract_tasks", "outline"] as const;
export type NoteAiAction = typeof NOTE_AI_ACTIONS[number];
export const NOTE_AI_MAX_TEXT = 24_000;
export const NOTE_AI_MAX_INSTRUCTIONS = 2_000;
export function localNoteDate(date = new Date()) {
  return [String(date.getFullYear()).padStart(4, "0"), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}
export function isDailyNoteDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T00:00:00Z");
  return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === value;
}
const RESERVED_NOTE_TITLES = new Set(["agents.md", "identity.md", "soul.md", "user.md", "tools.md", "heartbeat.md", "memory.md", "index.md"]);
export function isReservedNoteTitle(title: string) {
  return RESERVED_NOTE_TITLES.has(title.trim().toLowerCase());
}

/**
 * Alba as a journal companion: the settings the user chooses, and what the
 * server keeps between runs. Shared by the server and the settings screen.
 */

export type CompanionMode = "propose" | "auto";
export type CompanionSettings = {
  /** Background reading only. Null until the owner answers the first-run question. */
  learning: boolean | null;
  /** Set only by the host. Older entries stay excluded until the owner includes them. */
  readingSince?: string;
  /** Separate consent for interactive chat searches. */
  chatSearch?: boolean;
  /** Host-controlled. Null explicitly includes earlier entries in chat. */
  chatReadingSince?: string | null;
  /** New entries start private from Alba. */
  defaultPrivate: boolean;
  /** Alba's own entry: a card to keep, or written straight into the diary. */
  mode: CompanionMode;
  /** Local time of the evening question and Alba's entry, "HH:MM". */
  evening: string;
  /** One gentle evening question after three days without writing. */
  prompts: boolean;
  /** Alba writes its own entry for the day. */
  albaEntries: boolean;
  /** A weekly recap on Sunday evening and a yearly one on 31 December, as Alba's entries. */
  recaps: boolean;
  /** Place names Alba found are looked up on OpenStreetMap to pin them on the map. Off until the user asks. */
  placeLookups: boolean;
  /** A daily notification to write, at `reminderTime`, on days without an entry of the user's own. Works without Alba. */
  reminder: boolean;
  /** Local time of the reminder, "HH:MM". */
  reminderTime: string;
};
/** What the server keeps between runs (never shown or set by the page). */
export type CompanionState = { lastAlbaDay?: string; lastPromptDay?: string; lastWeekRecap?: string; lastYearRecap?: string; lastReminderDay?: string; error?: string | null };
export const COMPANION_DEFAULTS: CompanionSettings = { learning: null, defaultPrivate: false, mode: "propose", evening: "21:30", prompts: true, albaEntries: true, recaps: true, placeLookups: false, reminder: false, reminderTime: "21:00" };
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Settings from stored JSON, with defaults for anything missing or wrong. */
export function companionSettings(value: unknown): CompanionSettings {
  const v = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return {
    ...(typeof v.readingSince === "string" ? { readingSince: v.readingSince } : {}),
    learning: typeof v.learning === "boolean" ? v.learning : null,
    defaultPrivate: v.defaultPrivate === true,
    mode: v.mode === "auto" ? "auto" : "propose",
    evening: typeof v.evening === "string" && TIME.test(v.evening) ? v.evening : COMPANION_DEFAULTS.evening,
    prompts: v.prompts !== false,
    albaEntries: v.albaEntries !== false,
    recaps: v.recaps !== false,
    // Existing grants inherited the companion cutoff. Freeze it before
    // changing either setting so a later change cannot expand the other.
    ...(v.chatSearch === true && (v.learning === true || v.chatReadingSince !== undefined) && {
      chatSearch: true,
      chatReadingSince: v.chatReadingSince === null || typeof v.chatReadingSince === "string" ? v.chatReadingSince :
        typeof v.readingSince === "string" ? v.readingSince : null,
    }),
    placeLookups: v.placeLookups === true,
    reminder: v.reminder === true,
    reminderTime: typeof v.reminderTime === "string" && TIME.test(v.reminderTime) ? v.reminderTime : COMPANION_DEFAULTS.reminderTime,
  };
}
export function companionState(value: unknown): CompanionState {
  const v = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return {
    ...(typeof v.lastAlbaDay === "string" && DAY.test(v.lastAlbaDay) ? { lastAlbaDay: v.lastAlbaDay } : {}),
    ...(typeof v.lastPromptDay === "string" && DAY.test(v.lastPromptDay) ? { lastPromptDay: v.lastPromptDay } : {}),
    ...(typeof v.lastWeekRecap === "string" && DAY.test(v.lastWeekRecap) ? { lastWeekRecap: v.lastWeekRecap } : {}),
    ...(typeof v.lastYearRecap === "string" && DAY.test(v.lastYearRecap) ? { lastYearRecap: v.lastYearRecap } : {}),
    ...(typeof v.lastReminderDay === "string" && DAY.test(v.lastReminderDay) ? { lastReminderDay: v.lastReminderDay } : {}),
    ...(typeof v.error === "string" ? { error: v.error.slice(0, 200) } : {}),
  };
}
/** A settings change from the page: only known keys with valid values; undefined when nothing valid. */
export function companionPatch(input: unknown): Partial<CompanionSettings> | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return undefined;
  const v = input as Record<string, unknown>;
  const patch: Partial<CompanionSettings> = {};
  if (typeof v.learning === "boolean") patch.learning = v.learning;
  if (typeof v.chatSearch === "boolean") patch.chatSearch = v.chatSearch;
  if (typeof v.defaultPrivate === "boolean") patch.defaultPrivate = v.defaultPrivate;
  if (v.mode === "propose" || v.mode === "auto") patch.mode = v.mode;
  if (typeof v.evening === "string" && TIME.test(v.evening)) patch.evening = v.evening;
  if (typeof v.prompts === "boolean") patch.prompts = v.prompts;
  if (typeof v.albaEntries === "boolean") patch.albaEntries = v.albaEntries;
  if (typeof v.recaps === "boolean") patch.recaps = v.recaps;
  if (typeof v.placeLookups === "boolean") patch.placeLookups = v.placeLookups;
  if (typeof v.reminder === "boolean") patch.reminder = v.reminder;
  if (typeof v.reminderTime === "string" && TIME.test(v.reminderTime)) patch.reminderTime = v.reminderTime;
  return Object.keys(patch).length ? patch : undefined;
}
/** How long a proposed Alba entry waits before it is dropped, in days. */
export const PROPOSAL_DAYS = 3;
export function withinReadingScope(settings: CompanionSettings | undefined, row: { createdAt: string }, use: "chat" | "background" = "background") {
  const since = use === "chat" ? settings?.chatReadingSince : settings?.readingSince;
  return since == null || Date.parse(row.createdAt) >= Date.parse(since);
}

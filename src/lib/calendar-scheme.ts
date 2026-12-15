import { localizedCopy } from "./preferences";
import { calendarKeywordMatches, type CalendarColorRule } from "./calendar-color-scheme";
import { DEFAULT_GOOGLE_EVENT_COLORS, googleEventColor, type GoogleCalendarColorOption } from "./google-calendar-colors";
export type CalendarCategory = CalendarColorRule & { enabled: boolean; parentId: string | null };
export type CalendarScheme = {
  schemaVersion: 2;
  preset: "simple" | "detailed" | "custom" | "legacy";
  mode: "keywords" | "existing";
  categories: CalendarCategory[];
  sharedKeywords: string[];
  // Retained for the v2 storage contract and older saved schemes.
  urgency: { enabled: boolean; name: string; keywords: string[]; colorOverride: boolean; colorId: string };
};
export type SavedCalendarScheme = { scheme: CalendarScheme; version: string | null; legacyVersion: string | null; source: "default" | "legacy" | "saved" };
export type CalendarSchemeEvent = { id: string; title: string; sourceColor?: string; explicitColorId?: string };
export type KeywordResolutions = Record<string, string>;
export type SchemeConflict = { id: string; kind: "keyword" | "overlap" | "color"; message: string; keyword?: string; categoryIds: string[]; suggestedOwner?: string };
export type SchemeReview = {
  scheme: CalendarScheme; conflicts: SchemeConflict[]; adjustments: string[]; changes: string[];
  events: Array<{ id: string; title: string; before: string; after: string; oldColor?: string; newColor?: string; changed: boolean; matches: string[] }>;
  totalEvents: number; truncated: boolean;
};
export const CALENDAR_SCHEME_LIMIT = 32;
const normalize = (value: string) => value.normalize("NFKC").toLocaleLowerCase("en").trim().replace(/\s+/g, " ");
const colorIds = new Set(DEFAULT_GOOGLE_EVENT_COLORS.map((color) => color.id));
const category = (id: string, name: string, colorId: string, keywords: string[], parentId: string | null = null): CalendarCategory => ({ id, name, colorId, keywords, enabled: true, parentId });
export function calendarSchemePreset(preset: "simple" | "detailed"): CalendarScheme {
  const studyKeywords = ["study", "learn", "course", "class", "research", "teaching", "seminar", "lecture", "zemi", "ゼミ", "研讨课", "研討課", "研讨会", "研討會"];
  const categories = [
    category("work-study", "Work & study", "9", ["work", "meeting", "standup", "review", "presentation", "project", "deadline", "office", ...studyKeywords]),
    category("family", "Family", "5", ["family", "childcare", "caregiving"]),
    category("social", "Social", "10", ["lunch", "dinner", "coffee", "drinks", "beer", "party", "friends", "hangout", "date"]),
    category("health", "Health & care", "11", ["doctor", "medical", "hospital", "clinic", "dentist", "pharmacy", "health", "appointment", "exercise", "gym"]),
    category("travel", "Travel & commuting", "6", ["flight", "train", "trip", "travel", "airport", "hotel", "commute"]),
    category("admin", "Life admin & chores", "8", ["admin", "paperwork", "visa", "passport", "renewal", "chores", "errands"]),
    category("personal", "Personal & leisure", "3", ["hobby", "leisure", "rest", "movie", "reading", "personal project", "concert", "コンサート", "演唱会", "音楽会"])
  ];
  if (preset === "detailed") categories.splice(1, 0,
    category("work", "Work", "9", ["work", "office", "standup", "presentation"], "work-study"),
    category("study", "Study", "3", studyKeywords, "work-study")
  );
  return { schemaVersion: 2, preset, mode: "keywords", categories, sharedKeywords: [], urgency: { enabled: false, name: "Urgent", keywords: [], colorOverride: false, colorId: "4" } };
}
export function calendarSchemeFromLegacy(rules: CalendarColorRule[]): CalendarScheme {
  const urgent = rules.find((rule) => rule.id === "urgent");
  return {
    schemaVersion: 2, preset: "legacy", mode: "keywords", sharedKeywords: [],
    categories: rules.filter((rule) => rule.id !== "urgent").map((rule) => ({ ...rule, keywords: [...rule.keywords], enabled: true, parentId: null })),
    urgency: { enabled: Boolean(urgent), name: urgent?.name ?? "Urgent", keywords: [...(urgent?.keywords ?? [])], colorOverride: Boolean(urgent), colorId: urgent?.colorId ?? "4" }
  };
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid color scheme.");
  return value as Record<string, unknown>;
}
function keywords(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 50 || value.some((word) => typeof word !== "string" || word.length > 80)) throw new Error("Use at most 50 keywords per rule, each up to 80 characters.");
  return [...new Set(value.map((word: string) => normalize(word)).filter(Boolean))];
}
function name(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.length > 120) throw new Error("Category names must contain 1–120 characters.");
  return value.trim();
}
function color(value: unknown): string {
  if (typeof value !== "string" || !colorIds.has(value)) throw new Error("Choose a supported calendar color.");
  return value;
}
export function validateCalendarScheme(input: unknown): CalendarScheme {
  const value = record(input);
  if (value.schemaVersion !== 2 || typeof value.preset !== "string" || !["simple", "detailed", "custom", "legacy"].includes(value.preset) || typeof value.mode !== "string" || !["keywords", "existing"].includes(value.mode)) throw new Error("Invalid scheme version, preset or matching mode.");
  if (!Array.isArray(value.categories) || value.categories.length > CALENDAR_SCHEME_LIMIT) throw new Error("Use at most 32 calendar categories.");
  const ids = new Set<string>(), names = new Set<string>();
  const categories = value.categories.map((input): CalendarCategory => {
    const item = record(input);
    if (typeof item.id !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(item.id) || ids.has(item.id)) throw new Error("Invalid or duplicate category ID.");
    ids.add(item.id);
    const label = name(item.name);
    if (names.has(normalize(label))) throw new Error("Category names must be different. Rename the duplicate category.");
    names.add(normalize(label));
    if (typeof item.enabled !== "boolean" || !(item.parentId === null || typeof item.parentId === "string")) throw new Error("Invalid category settings.");
    return { id: item.id, name: label, colorId: color(item.colorId), keywords: keywords(item.keywords), enabled: item.enabled, parentId: item.parentId };
  });
  const byId = new Map(categories.map((item) => [item.id, item]));
  for (const item of categories) if (item.parentId !== null) {
    const parent = byId.get(item.parentId);
    if (!parent || parent.id === item.id || parent.parentId !== null) throw new Error("Use one group level with an existing parent; cycles and nested groups are not allowed.");
  }
  const urgency = record(value.urgency);
  if (typeof urgency.enabled !== "boolean" || typeof urgency.colorOverride !== "boolean") throw new Error("Invalid urgency settings.");
  const scheme: CalendarScheme = {
    schemaVersion: 2, preset: value.preset as CalendarScheme["preset"], mode: value.mode as CalendarScheme["mode"], categories, sharedKeywords: keywords(value.sharedKeywords ?? []),
    urgency: { enabled: urgency.enabled, name: name(urgency.name), keywords: keywords(urgency.keywords), colorOverride: urgency.colorOverride, colorId: color(urgency.colorId) }
  };
  if (categories.reduce((total, item) => total + item.keywords.length, scheme.urgency.keywords.length) > 400) throw new Error("Use at most 400 keywords across the scheme.");
  return scheme;
}
function categoryMatches(title: string, scheme: CalendarScheme) {
  const byId = new Map(scheme.categories.map((item) => [item.id, item]));
  const all = scheme.categories.flatMap((item, index) => {
    if (!item.enabled || item.parentId && !byId.get(item.parentId)?.enabled) return [];
    const found = item.keywords.filter((keyword) => calendarKeywordMatches(title, keyword)).sort((a, b) => b.length - a.length);
    return found.length ? [{ category: item, keyword: found[0], index }] : [];
  });
  const parents = new Set(all.flatMap((match) => match.category.parentId ? [match.category.parentId] : []));
  return all.filter((match) => !parents.has(match.category.id)).sort((a, b) => b.keyword.length - a.keyword.length || a.index - b.index);
}
export function resolveCalendarSchemeEvent(event: CalendarSchemeEvent, scheme: CalendarScheme, palette: GoogleCalendarColorOption[] = DEFAULT_GOOGLE_EVENT_COLORS, locale?: string) {
  const matches = scheme.mode === "keywords" ? categoryMatches(event.title, scheme) : [];
  const winner = matches[0];
  const explicit = event.explicitColorId ? googleEventColor(event.explicitColorId, palette) : undefined;
  const displayColor = explicit ?? (winner ? googleEventColor(winner.category.colorId, palette) : event.sourceColor);
  const explanation = [
    winner ? winner.category.name + " (“" + winner.keyword + "”)" : scheme.mode === "existing" ? localizedCopy(locale, "Existing calendar color", "现有日历颜色", "カレンダーの既存の色") : localizedCopy(locale, "No category keyword matched", "未匹配类别关键词", "一致するカテゴリのキーワードなし"),
    explicit ? localizedCopy(locale, "Manual event color", "手动设置的日程颜色", "手動で設定した色") : ""
  ].filter(Boolean).join(" · ");
  return { category: winner?.category, keyword: winner?.keyword, displayColor, explanation, matches: matches.map((match) => match.category.name) };
}
/** Effective color for local calendar items; automatic choices never become manual overrides. */
export function resolveAlbarqueCalendarColor(event: CalendarSchemeEvent, scheme: CalendarScheme, palette: GoogleCalendarColorOption[] = DEFAULT_GOOGLE_EVENT_COLORS) {
  const explicitColorId = DEFAULT_GOOGLE_EVENT_COLORS.some(option => option.id === event.explicitColorId) ? event.explicitColorId : undefined;
  const match = resolveCalendarSchemeEvent({ ...event, explicitColorId }, scheme, palette);
  const colorId = explicitColorId || match.category?.colorId || "10";
  const color = palette.find(option => option.id === colorId) ?? DEFAULT_GOOGLE_EVENT_COLORS.find(option => option.id === colorId)!;
  return { ...match, colorId, colorName: color.name, displayColor: color.background };
}
export function reviewCalendarScheme(input: unknown, previous: CalendarScheme, events: CalendarSchemeEvent[] = [], resolutions: KeywordResolutions = {}, palette = DEFAULT_GOOGLE_EVENT_COLORS, locale?: string): SchemeReview {
  const copy = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  const scheme = validateCalendarScheme(input);
  const previousScheme = validateCalendarScheme(previous);
  const choices = record(resolutions);
  if (Object.keys(choices).length > 400) throw new Error("Too many conflict resolutions.");
  for (const [term, choice] of Object.entries(choices)) if (term !== normalize(term) || term.length > 80 || typeof choice !== "string" || choice !== "shared" && !scheme.categories.some((item) => item.id === choice)) throw new Error("Invalid keyword resolution.");
  const conflicts: SchemeConflict[] = [], adjustments: string[] = [];
  const enabled = scheme.categories.filter((item) => item.enabled && (!item.parentId || scheme.categories.some((parent) => parent.id === item.parentId && parent.enabled)));
  const owners = new Map<string, CalendarCategory[]>();
  for (const item of enabled) for (const keyword of item.keywords) owners.set(keyword, [...(owners.get(keyword) ?? []), item]);
  for (const [keyword, categories] of owners) if (categories.length > 1) {
    const hierarchyOnly = categories.every((item) => item.id === categories[0].id || item.parentId === categories[0].id || categories[0].parentId === item.id);
    const suggestedOwner = categories[0].id;
    conflicts.push({ id: "keyword:" + keyword, kind: "keyword", keyword, categoryIds: categories.map((item) => item.id), suggestedOwner: hierarchyOnly ? "shared" : suggestedOwner, message: copy("“" + keyword + "” matches ", "“" + keyword + "”匹配以下类别：", "「" + keyword + "」に一致するカテゴリ：") + categories.map((item) => item.name).join(" / ") + copy(".", "。", "。") });
    const choice = (Object.hasOwn(choices, keyword) ? choices[keyword] : undefined) ?? (hierarchyOnly || scheme.sharedKeywords.includes(keyword) ? "shared" : suggestedOwner);
    if (choices[keyword] === "shared" && !scheme.sharedKeywords.includes(keyword)) scheme.sharedKeywords.push(keyword);
    if (choice !== "shared") {
      scheme.sharedKeywords = scheme.sharedKeywords.filter((word) => word !== keyword);
      if (!categories.some((item) => item.id === choice)) throw new Error("Choose a category that owns the shared keyword.");
      for (const item of categories) if (item.id !== choice) {
        item.keywords = item.keywords.filter((word) => word !== keyword);
        const keeper = categories.find((item) => item.id === choice)!.name;
        adjustments.push(copy(`Remove “${keyword}” from ${item.name}; keep it in ${keeper}.`, `从“${item.name}”移除“${keyword}”，仅在“${keeper}”中保留。`, `「${keyword}」を「${item.name}」から削除し、「${keeper}」にのみ残します。`));
      }
    }
  }
  for (let i = 0; i < enabled.length; i++) for (let j = i + 1; j < enabled.length; j++) {
    const a = enabled[i], b = enabled[j];
    if (a.colorId === b.colorId) conflicts.push({ id: "color:" + a.id + ":" + b.id, kind: "color", categoryIds: [a.id, b.id], message: copy(`${a.name} and ${b.name} use the same color; this is allowed.`, `“${a.name}”和“${b.name}”使用相同颜色，可以保留。`, `「${a.name}」と「${b.name}」は同じ色です。このまま使えます。`) });
    const pair = a.keywords.flatMap((x) => b.keywords.filter((y) => x !== y && (calendarKeywordMatches(x, y) || calendarKeywordMatches(y, x))).map((y) => [x, y]))[0];
    if (pair) conflicts.push({ id: "overlap:" + a.id + ":" + b.id, kind: "overlap", categoryIds: [a.id, b.id], message: copy(`“${pair[0]}” (${a.name}) overlaps “${pair[1]}” (${b.name}). Child rules override their parent; otherwise specificity then order wins.`, `“${pair[0]}”（${a.name}）与“${pair[1]}”（${b.name}）重叠。子类别优先，否则按关键词长度和类别顺序判断。`, `「${pair[0]}」（${a.name}）と「${pair[1]}」（${b.name}）が重複します。子カテゴリが優先され、それ以外はキーワードの長さとカテゴリ順で決まります。`) });
  }
  const changes: string[] = [];
  const oldById = new Map(previousScheme.categories.map((item) => [item.id, item]));
  for (const item of scheme.categories) {
    const old = oldById.get(item.id);
    if (!old) changes.push(copy("Add category: ", "添加类别：", "カテゴリを追加：") + item.name + ".");
    else {
      const colorName = (id: string) => palette.find((color) => color.id === id)?.name ?? DEFAULT_GOOGLE_EVENT_COLORS.find((color) => color.id === id)?.name ?? id;
      const groupName = (id: string | null, categories: CalendarCategory[]) => categories.find((category) => category.id === id)?.name ?? copy("No group", "不分组", "グループなし");
      const differences = [
        [copy("Category name", "类别名称", "カテゴリ名"), old.name, item.name],
        [copy("Color", "颜色", "色"), colorName(old.colorId), colorName(item.colorId)],
        [copy("Keywords", "关键词", "キーワード"), old.keywords.join(", ") || copy("None", "无", "なし"), item.keywords.join(", ") || copy("None", "无", "なし")],
        [copy("Matching", "匹配", "自動判定"), old.enabled ? copy("Enabled", "已启用", "有効") : copy("Disabled", "已停用", "無効"), item.enabled ? copy("Enabled", "已启用", "有効") : copy("Disabled", "已停用", "無効")],
        [copy("Group", "分组", "グループ"), groupName(old.parentId, previousScheme.categories), groupName(item.parentId, scheme.categories)]
      ];
      for (const [label, before, after] of differences) if (before !== after) changes.push(item.name + " · " + label + ": " + before + " → " + after);
    }
  }
  for (const item of previousScheme.categories) if (!scheme.categories.some((next) => next.id === item.id)) changes.push(copy("Remove category: ", "删除类别：", "カテゴリを削除：") + item.name + copy(" (events are retained).", "（日程将保留）。", "（予定は残ります）。"));
  if (previousScheme.categories.map((item) => item.id).join() !== scheme.categories.map((item) => item.id).join()) changes.push(copy("Category order: ", "类别顺序：", "カテゴリの順番：") + scheme.categories.map((item) => item.name).join(" → "));
  if (JSON.stringify(previousScheme.sharedKeywords) !== JSON.stringify(scheme.sharedKeywords)) changes.push("Intentional shared keywords: " + JSON.stringify(previousScheme.sharedKeywords) + " → " + JSON.stringify(scheme.sharedKeywords));
  if (previousScheme.mode !== scheme.mode) changes.push(copy("Event colors: ", "日程颜色：", "予定の色：") + (previousScheme.mode === "keywords" ? copy("Keyword scheme", "关键词配色", "キーワードで色分け") : copy("Existing colors", "现有颜色", "既存の色")) + " → " + (scheme.mode === "keywords" ? copy("Keyword scheme", "关键词配色", "キーワードで色分け") : copy("Existing colors", "现有颜色", "既存の色")));
  if (previousScheme.preset !== scheme.preset) changes.push("Preset: " + previousScheme.preset + " → " + scheme.preset);
  const preview = events.slice(0, 200).map((event) => {
    const before = resolveCalendarSchemeEvent(event, previousScheme, palette, locale), after = resolveCalendarSchemeEvent(event, scheme, palette, locale);
    return { id: event.id, title: event.title, before: before.explanation, after: after.explanation, oldColor: before.displayColor, newColor: after.displayColor, matches: after.matches, changed: before.displayColor !== after.displayColor || before.category?.id !== after.category?.id || before.explanation !== after.explanation };
  });
  return { scheme, conflicts, adjustments, changes, events: preview, totalEvents: events.length, truncated: events.length > 200 };
}

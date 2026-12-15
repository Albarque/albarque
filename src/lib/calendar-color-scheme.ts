import { DEFAULT_GOOGLE_EVENT_COLORS } from "./google-calendar-colors";
export type CalendarColorRule = { id: string; name: string; colorId: string; keywords: string[] };
export type CalendarSchemeReview = { rules: CalendarColorRule[]; conflicts: string[]; changes: string[]; ambiguous: Array<{ title: string; categories: string[]; winner: string }> };
export const DEFAULT_CALENDAR_COLOR_RULES: CalendarColorRule[] = [
  { id: "work", name: "Work / meetings / obligations", colorId: "9", keywords: ["work", "meeting", "standup", "review", "presentation", "project", "deadline", "office"] },
  { id: "social", name: "Social / friends / meals / dates", colorId: "10", keywords: ["lunch", "dinner", "coffee", "drinks", "beer", "party", "friends", "hangout", "date"] },
  { id: "family", name: "Family", colorId: "5", keywords: ["family"] },
  { id: "health", name: "Health / appointments / medical", colorId: "11", keywords: ["doctor", "medical", "hospital", "clinic", "dentist", "pharmacy", "health", "appointment"] },
  { id: "study", name: "Study / deep work / personal projects", colorId: "3", keywords: ["study", "learn", "course", "class", "book", "research"] },
  { id: "travel", name: "Travel / transit", colorId: "6", keywords: ["flight", "train", "trip", "travel", "airport", "hotel"] },
  { id: "admin", name: "Admin / deadlines / paperwork / chores", colorId: "8", keywords: ["admin", "paperwork", "visa", "passport", "renewal"] },
  { id: "urgent", name: "Important / urgent", colorId: "4", keywords: ["urgent", "important", "as soon as possible"] }
];
const normalize = (value: string) => value.normalize("NFKC").toLocaleLowerCase("en").trim().replace(/\s+/g, " ");
const escapeRegex = (value: string) => value.replace(/[.*+?^{}$()|[\]\\]/g, "\\$&");
export function calendarKeywordMatches(title: string, keyword: string) {
  const text = normalize(title), term = normalize(keyword);
  if (!term) return false;
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(term)) return text.includes(term);
  return new RegExp("(?:^|[^\\p{L}\\p{N}])" + escapeRegex(term) + "(?:s|es)?(?=$|[^\\p{L}\\p{N}])", "u").test(text);
}
function matchingRules(title: string, rules: CalendarColorRule[]) {
  return rules.map((rule, index) => ({ rule, index, length: Math.max(0, ...rule.keywords.filter((keyword) => calendarKeywordMatches(title, keyword)).map((keyword) => keyword.length)) }))
    .filter((match) => match.length > 0)
    .sort((a, b) => Number(b.rule.id === "urgent") - Number(a.rule.id === "urgent") || b.length - a.length || a.index - b.index);
}
export function reviewCalendarColorScheme(input: unknown, titles: string[] = []): CalendarSchemeReview {
  if (!Array.isArray(input) || input.length !== 8) throw new Error("Keep all eight calendar categories.");
  const ids = new Set<string>(), names = new Set<string>();
  const rules = input.map((value): CalendarColorRule => {
    if (!value || typeof value !== "object") throw new Error("Invalid calendar category.");
    const { id, name, colorId, keywords } = value;
    if (typeof id !== "string" || !DEFAULT_CALENDAR_COLOR_RULES.some((rule) => rule.id === id) || ids.has(id)) throw new Error("Invalid or duplicate category ID.");
    ids.add(id);
    if (typeof name !== "string" || !name.trim() || name.length > 120) throw new Error("Category names must contain 1–120 characters.");
    if (names.has(normalize(name))) throw new Error("Category names must be different. Rename the duplicate category.");
    names.add(normalize(name));
    if (typeof colorId !== "string" || !DEFAULT_GOOGLE_EVENT_COLORS.some((color) => color.id === colorId)) throw new Error("Choose a supported calendar color.");
    if (!Array.isArray(keywords) || keywords.length > 50 || keywords.some((word) => typeof word !== "string" || word.length > 80)) throw new Error("Use at most 50 keywords per category, each up to 80 characters.");
    return { id, name: name.trim(), colorId, keywords: [...new Set(keywords.map(normalize).filter(Boolean))] };
  });
  const conflicts: string[] = [], changes: string[] = [];
  const owners = new Map<string, CalendarColorRule>();
  for (const rule of [...rules].sort((a, b) => Number(b.id === "urgent") - Number(a.id === "urgent"))) {
    rule.keywords = rule.keywords.filter((keyword) => {
      const owner = owners.get(keyword);
      if (!owner) { owners.set(keyword, rule); return true; }
      conflicts.push("“" + keyword + "” belongs to both " + owner.name + " and " + rule.name + ".");
      changes.push("Keep “" + keyword + "” in " + owner.name + "; remove it from " + rule.name + ".");
      return false;
    });
  }
  for (let i = 0; i < rules.length; i++) for (let j = i + 1; j < rules.length; j++) {
    const a = rules[i], b = rules[j];
    if (a.colorId === b.colorId) conflicts.push(a.name + " and " + b.name + " use the same color. This is allowed, but their colors will not distinguish them.");
    // One example per category pair bounds the warning output.
    for (const x of a.keywords) {
      const y = b.keywords.find((keyword) => calendarKeywordMatches(x, keyword) || calendarKeywordMatches(keyword, x));
      if (y === undefined) continue;
      conflicts.push("“" + x + "” (" + a.name + ") overlaps “" + y + "” (" + b.name + "). Urgent wins first; otherwise the longer keyword wins.");
      break;
    }
  }
  const ambiguous = [...new Set(titles)].slice(0, 200).flatMap((title) => {
    const matches = matchingRules(title, rules);
    return matches.length > 1 ? [{ title, categories: matches.map(({ rule }) => rule.name), winner: matches[0].rule.name }] : [];
  });
  return { rules, conflicts: [...new Set(conflicts)], changes, ambiguous };
}

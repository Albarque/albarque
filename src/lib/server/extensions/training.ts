import { createHash } from "node:crypto";
import { accessKey, canAsk, linked, NUTRITION, partnerId, WORKOUT } from "@/lib/extensions/access";
import { addDays, cleanTimeZone } from "@/lib/extensions/records";
import { catalogExtension } from "./catalog";
import { compute, extensionState, openExtension, type ExtensionContext } from "./runtime";
import { ExtensionError, getInstall, type StoredRecord } from "./store";
import { hasAssistant } from "@/lib/extensions/edition";
const LIMIT = 500;
// The same ride may already exist in Nutrition. Match one for one across logs only.
// Keep two separate runs of the same duration in a single log.
export function completedSessions(workouts: StoredRecord[], legacy: StoredRecord[]) {
  const key = ({ data }: StoredRecord) =>
    JSON.stringify([data.date, String(data.activity).normalize("NFKC").toLowerCase().trim(), data.minutes]);
  const counts = new Map<string, number>();
  const sessions = workouts.filter(r => r.data.status === "completed");
  for (const r of sessions) counts.set(key(r), (counts.get(key(r)) ?? 0) + 1);
  for (const row of legacy) {
    const same = counts.get(key(row)) ?? 0;
    if (same) counts.set(key(row), same - 1);
    else sessions.push(row);
  }
  return sessions;
}
export function trainingPattern(sessions: StoredRecord[], today: string) {
  const weeks = Array.from({ length: 4 }, (_, i) => {
    const from = addDays(today, -7 * (4 - i)), to = addDays(from, 6);
    const rows = sessions.filter(r => String(r.data.date) >= from && String(r.data.date) <= to);
    const active = rows.filter(r => r.data.intensity === "moderate" || r.data.intensity === "vigorous");
    const minutesAt = (level: string) => rows.filter(r => r.data.intensity === level).reduce((sum, r) => sum + Number(r.data.minutes), 0);
    return { from, to, moderateMinutes: minutesAt("moderate"), vigorousMinutes: minutesAt("vigorous"), days: new Set(rows.map(r => r.data.date)).size,
      activeDays: new Set(active.map(r => r.data.date)).size,
      minutes: rows.reduce((n, r) => n + Number(r.data.minutes), 0) };
  });
  return weeks;
}
async function livePair(source: ExtensionContext) {
  const id = source.manifest.id, other = partnerId(id);
  const assistant = hasAssistant(source.manifest);
  if (!other || (assistant && !canAsk(source.install))) return;
  const a = catalogExtension(id), b = catalogExtension(other);
  if (!a || !b) return;
  const { userId, db } = source.records;
  const [one, two] = await Promise.all([getInstall(userId, id, db), getInstall(userId, other, db)]);
  if (!one || !two || accessKey(one) !== accessKey(source.install) || !linked(one, two, assistant) ||
      a.version !== one.version || b.version !== two.version || a.schemaVersion !== one.schemaVersion ||
      b.schemaVersion !== two.schemaVersion || extensionState(a, one) !== "ready" || extensionState(b, two) !== "ready") return;
  return [accessKey(one), accessKey(two)].sort().join("|");
}
async function targets(context: ExtensionContext, activity?: string) {
  const tool = context.manifest.tools.find(t => t.name === "targets");
  if (tool?.kind !== "compute") return;
  const result = await compute(context, tool, undefined, activity);
  if (result.ok) return result.outputs;
}
// Only the host joins this fixed pair. No notes, food names, photos or profile fields
// other than activity and calculated targets cross the two views.
export async function trainingOverview(source: ExtensionContext) {
  const grant = await livePair(source);
  if (!grant) return;
  const other = await openExtension(source.records.userId, partnerId(source.manifest.id)!,
    { rejectLocked: true, skipDynamicOptions: true, timeZone: source.timeZone }, source.records.db);
  const nutrition = source.manifest.id === NUTRITION ? source : { ...other, today: source.today };
  const workout = source.manifest.id === WORKOUT ? source : other;
  const today = source.today;
  const range = { from: addDays(today, -28), to: today, limit: LIMIT + 1 };
  const [sessions, previous, meals, profile] = await Promise.all([
    workout.records.list("sessions", range), nutrition.records.list("exercise", range),
    nutrition.records.list("food_entries", { ...range, from: addDays(today, -6) }), nutrition.records.single("profile"),
  ]);
  const partial = [sessions, previous, meals].some(rows => rows.length > LIMIT);
  const completed = completedSessions(sessions, previous);
  const weeks = trainingPattern(completed, today);
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(today, i - 6);
    const food = meals.filter(r => r.data.date === date);
    const activity = completed.filter(r => r.data.date === date);
    return { date, minutes: activity.length ? activity.reduce((sum, r) => sum + Number(r.data.minutes), 0) : null,
      intensity: [...new Set(activity.map(r => r.data.intensity).filter(Boolean))],
      kcal: food.length ? Math.round(food.reduce((sum, r) => sum + Number(r.data.kcal), 0)) : null,
      protein: food.some(r => r.data.protein_g != null) ? Math.round(food.reduce((sum, r) => sum + Number(r.data.protein_g ?? 0), 0)) : null,
      mealTimes: [...new Set(food.flatMap(({ data }) => {
        if (typeof data.meal_time !== "string") return [];
        const zone = cleanTimeZone(data.meal_zone);
        return [zone ? data.meal_time + " " + zone : data.meal_time];
      }))].sort().slice(0, 12) };
  });
  const current = profile && await targets(nutrition);
  const level = profile?.data.activity;
  const review = !partial && current && profile && typeof level === "string" && weeks.every(w => w.days > 0)
    ? { activity: level, revision: digest([source.records.userId, grant, profile.id, profile.updatedAt,
        today, weeks, current.kcal, [...sessions, ...previous].map(r => [r.id, r.updatedAt])]) }
    : undefined;
  if (grant !== await livePair(source)) return;
  return { weeks, days, partial, review, target: current?.kcal };
}
export type TrainingOverview = NonNullable<Awaited<ReturnType<typeof trainingOverview>>>;
function digest(values: unknown[]) {
  return createHash("sha256").update(JSON.stringify(values)).digest("hex");
}
function activityLevels(context: ExtensionContext) {
  const field = context.records.collection("profile").fields.find(f => f.name === "activity");
  return field?.options ?? [];
}
async function requireReview(context: ExtensionContext, revision: string) {
  if (context.manifest.id !== NUTRITION || !revision) throw new ExtensionError("invalid");
  const evidence = await trainingOverview(context);
  if (!evidence?.review || evidence.review.revision !== revision) throw new ExtensionError("needs_consent");
  return { weeks: evidence.weeks, activity: evidence.review.activity, before: evidence.target! };
}
type ReviewRequest = { prompt: string; levels: string[]; beforeInference: () => Promise<void>; key: string };
type ReviewModel = (userId: string, request: ReviewRequest) => Promise<string>;
async function preview(context: ExtensionContext, revision: string, activity: string) {
  if (context.manifest.id !== NUTRITION || !activityLevels(context).includes(activity)) throw new ExtensionError("invalid");
  const current = await requireReview(context, revision);
  const target = await targets(context, activity);
  if (!target || current.activity === activity) throw new ExtensionError("needs_consent");
  return { previous: current.activity, activity, before: current.before, after: target.kcal,
    revision: digest([revision, activity, target.kcal]) };
}
export async function reviewActivity(context: ExtensionContext, revision: string, language: string, model?: ReviewModel) { throw new Error("ASSISTANT_UNAVAILABLE"); }
export type ActivityReview = {reason: string; proposal?: Awaited<ReturnType<typeof preview>>};
export async function applyActivityReview(context: ExtensionContext, evidence: string, activity: string, revision: string) {
  if (!revision) throw new ExtensionError("invalid");
  const check = async () => {
    if ((await preview(context, evidence, activity)).revision !== revision) throw new ExtensionError("needs_consent");
  };
  await check();
  // Recheck under the existing profile writer. The client cannot set calories or change the owner's goal.
  await context.records.insert("profile", { activity }, { source: { kind: "activity_review" }, beforeWrite: check });
}

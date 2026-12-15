import type { CanonicalMemoryEntry } from "./types";
export const memoryKinds = ["preference", "profile", "decision", "instruction", "temporary", "experience", "context"] as const;
export type MemoryKind = (typeof memoryKinds)[number];
export type MemoryRetention = { occurrenceId?: string; kind: MemoryKind; expiresOn?: string; confirmedOn?: string; reviewTiming?: boolean; observedOn?: string };
export function isMemoryKind(value: unknown): value is MemoryKind {
  return memoryKinds.some(kind => kind === value);
}
export function validMemoryDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}
// An observation date or a reservation date by itself is never an end date.
export function statedEndDate(text: string) {
  const match = text.match(/(?:\b(?:until|through|expires(?: on)?|valid to|ends on)\s+|(?:截至|有效期至|截止到|直到)\s*)(\d{4}-\d{2}-\d{2})(?![\dT])|(\d{4}-\d{2}-\d{2})\s*まで/iu);
  const day = match?.[1] ?? match?.[2];
  return validMemoryDate(day) ? day : undefined;
}
type Fact = Pick<CanonicalMemoryEntry, "section" | "bodyMd" | "createdBy" | "firstObservedAt" | "reconciliation">;
export function memoryTimingFor(entry: Fact) {
  const saved = entry.reconciliation?.retention;
  const text = entry.bodyMd ?? "";
  const learnedEnd = entry.reconciliation?.noteLearning?.expiresOn;
  const expiresOn = saved?.reviewTiming ? undefined : saved?.confirmedOn ? saved.expiresOn :
    (validMemoryDate(learnedEnd) ? learnedEnd : saved?.expiresOn ?? statedEndDate(text));
  const temporary = /\b(?:temporarily|for now|this (?:week|month|semester|term))\b|暂时|本学期|今学期|当面|一時的/iu.test(text);
  const kind: MemoryKind = expiresOn ? "temporary" : saved?.kind ??
    (temporary ? "temporary" : entry.section === "preferences" ? "preference" :
      entry.section === "user_profile" ? "profile" : "context");
  const inferredPreference = kind === "preference" && entry.createdBy === "agent" && !saved?.confirmedOn;
  const interval = kind === "temporary" && !expiresOn ? 30 : inferredPreference ? 180 : 0;
  const start = saved?.confirmedOn ?? saved?.observedOn ?? entry.firstObservedAt?.slice(0, 10);
  const reviewOn = saved?.reviewTiming && validMemoryDate(start) ? start : interval && validMemoryDate(start)
    ? new Date(Date.parse(start) + interval * 86400000).toISOString().slice(0, 10) : undefined;
  return { kind, expiresOn, reviewOn, stable: ["profile", "decision", "instruction", "preference"].includes(kind) };
}
export function isHistorical(timing: ReturnType<typeof memoryTimingFor>, today: string) {
  return !!(timing.expiresOn && timing.expiresOn < today) ||
    (timing.kind === "temporary" && !!timing.reviewOn && timing.reviewOn <= today);
}

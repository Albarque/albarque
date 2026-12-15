export type EmailFollowUpAction = "schedule" | "record" | "complete" | "cancel" | "check";
export const isEmailUuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
export function validateEmailFollowUpCommand(value: unknown, now = Date.now()) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (!isEmailUuid(v.messageId) || !["schedule", "record", "complete", "cancel", "check"].includes(String(v.action))) return null;
  if (!Number.isSafeInteger(v.expectedRevision) || Number(v.expectedRevision) < 0 || Number(v.expectedRevision) > 2147483646) return null;
  if (v.note !== undefined && (typeof v.note !== "string" || v.note.length > 1000)) return null;
  const note = typeof v.note === "string" ? v.note.trim() : "";
  if (v.action === "record" && !note) return null;
  let dueAt: string | undefined;
  if (v.action === "schedule" || v.action === "record") {
    if (typeof v.dueAt !== "string" || !/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(v.dueAt)) return null;
    const time = Date.parse(v.dueAt);
    if (!Number.isFinite(time) || time <= now || time > now + 730 * 86400000) return null;
    const day = v.dueAt.slice(0, 10);
    if (new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day) return null;
    dueAt = new Date(time).toISOString();
  }
  return { messageId: v.messageId, action: v.action as EmailFollowUpAction, expectedRevision: Number(v.expectedRevision), note, dueAt };
}

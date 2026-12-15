const FOLLOW_UP_DATE = /^(\d{4})-(\d{2})-(\d{2})/;
/** Follow-ups are date-only user intent stored in the existing timestamp field. */
export function relationshipFollowUpDate(value?: string | null): string | null {
  if (!value) return null;
  const match = FOLLOW_UP_DATE.exec(value);
  if (!match) return null;
  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${yearText}-${monthText}-${dayText}`;
}
export function relationshipFollowUpStorageValue(value: string): string {
  const date = relationshipFollowUpDate(value);
  if (date !== value) throw new Error("Invalid follow-up date.");
  // UTC noon keeps the saved calendar date stable across user timezones.
  return `${date}T12:00:00.000Z`;
}
export function isRelationshipFollowUpDue(value: string | null | undefined, now = new Date()): boolean {
  const date = relationshipFollowUpDate(value);
  if (!date) return false;
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return date <= today;
}

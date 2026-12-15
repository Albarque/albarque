/**
 * A pending suggestion lapses when everything it proposes is tied to a date that
 * passed more than a day ago: a task deadline, a calendar occurrence, or the
 * deadline its assessment found. Undated suggestions never lapse here, and
 * anything the user edited or created from chat stays.
 */
type Dated = { [key: string]: unknown } | null | undefined;
export type LapseCandidate = {
  status: string;
  source?: { type?: string } | null;
  userEditedFields?: readonly string[] | null;
  mutations: ReadonlyArray<object>;
};
const DAY = 86_400_000;
function endOf(value: unknown) {
  if (typeof value !== "string" || !value) return NaN;
  // A bare date lasts until the end of that day; the day of grace covers time zones.
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(value + "T00:00:00Z") + DAY : Date.parse(value);
}
function mutationEnds(mutation: object): number | undefined {
  const { calendarItem, task, suggestionAssessment, selected } = mutation as {
    calendarItem?: Dated; task?: Dated; suggestionAssessment?: Dated; selected?: boolean;
  };
  void selected;
  const dates = calendarItem
    ? [calendarItem.endsAt ?? calendarItem.startsAt]
    : [task?.deadlineAt, task?.dueAt, task?.deadlineDate, suggestionAssessment?.deadlineAt, suggestionAssessment?.deadlineDate];
  const ends = dates.map(endOf).filter(Number.isFinite);
  return ends.length ? Math.max(...ends) : undefined;
}
export function reviewPacketLapsed(packet: LapseCandidate, now: Date) {
  if (!["pending", "partially_approved"].includes(packet.status)) return false;
  if (packet.userEditedFields?.length || ["manual", "chat"].includes(packet.source?.type ?? "")) return false;
  const live = packet.mutations.filter(mutation => (mutation as { selected?: boolean }).selected !== false);
  if (!live.length) return false;
  return live.every(mutation => {
    const end = mutationEnds(mutation);
    return end !== undefined && end + DAY < now.getTime();
  });
}

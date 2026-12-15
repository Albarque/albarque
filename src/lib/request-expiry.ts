/**
 * When an email request can no longer be acted on, or is too old to still be
 * waiting for the User. Pure and shared by Today (which hides such a row) and
 * the server sweep (which closes the mail, see email-stale-requests.ts).
 */

const DAY = 86_400_000;
export type RequestExpiryInput = {
  subject: string;
  /** When the conversation last moved: the latest activity, else the receive time. */
  activityAt: string;
  dueAt?: string | null;
  suggestedAction?: string | null;
  priority?: string | null;
  flags?: readonly string[] | null;
  pinned?: boolean;
  timeZone?: string;
};
// A link or code that has expired can no longer be used, so it is not overdue work.
// Other overdue requests, such as a late submission, stay visible a while longer.
const oneTimeWindow = /\b(?:(?:confirmation|verification|activation|sign[- ]?in|login|magic) (?:link|code|url)|(?:verification|confirmation|security|one[- ]time) code|before (?:it|the link|the code) expires)\b|認証(?:コード|リンク)|確認(?:用)?URL|验证码|验证链接/i;
// Preparing for or attending an event is moot once the event's date has passed.
// Only used when triage extracted no deadline; the date comes from the subject.
const eventPreparation = /\b(?:prepare|attend|bring|feedback (?:for|on|at)|(?:review|read)\b.{0,60}\b(?:before|for|at) (?:the |this |today'?s )?(?:seminar|meeting|class|lecture|session|workshop|talk|presentation))\b|準備|出席|参加/i;
const datedEventSubject = /\b(?:seminar|meeting|class|lecture|session|workshop|talk|presentation|colloquium|symposium)\b|ゼミ|講義|会議|発表|セミナー|ワークショップ/i;
const eventMaterialReview = /\b(?:(?:review|read|check|look over)\b.{0,45}\b(?:slides?|deck|handouts?|paper|draft|chapter|materials?|readings?)|(?:share|give|provide|send)\b.{0,30}\b(?:comments?|suggestions?|feedback))\b|(?:スライド|資料|レジュメ|論文|原稿)(?:を|の)?(?:ご確認|確認|閲覧|参照|一読|読|レビュー)|(?:コメント|ご意見|フィードバック)(?:を)?(?:共有|お寄せ|お願い|いただけ)/i;
const monthNames = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
function calendarDayNumber(timestampMs: number, timeZone?: string): number | undefined {
  if (!Number.isFinite(timestampMs)) return undefined;
  if (timeZone) {
    try {
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).formatToParts(new Date(timestampMs));
      const year = Number(parts.find(p => p.type === "year")?.value);
      const month = Number(parts.find(p => p.type === "month")?.value);
      const day = Number(parts.find(p => p.type === "day")?.value);
      if (Number.isFinite(year) && Number.isFinite(month) && Number.isFinite(day)) {
        return Math.floor(Date.UTC(year, month - 1, day) / DAY);
      }
    } catch {
      // Invalid timezone falls back to runtime local calendar date.
    }
  }
  const date = new Date(timestampMs);
  return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY);
}
function validUtcDay(year: number, monthIndex: number, day: number): number | undefined {
  if (monthIndex < 0 || monthIndex > 11 || day < 1 || day > 31) return undefined;
  const check = new Date(Date.UTC(year, monthIndex, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== monthIndex || check.getUTCDate() !== day) return undefined;
  return Math.floor(check.getTime() / DAY);
}
function subjectEventDay(input: RequestExpiryInput): number | undefined {
  const subject = input.subject.normalize("NFKC").toLowerCase();
  const fullNumeric = subject.match(/(?:^|[^\d])(20\d{2})[-/](\d{1,2})[-/](\d{1,2})(?!\d)/) ??
    subject.match(/(20\d{2})年(\d{1,2})月(\d{1,2})日/);
  if (fullNumeric) {
    return validUtcDay(Number(fullNumeric[1]), Number(fullNumeric[2]) - 1, Number(fullNumeric[3]));
  }
  const named = subject.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})\b/) ??
    subject.match(/\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/);
  const numeric = subject.match(/(?:^|[^\d/])(\d{1,2})\/(\d{1,2})(?![\d/])/) ?? subject.match(/(\d{1,2})月(\d{1,2})日/);
  const [month, day] = named
    ? (/^\d/.test(named[1]) ? [monthNames.indexOf(named[2]), Number(named[1])] : [monthNames.indexOf(named[1]), Number(named[2])])
    : numeric ? [Number(numeric[1]) - 1, Number(numeric[2])] : [-1, 0];
  if (month < 0 || month > 11 || day < 1 || day > 31) return undefined;
  const activityDay = calendarDayNumber(Date.parse(input.activityAt), input.timeZone);
  if (activityDay === undefined) return undefined;
  const activityYear = new Date(activityDay * DAY).getUTCFullYear();
  const sameYearDay = validUtcDay(activityYear, month, day);
  if (sameYearDay === undefined) return undefined;
  // A December email about "Jan 5" means next January.
  return sameYearDay < activityDay - 180 ? validUtcDay(activityYear + 1, month, day) : sameYearDay;
}
/** The deadline as an instant; a date-only deadline runs to the end of that day. */
function deadlineTime(value?: string | null) {
  if (!value) return NaN;
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(value + "T23:59:59") : Date.parse(value);
}
export function expiredOneTimeWindow(input: RequestExpiryInput, now: Date, graceDays = 0) {
  const deadline = deadlineTime(input.dueAt);
  return deadline < now.getTime() - graceDays * DAY && oneTimeWindow.test(input.suggestedAction ?? "");
}
export function eventAlreadyPassed(input: RequestExpiryInput, now: Date, graceDays = 0) {
  if (input.dueAt) return false;
  const eventDay = subjectEventDay(input);
  if (eventDay === undefined) return false;
  const action = input.suggestedAction ?? "";
  const activityDay = calendarDayNumber(Date.parse(input.activityAt), input.timeZone);
  const preEventMaterialReview = datedEventSubject.test(input.subject) &&
    eventMaterialReview.test(action) &&
    activityDay !== undefined &&
    activityDay <= eventDay;
  if (!eventPreparation.test(action) && !preEventMaterialReview) return false;
  const nowDay = calendarDayNumber(now.getTime(), input.timeZone);
  return nowDay !== undefined && eventDay < nowDay - graceDays;
}

/**
 * Relationship context describes who a person is to the owner: lasting background,
 * recurring roles and communication preferences. Dated events, replies, agreements
 * and other one-off developments belong in source history, never in this field.
 *
 * The checks are deliberately conservative in one direction: a rejected value leaves
 * the field empty for the owner to fill, which is safer than presenting an event as
 * a standing description of the relationship.
 */

const DAY_DATE = [
  /\b\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\b/u,
  /\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/u,
  /\d{1,2}\s*月\s*\d{1,2}\s*[日号]/u,
  /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?\b/iu,
  /\b\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b/iu
];
const RELATIVE_TIME = /\b(?:today|tonight|yesterday|tomorrow|this (?:morning|afternoon|evening|week)|next (?:week|month|monday|tuesday|wednesday|thursday|friday)|last (?:week|month))\b|今日|本日|昨日|明日|今週|来週|先週|今天|昨天|明天|本周|下周|上周/iu;
const ONE_OFF_EVENT = /\b(?:agreed|replied|responded|accepted|declined|attended|rescheduled|cancell?ed|postponed|will (?:start|begin|meet|send|reply|attend|join))\b|同意|返信|承諾|了承|出席|欠席|招待|日程|予定|延期|しました|回复|答应|邀请|安排在|将于|改期|取消了/iu;
function comparable(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim().replace(/[.!?。！？]+$/u, "");
}
/** Why a value is not lasting relationship context, or undefined when it is acceptable. */
export function relationshipContextProblem(value: string, avoid: Array<string | null | undefined> = []): string | undefined {
  const text = value.trim();
  if (!text) return "empty";
  if (avoid.some(other => other?.trim() && comparable(other) === comparable(text))) return "email_summary";
  if (DAY_DATE.some(pattern => pattern.test(text)) || RELATIVE_TIME.test(text)) return "dated_event";
  if (ONE_OFF_EVENT.test(text)) return "one_off_event";
  return undefined;
}
/**
 * Returns the trimmed value when it is lasting relationship context. `avoid` lists
 * texts that must not be reused as context, such as the email's own summary.
 */
export function lastingRelationshipContext(value: unknown, avoid: Array<string | null | undefined> = []): string | undefined {
  if (typeof value !== "string") return undefined;
  return relationshipContextProblem(value, avoid) ? undefined : value.trim();
}

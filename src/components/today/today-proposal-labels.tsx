import { Building2, CalendarDays, FileText, FolderKanban, Lightbulb, SquareCheck, Target, UserRound } from "lucide-react";
import { localizedCopy } from "@/lib/preferences";
import type { TodayProposalState } from "@/lib/today-thread";
/** One name, icon and status wording for each kind of Proposal, shared by the row, the list and the card. */

const kinds = [
  [/calendar/, CalendarDays, "Calendar event", "日历活动", "カレンダーの予定"],
  [/affiliation/, Building2, "Affiliation", "所属关系", "所属"],
  [/contact|relationship/, UserRound, "Relationship", "关系", "連絡先"],
  [/task/, SquareCheck, "To-do", "待办事项", "ToDo"],
  [/plan|project|folder/, FolderKanban, "Project", "项目", "プロジェクト"],
  [/opportunity/, Target, "Opportunity", "机会", "機会"],
  [/note/, FileText, "Note", "笔记", "ノート"],
] as const;
const find = (kind: string) => kinds.find(([pattern]) => pattern.test(kind));
export function proposalKindLabel(kind: string, locale: string) {
  const found = find(kind);
  if (!found) return localizedCopy(locale, "Proposal", "建议", "提案");
  return localizedCopy(locale, found[2], found[3], found[4]);
}
export function ProposalKindIcon({ kind, size = 16 }: { kind: string; size?: number }) {
  const Icon = find(kind)?.[1] ?? Lightbulb;
  return <Icon size={size} aria-hidden="true" />;
}
export function proposalStateLabel(state: TodayProposalState, locale: string) {
  return {
    open: localizedCopy(locale, "Open", "待处理", "未対応"),
    applied: localizedCopy(locale, "Applied", "已应用", "適用済み"),
    rejected: localizedCopy(locale, "Rejected", "已拒绝", "却下済み"),
    closed: localizedCopy(locale, "No longer current", "已失效", "無効"),
  }[state];
}

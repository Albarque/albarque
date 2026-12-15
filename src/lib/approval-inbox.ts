export type ApprovalView = "attention" | "suggestions" | "suggested" | "later" | "history";
export type ApprovalKind = "proposal" | "email_reply";
export type ApprovalItem = {
  duplicate_group?: import("./suggestion-identity").SuggestionDuplicateGroup | null;
  review_payload?: {contactReconciliation?: import("./contact-reconciliation").ContactReconciliation;reconciliationCandidate?:import("./contact-reconciliation").ContactCandidate;kind?:string;contact?:{entityType?:string;label?:string;localizedLabels?:Record<string,string>;email?:string;organization?:string;relationshipSummary?:string}};
  kind: ApprovalKind;
  id: string;
  title: string;
  reason: string;
  status: string;
  created_at: string;
  updated_at: string;
  queue_updated_at: string | null;
  item_type: string;
  source_label: string;
  group_key: string;
  due_at: string | null;
  priority: string;
  view: ApprovalView;
  snoozed_until: string | null;
  dismissal_reason: string | null;
};
export type ApprovalList = {
  items: ApprovalItem[];
  total: number;
  counts: Record<ApprovalView, number>;
  nextCursor: string | null;
};
export const approvalItemKey = (item: Pick<ApprovalItem, "kind" | "id">) =>
  `${item.kind}:${item.id}`;
export function approvalUrgency(item: ApprovalItem, now = Date.now()) {
  const due = item.due_at ? Date.parse(item.due_at) : NaN;
  if (due < now) return "Overdue";
  if (due < now + 48 * 60 * 60 * 1000) return "Due soon";
  if (item.priority === "high") return "High priority";
  return "";
}

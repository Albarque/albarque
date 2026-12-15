import type { ApprovalItem, ApprovalList, ApprovalView } from "@/lib/approval-inbox";
import type { ReviewPacketSummary } from "@/lib/types";
import { invalidateMailboxCaches } from "../mailbox-cache";
import { apiGet, apiSend } from "./client";
export const APPROVALS_REQUEST_FAILED = "Could not update approvals. Please retry.";
export type ApprovalDetail = {
  item?: ApprovalItem;
  proposal?: ReviewPacketSummary;
  draft?: {
    id: string;
    message_id: string;
    subject: string;
    suggested_reply: string;
    state: string;
    updated_at: string;
    stale_reason: string | null;
    to_email: string;
    cc_emails: string[];
    bcc_emails: string[];
  };
  meta?: {
    dismissal_reason?: string;
    snapshot?: {
      mutations?: Array<{ id: string; kind: string; payload: unknown }>;
      knowledge?: Array<{ id: string; body_md: string }>;
    };
    updated_at?: string;
  };
};
export async function listApprovals(filters: {
  destination?: string;
  view: ApprovalView;
  search: string;
  type: string;
  cursor: string;
}): Promise<ApprovalList> {
  const params = new URLSearchParams({
    resource: "queue",
    view: filters.view,
    search: filters.search,
    type: filters.type,
    cursor: filters.cursor,
    ...(filters.destination ? { destination: filters.destination } : {}),
  });
  return apiGet<ApprovalList>(`/api/review?${params}`, APPROVALS_REQUEST_FAILED, undefined);
}
export async function getApprovalDetail(
  kind: ApprovalItem["kind"],
  id: string,
): Promise<ApprovalDetail> {
  return apiGet<ApprovalDetail>(
    `/api/approvals/${kind}/${encodeURIComponent(id)}`,
    APPROVALS_REQUEST_FAILED,
    undefined,
  );
}
export type ApprovalBatchItem = Pick<ApprovalItem, "kind" | "id"> & {
  updatedAt?: string;
  queueUpdatedAt?: string | null;
};
export async function runApprovalBatch(input: {
  destination?: string;
  action: "dismiss" | "snooze";
  until?: string | null;
  items: ApprovalBatchItem[];
}): Promise<{ outcomes: Array<{ outcome: string }> }> {
  const result = await apiSend<{ outcomes: Array<{ outcome: string }> }>(
    "/api/approvals/batch",
    "POST",
    {
      action: input.action,
      destination: input.destination,
      until: input.action === "snooze" ? input.until : undefined,
      items: input.items,
    },
    APPROVALS_REQUEST_FAILED,
  );
  if (input.items.some(item => item.kind === "email_reply")) invalidateMailboxCaches();
  return result;
}
export async function actOnProposal(
  id: string,
  body: Record<string, unknown>,
): Promise<{ proposal: ReviewPacketSummary; calendarSync?: Array<{ status: string }> }> {
  return apiSend(`/api/proposals/${id}`, "PATCH", body, APPROVALS_REQUEST_FAILED);
}
/** Agent-backed revise: returns the workspace snapshot payload. */
export async function reviseApproval<TWorkspace = unknown>(body: {
  userMessage: string;
  clientTurnId: string;
  clientTimeZone: string;
  workspaceSnapshot: TWorkspace;
}): Promise<{ workspace?: TWorkspace }> {
  return apiSend("/api/agent", "POST", body, APPROVALS_REQUEST_FAILED);
}

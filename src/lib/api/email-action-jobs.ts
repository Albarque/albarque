import type { EmailActionJob, EmailActionType } from "@/lib/types";
import { apiGetLenient, apiSend } from "./client";
/** List action jobs, optionally scoped to a set of message ids (badge state). */
export async function listEmailActionJobs(messageIds?: string[]): Promise<EmailActionJob[]> {
  const path = messageIds?.length
    ? `/api/email/action-jobs?message_ids=${messageIds.map(encodeURIComponent).join(",")}`
    : "/api/email/action-jobs";
  const payload = await apiGetLenient<{ jobs?: EmailActionJob[] }>(path);
  return payload.jobs ?? [];
}
export async function createEmailActionJobs(input: {
  messageIds: string[];
  actions: EmailActionType[];
  instructions?: string;
}): Promise<{ jobs?: EmailActionJob[] }> {
  return apiSend<{ jobs?: EmailActionJob[] }>(
    "/api/email/action-jobs",
    "POST",
    {
      message_ids: input.messageIds,
      actions: input.actions,
      instructions: input.instructions,
    },
    undefined,
    undefined,
    { lenientSuccess: true },
  );
}

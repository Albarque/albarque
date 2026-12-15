import type { ProductTransport } from "./product-transport/types";
import type { PendingEmailDraft } from "./types";
import type { QueuedDraftSendOptions } from "./email-send-events";
type ReadDraft = (id: string) => Promise<PendingEmailDraft | null>;
export function isConfirmedDraftSend(draft: PendingEmailDraft) {
  return ["sent", "delivered", "bounced", "complained"].includes(draft.state);
}
export function needsDraftSendConfirmation(draft: PendingEmailDraft | null | undefined) {
  return !draft || draft.state === "sending" || draft.state === "delivery_unknown";
}
export async function readDraftSendOutcome(id: string, readDraft: ReadDraft, ownerId: string) {
  const draft = await readDraft(id);
  return draft?.id === id && (!draft.ownerId || draft.ownerId === ownerId) ? draft : null;
}
export async function sendDraftWithOutcome(
  mailDrafts: Pick<ProductTransport["mailDrafts"], "sendEmailDraft">,
  id: string,
  readDraft: ReadDraft,
  ownerId: string,
  fallbackMessage?: string,
  options?: Record<string, unknown>,
  sendOptions?: QueuedDraftSendOptions,
) {
  try {
    const receipt = sendOptions ? await mailDrafts.sendEmailDraft(id, fallbackMessage, options, sendOptions) : await mailDrafts.sendEmailDraft(id, fallbackMessage, options);
    return { kind: "receipt", receipt } as const;
  } catch (error) {
    // The request can fail after provider acceptance. Recovery only reads.
    const draft = await readDraftSendOutcome(id, readDraft, ownerId).catch(() => null);
    if (draft && isConfirmedDraftSend(draft)) return { kind: "confirmed", draft } as const;
    return { kind: "unconfirmed", draft, error } as const;
  }
}

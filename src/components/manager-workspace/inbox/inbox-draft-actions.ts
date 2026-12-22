import type { DraftRecipientUpdate, DraftSendContext } from "@/lib/email-draft-recipients";
import type { PendingEmailDraft } from "@/lib/types";
import { inboxMessageDrafts } from "./inbox-fallback-projection";
import { onceEmailSendSettled } from "@/lib/email-send-events";
type DraftSource = Parameters<typeof inboxMessageDrafts>[0] & { id: string };
export type InboxDraftActionPorts = {
  /** The workspace's own draft operations; each resolves to whether it took effect. */
  updatePendingText(draftId: string, suggestedReply: string): void;
  updatePendingReplyMode(draftId: string, replyMode: NonNullable<PendingEmailDraft["replyMode"]>): void;
  savePending(draftId: string, suggestedReply: string, recipients?: DraftRecipientUpdate): Promise<boolean>;
  rejectPending(draftId: string): Promise<boolean>;
  sendPending(draftId: string, recipients?: DraftRecipientUpdate, context?: DraftSendContext): Promise<boolean>;
  /** Applies a change to a draft wherever the Inbox shows it: loaded pages, the open message and its cache. */
  updateShownDraft(draftId: string, updater: (draft: PendingEmailDraft) => PendingEmailDraft): void;
  /** Takes a draft out of the Inbox; `collapse` also closes the conversation row it sat under. */
  removeShownDraft(draftId: string, options: { collapse: boolean }): void;
  /** Every message the Inbox could be holding a draft on. */
  candidateSources(): Array<DraftSource | null | undefined>;
  mergeSavedDraft(messageId: string, draft: PendingEmailDraft): void;
  closeCompose(): void;
  notifyDraftSaved(): void;
  clearCache(): void;
  reload(): void;
};
/**
 * What happens in the Inbox when a draft is edited, saved, rejected, sent or saved from the compose
 * window. The workspace owns the drafts; this keeps every place the Inbox shows one in line with it
 * and decides what follows each outcome.
 */
export function createInboxDraftActions(ports: InboxDraftActionPorts) {
  function changeText(draftId: string, suggestedReply: string) {
    ports.updatePendingText(draftId, suggestedReply);
    ports.updateShownDraft(draftId, draft => ({ ...draft, suggestedReply }));
  }

  function changeReplyMode(draftId: string, replyMode: NonNullable<PendingEmailDraft["replyMode"]>) {
    ports.updatePendingReplyMode(draftId, replyMode);
    ports.updateShownDraft(draftId, draft => ({ ...draft, replyMode }));
  }

  /** A saved draft leaves the reply box and is offered in Drafts. */
  async function save(draftId: string, suggestedReply: string, recipients?: DraftRecipientUpdate) {
    if (!await ports.savePending(draftId, suggestedReply, recipients)) return false;
    ports.removeShownDraft(draftId, { collapse: true });
    ports.notifyDraftSaved();
    return true;
  }

  async function reject(draftId: string) {
    if (!await ports.rejectPending(draftId)) return false;
    ports.removeShownDraft(draftId, { collapse: false });
    return true;
  }

  /**
   * A sent draft leaves the Inbox, and the list reloads because the conversation changed.
   * With delayed sending the draft is only queued here, so the list reloads again once the
   * send settles: a completed send shows in the conversation, an undone one returns as a draft.
   */
  async function send(draftId: string, recipients?: DraftRecipientUpdate, context?: DraftSendContext) {
    const stop = onceEmailSendSettled(draftId, () => { ports.clearCache(); ports.reload(); });
    if (!await ports.sendPending(draftId, recipients, context)) { stop(); return false; }
    ports.removeShownDraft(draftId, { collapse: false });
    ports.clearCache();
    ports.reload();
    return true;
  }

  /** A draft saved from the compose window: merge it into the message it belongs to, if the Inbox has one, then close. */
  function composeSaved(savedDraft: PendingEmailDraft) {
    const source = ports.candidateSources().find(message => message &&
      inboxMessageDrafts(message).some(draft => draft.id === savedDraft.id));
    if (source) ports.mergeSavedDraft(source.id, savedDraft);
    ports.closeCompose();
    ports.notifyDraftSaved();
  }

  return { changeText, changeReplyMode, save, reject, send, composeSaved };
}

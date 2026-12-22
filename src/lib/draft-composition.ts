import type { ProductTransport } from "./product-transport/types";
import type { PendingEmailDraft } from "./types";
import type { QueuedDraftSendOptions } from "./email-send-events";
import { sendDraftWithOutcome } from "./draft-send-outcome";
import type { DraftSendContext } from "./email-draft-recipients";

/**
 * One outgoing draft (a reply, a forward or a new email) on its way out: its recipients,
 * then save() and send() as one protocol over the drafts transport. A save writes the
 * content, brings the priority in line and uploads the queued files in order; a send
 * hands the saved draft on under an explicit recovery policy. React state lives in
 * `useDraftComposition`; this module holds the rules.
 */

type Recipient = { email: string };
/** What a recipient field holds, its editor's flush (which commits typed but unconfirmed text) and whether it is shown. */
export type RecipientField<R extends Recipient> = { value: R[]; flush?: (() => R[]) | null; visible?: boolean };
export type RecipientEmails = { toEmails: string[]; ccEmails: string[]; bccEmails: string[] };

/**
 * The flush rule: To always commits what is typed in it; Cc and Bcc only while their
 * fields are shown, since a hidden field has nothing typed in it.
 */
export function flushRecipientEmails<R extends Recipient>(fields: { to: RecipientField<R>; cc: RecipientField<R>; bcc: RecipientField<R> }): RecipientEmails {
  const read = ({ value, flush, visible = true }: RecipientField<R>) => (visible ? flush?.() ?? value : value).map(recipient => recipient.email);
  return { toEmails: read({ ...fields.to, visible: true }), ccEmails: read(fields.cc), bccEmails: read(fields.bcc) };
}

/** The editor's queue of files not yet uploaded; a file leaves it once its upload succeeds. */
export type QueuedDraftFiles<E> = { upload(save: (file: File) => Promise<void>, entries?: E[]): Promise<void> };
export type DraftCompositionTransport = Pick<ProductTransport["mailDrafts"], "upsertComposeDraft" | "uploadDraftAttachment">;
export const draftNoLongerOpen = "The draft is no longer open.";

export type SaveCompositionOptions<E> = {
  /** Writes the draft's content. Resolves to the saved draft, to null to stop quietly, or rejects with the message to show. */
  write: () => Promise<PendingEmailDraft | null>;
  /** The priority to keep. Leave it out when `write` already stores it. */
  highPriority?: boolean;
  /** Shown when the server does not confirm the priority write. */
  priorityError?: string;
  files: QueuedDraftFiles<E>;
  /** The queued files to upload; the whole queue when left out. */
  entries?: E[];
  /** The saved draft before any file is uploaded. */
  onSaved?: (draft: PendingEmailDraft) => void;
  /** The draft after each uploaded file. */
  onAttached?: (draft: PendingEmailDraft) => void;
  /** Whether the editor that started the save is still open; checked around each upload. */
  isOpen?: () => boolean;
  /** Takes a failed upload, and the save then resolves to null. Without it the failure rejects the save. */
  onUploadFailure?: (error: unknown) => void;
};

/** Saves a draft: its content, then its priority, then each queued file in order. */
export async function saveComposition<E>(mailDrafts: DraftCompositionTransport, options: SaveCompositionOptions<E>): Promise<PendingEmailDraft | null> {
  let draft = await options.write();
  if (!draft) return null;
  if (options.highPriority !== undefined && (draft.highPriority === true) !== options.highPriority) {
    const updated = await mailDrafts.upsertComposeDraft(draft.id, { highPriority: options.highPriority, expectedUpdatedAt: draft.updatedAt });
    if (!updated.draft) throw new Error(options.priorityError);
    draft = updated.draft;
  }
  options.onSaved?.(draft);
  const id = draft.id;
  let saved = draft;
  try {
    await options.files.upload(async file => {
      if (options.isOpen && !options.isOpen()) throw new Error(draftNoLongerOpen);
      const attachment = await mailDrafts.uploadDraftAttachment(id, file);
      if (options.isOpen && !options.isOpen()) throw new Error(draftNoLongerOpen);
      saved = { ...saved, attachments: [...saved.attachments, attachment] };
      options.onAttached?.(saved);
    }, options.entries);
  } catch (error) {
    if (!options.onUploadFailure) throw error;
    options.onUploadFailure(error);
    return null;
  }
  return saved;
}

/**
 * Who confirms a send. `host`: the caller's own send (the workspace's), which recovers an
 * unconfirmed send itself and resolves to false when it could not confirm one. `outcome`:
 * this module sends, and on a failed request reads the draft back to tell a send that
 * went through from one that did not.
 */
export type HostSendPolicy<B> = { recovery: "host"; send: (draftId: string, body: B, context?: DraftSendContext) => Promise<unknown> | unknown };
export type OutcomeSendPolicy = {
  recovery: "outcome";
  mailDrafts: Pick<ProductTransport["mailDrafts"], "sendEmailDraft">;
  readDraft: (id: string) => Promise<PendingEmailDraft | null>;
  ownerId: string;
  fallbackMessage?: string;
  sendOptions?: QueuedDraftSendOptions;
};
export type HostSendResult = { kind: "host"; confirmed: boolean; result: unknown };
export type OutcomeSendResult = Awaited<ReturnType<typeof sendDraftWithOutcome>>;

/** `context` goes to a host send only: the draft as the caller just saved it, so the host need not save it again. */
export function sendComposition<B>(draftId: string, body: B, policy: HostSendPolicy<B>, context?: DraftSendContext): Promise<HostSendResult>;
export function sendComposition(draftId: string, body: Record<string, unknown>, policy: OutcomeSendPolicy): Promise<OutcomeSendResult>;
export async function sendComposition<B>(draftId: string, body: B, policy: HostSendPolicy<B> | OutcomeSendPolicy, context?: DraftSendContext): Promise<HostSendResult | OutcomeSendResult> {
  if (policy.recovery === "host") {
    const result = context ? await policy.send(draftId, body, context) : await policy.send(draftId, body);
    return { kind: "host", confirmed: result !== false, result };
  }
  return sendDraftWithOutcome(policy.mailDrafts, draftId, policy.readDraft, policy.ownerId, policy.fallbackMessage, body as Record<string, unknown>, policy.sendOptions);
}

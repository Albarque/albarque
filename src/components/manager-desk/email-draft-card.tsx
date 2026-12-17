"use client";
import { emailDraftSignatureText } from "@/lib/email-drafting-preferences";
import { useProductTransport } from "@/lib/product-transport/context";
import { Check, MessageSquareText, RotateCcw, Send, X } from "lucide-react";
import { useLayoutEffect, useEffect, useRef, useState } from "react";
import { useLocale } from "next-intl";
import { DraftRecipientEditor, type DraftRecipientEditorHandle, type ReplyRecipientSource } from "@/components/email/draft-recipient-editor";
import type { DraftRecipientUpdate } from "@/lib/email-draft-recipients";
import { renderReplyPresentation } from "@/lib/email-reply-presentation";
import type { PendingEmailDraft } from "@/lib/types";
import { EmailDeliveryStatus } from "@/components/email/EmailDeliveryStatus";
import { emailDeliveryStatus } from "@/lib/email-delivery-status";
import { DraftAttachments, useDraftFileInput, useQueuedDraftAttachments } from "@/components/email/draft-attachments";
import { EmailFormatEditor } from "@/components/manager-workspace/inbox/email-format-editor";
import { useComposeDraftSafety } from "@/components/email/use-compose-draft-safety";
export function EmailDraftCard({
  draft,
  onChange,
  onReject,
  onSave,
  onSend,
  onRequestChanges,
  replyTools,
  recipientSource,
}: {
  replyTools?: React.ReactNode;
  draft: PendingEmailDraft;
  onChange: (value: string) => void;
  onReject: () => Promise<unknown> | void;
  onSave: (recipients?: DraftRecipientUpdate) => Promise<unknown> | void;
  onSend: (recipients?: DraftRecipientUpdate) => Promise<unknown> | void;
  recipientSource?: ReplyRecipientSource;
  onRequestChanges?: (feedback: string, currentDraft: string, expectedUpdatedAt?: string) => Promise<void> | void;
  onReplyModeChange?: (
    replyMode: NonNullable<PendingEmailDraft["replyMode"]>,
  ) => void;
}) {
  const { desk, mailDrafts } = useProductTransport();
  const interfaceLocale = useLocale(), zh = interfaceLocale.startsWith("zh"), ja = interfaceLocale.startsWith("ja");
  const editable =
    draft.state === "draft" ||
    draft.state === "failed" ||
    draft.state === "bounced" ||
    draft.state === "complained";
  const recipientEditor = useRef<DraftRecipientEditorHandle>(null);
  const [editorBody, setEditorBody] = useState(draft.suggestedReply);
  const editorBodyRef = useRef(editorBody);
  useLayoutEffect(() => { editorBodyRef.current = editorBody; });
  const acknowledgedBody = useRef(draft.suggestedReply);
  const editorId = useRef(draft.id);
  useEffect(() => {
    if (editorId.current !== draft.id || editorBodyRef.current === acknowledgedBody.current) {
      editorId.current = draft.id;
      acknowledgedBody.current = draft.suggestedReply;
      setEditorBody(draft.suggestedReply);
    }
  }, [draft.id, draft.updatedAt, draft.suggestedReply]);
  const reviewedVersion = useRef(draft.updatedAt);
  useEffect(() => { reviewedVersion.current = draft.updatedAt; }, [draft.updatedAt]);
  const [recipientError, setRecipientError] = useState<string | null>(null);
  const isForward = draft.draftKind === "forward";
  const supportsRequestChanges =
    Boolean(onRequestChanges) && !isForward && draft.draftKind !== "new";
  const [requestChangesOpen, setRequestChangesOpen] = useState(false);
  const [revisionFeedback, setRevisionFeedback] = useState("");
  const [revisionBusy, setRevisionBusy] = useState(false);
  const [revisionError, setRevisionError] = useState<string | null>(null);
  const [actionInProgress, setActionInProgress] = useState<
    "save" | "send" | "reject" | null
  >(null);
  const files = useQueuedDraftAttachments(draft.id);
  const [attachmentEdits, setAttachmentEdits] = useState<{ draftId: string; added: PendingEmailDraft["attachments"]; removed: string[] }>();
  const attachments = attachmentEdits?.draftId === draft.id
    ? [...draft.attachments, ...attachmentEdits.added.filter(added => !draft.attachments.some(item => item.id === added.id))]
        .filter(item => !attachmentEdits.removed.includes(item.id))
    : draft.attachments;
  const [removingAttachment, setRemovingAttachment] = useState(false);
  const attachmentMutation = useRef(false);
  const bodySafety = useComposeDraftSafety({
    ownerId: draft.ownerId ?? "unavailable", initialDraft: draft, bodyOnly: true,
    snapshot: { accountId: draft.accountId, toEmails: draft.toEmails ?? [draft.toEmail], ccEmails: draft.ccEmails ?? [], bccEmails: draft.bccEmails ?? [], subject: draft.subject, body: editorBody, composeSignature: draft.composeSignature ?? { closingPhrase: "", signatureName: "" } },
    active: Boolean(draft.ownerId) && editable,
    canSave: Boolean(draft.ownerId) && editable,
    paused: Boolean(actionInProgress) || revisionBusy,
    onSaved: saved => { reviewedVersion.current = saved.updatedAt; acknowledgedBody.current = saved.suggestedReply; if (editorBodyRef.current === saved.suggestedReply && draft.suggestedReply !== saved.suggestedReply) onChange(saved.suggestedReply); },
  });

  const attachmentInputDisabled = !editable || revisionBusy || Boolean(actionInProgress) || removingAttachment || Boolean(bodySafety.recovery);
  const fileDrop = useDraftFileInput(files.add, attachmentInputDisabled);

  async function removeAttachment(id: string) {
    if (attachmentInputDisabled || attachmentMutation.current) return;
    attachmentMutation.current = true;
    setRemovingAttachment(true);
    setRecipientError(null);
    try {
      await mailDrafts.deleteDraftAttachment(draft.id, id);
      setAttachmentEdits(current => current?.draftId === draft.id
        ? { ...current, removed: [...current.removed, id] }
        : { draftId: draft.id, added: [], removed: [id] });
    } catch (error) {
      setRecipientError(error instanceof Error ? error.message : "Could not remove attachment.");
    } finally {
      attachmentMutation.current = false;
      setRemovingAttachment(false);
    }
  }

  async function runAction(action: "save" | "send" | "reject") {
    if (actionInProgress || revisionBusy || bodySafety.recovery || attachmentMutation.current) return;
    setActionInProgress(action);
    setRecipientError(null);
    try {
      if (draft.ownerId && action !== "reject" && !await bodySafety.saveNow()) throw new Error("Could not save the latest text. Your edits are retained; retry saving before sending.");
      const snapshot = action === "reject" ? undefined : recipientEditor.current?.snapshot();
      const recipients = snapshot ? { ...snapshot, expectedUpdatedAt: reviewedVersion.current, suggestedReply: editorBody } : undefined;
      if (action === "send" && !recipients?.toEmails.length) throw new Error("A To recipient is required before sending.");
      if (action !== "reject") await files.upload(async file => {
        const added = await mailDrafts.uploadDraftAttachment(draft.id, file);
        setAttachmentEdits(current => current?.draftId === draft.id
          ? { ...current, added: [...current.added, added] }
          : { draftId: draft.id, added: [added], removed: [] });
      });
      const result = await (action === "save"
        ? onSave(recipients)
        : action === "send"
          ? onSend(recipients)
          : onReject());
      if (action !== "save" && result !== false) { bodySafety.forget(); files.clear(); }
    } catch (error) {
      setRecipientError(error instanceof Error ? error.message : "Could not save draft.");
    } finally {
      setActionInProgress(null);
    }
  }

  async function requestDraftChanges() {
    if (!onRequestChanges || !revisionFeedback.trim()) return;
    setRevisionBusy(true);
    setRevisionError(null);
    try {
      if (draft.ownerId && !await bodySafety.saveNow()) throw new Error("Could not save the latest draft text.");
      const recipients = recipientEditor.current?.snapshot();
      const response = await desk.emailSetup.drafts.patch(draft.id, { ...recipients, expectedUpdatedAt: reviewedVersion.current, suggestedReply: editorBody });
      const saved = await response.json() as { error?: string; draft?: PendingEmailDraft };
      if (!response.ok || !saved.draft?.updatedAt) throw new Error(saved.error ?? "Could not save draft recipients.");
      reviewedVersion.current = saved.draft.updatedAt;
      await onRequestChanges(revisionFeedback.trim(), renderReplyPresentation(editorBody, draft.composeSignature), reviewedVersion.current);
      setRevisionFeedback("");
      setRequestChangesOpen(false);
    } catch (error) {
      setRevisionError(
        error instanceof Error ? error.message : "Could not regenerate the draft.",
      );
    } finally {
      setRevisionBusy(false);
    }
  }

  return (
    <article className="email-draft-card">
      <div className="email-draft-head">
        <div>
          <strong>{draft.subject || "(no subject)"}</strong>
          <small>{draft.senderEmail ? `From ${draft.senderEmail}` : draft.fromEmail}</small>
        </div>
        <EmailDraftStatusBadge state={draft.state} />
      </div>
      {["sending", "delivery_unknown", "failed"].includes(draft.state) ? <EmailDeliveryStatus state={draft.state} /> : null}
      <p className="om-email-draft-summary">{draft.summary}</p>
      {draft.actionItems.length > 0 ? (
        <div className="email-action-items">
          {draft.actionItems.map((item) => (
            <span key={item}>{item}</span>
          ))}
        </div>
      ) : null}
      <DraftRecipientEditor ref={recipientEditor} draft={draft} source={recipientSource} disabled={!editable || revisionBusy || Boolean(actionInProgress) || removingAttachment} />
      {recipientError ? <p className="email-status" role="alert">{recipientError}</p> : null}
      <div {...fileDrop}>
        <EmailFormatEditor
          ariaLabel={`${isForward ? "Forward message" : "Reply draft"} for ${draft.subject}`}
          placeholder=""
          disabled={attachmentInputDisabled}
          allowFormatting={!isForward}
          onChange={(text) => { setEditorBody(text); onChange(text); }}
          value={editorBody}
        />
      </div>
      {editable ? <DraftAttachments attachments={attachments} queued={files.queued} disabled={attachmentInputDisabled}
        onFiles={files.add} onRemoveQueued={files.remove} onRemove={id => void removeAttachment(id)} />
        : attachments.length > 0 ? <div className="attachment-list">{attachments.map(attachment => <span key={attachment.id}>{attachment.filename}</span>)}</div> : null}
      {draft.ownerId && editable ? <p role="status">{bodySafety.state === "saving" ? ((interfaceLocale === "ja" ? "下書きを保存しています…" : zh ? "正在自动保存…" : "Saving draft…")) : bodySafety.state === "saved" ? ((interfaceLocale === "ja" ? "下書きを保存しました" : zh ? "草稿已保存" : "Draft saved")) : bodySafety.state === "error" ? ((interfaceLocale === "ja" ? "保存に失敗しました；編集内容は保持されています" : zh ? "保存失败，编辑内容已保留" : "Save failed; your edits are retained")) : ""}{bodySafety.state === "error" ? <button type="button" onClick={() => void bodySafety.saveNow()}>{(interfaceLocale === "ja" ? "保存を再試行" : zh ? "重试保存" : "Retry saving")}</button> : null}</p> : null}
      {bodySafety.recovery ? <p role="status">{(interfaceLocale === "ja" ? "未保存の返信テキストが利用可能です。" : zh ? "发现未保存的回复文字。" : "Unsaved reply text is available.")}<button type="button" onClick={() => { void bodySafety.restore().then(value => { if (value) { setEditorBody(value.body); onChange(value.body); } }).catch(error => setRecipientError(error instanceof Error ? error.message : "Could not restore draft.")); }}>{(interfaceLocale === "ja" ? "編集を復元" : zh ? "恢复编辑" : "Restore edits")}</button><button type="button" onClick={bodySafety.forget}>{(interfaceLocale === "ja" ? "復元コピーを破棄" : zh ? "放弃恢复副本" : "Discard recovery copy")}</button></p> : null}
      {draft.composeSignature && !draft.composeSignature.disabled ? <pre aria-label="Saved reply signature">{emailDraftSignatureText(draft.composeSignature)}</pre> : null}
      {replyTools}
      {draft.lastError ? (
        <p className="email-status">{draft.lastError}</p>
      ) : null}
      <div className="mutation-actions">
        <button className="draft-save-action" disabled={!editable || revisionBusy || Boolean(actionInProgress) || removingAttachment} onClick={() => void runAction("save")} type="button">
          <Check size={14} aria-hidden />
          {actionInProgress === "save" ? "Saving..." : "Save"}
        </button>
        <button className="draft-send-action" disabled={!editable || revisionBusy || Boolean(actionInProgress) || removingAttachment} onClick={() => void runAction("send")} type="button">
          <Send size={14} aria-hidden />
          {actionInProgress === "send" ? "Sending..." : isForward ? "Send now" : "Approve & send"}
        </button>
        {supportsRequestChanges ? (
          <button
            className="revise-action"
            disabled={!editable || revisionBusy || Boolean(actionInProgress) || removingAttachment}
            onClick={() => {
              setRequestChangesOpen((current) => !current);
              setRevisionError(null);
            }}
            type="button"
          >
            <MessageSquareText size={14} aria-hidden />
            Request changes
          </button>
        ) : null}
        <button className="draft-reject-action" disabled={!editable || revisionBusy || Boolean(actionInProgress) || removingAttachment} onClick={() => void runAction("reject")} type="button">
          <X size={14} aria-hidden />
          {actionInProgress === "reject" ? "Discarding..." : isForward ? "Discard" : "Reject"}
        </button>
      </div>
      {supportsRequestChanges && requestChangesOpen ? (
        <section className="revision-field" aria-label="Request draft changes">
          <label>
            <span>Revision feedback</span>
            <textarea
              aria-label={`Revision feedback for ${draft.subject}`}
              disabled={revisionBusy}
              onChange={(event) => setRevisionFeedback(event.target.value)}
              placeholder="Tell Albarque what to change in this draft..."
              value={revisionFeedback}
            />
          </label>
          {revisionError ? <p className="email-status" role="alert">{revisionError}</p> : null}
          <div className="mutation-actions">
            <button
              className="revise-action"
              disabled={revisionBusy || !revisionFeedback.trim()}
              onClick={() => void requestDraftChanges()}
              type="button"
            >
              <RotateCcw size={14} aria-hidden />
              {revisionBusy ? "Regenerating..." : "Regenerate draft"}
            </button>
            <button
              disabled={revisionBusy}
              onClick={() => {
                setRequestChangesOpen(false);
                setRevisionError(null);
              }}
              type="button"
            >
              Cancel
            </button>
          </div>
        </section>
      ) : null}
    </article>
  );
}
function EmailDraftStatusBadge({
  state,
}: {
  state: PendingEmailDraft["state"];
}) {
  const locale = useLocale();
  const tone =
    state === "failed" ||
    state === "bounced" ||
    state === "complained" ||
    state === "delivery_unknown"
      ? "needs_review"
      : "draft_ready";
  const status = emailDeliveryStatus(state, locale);
  return (
    <span className={`status-badge ${tone}`} title={status.hint}>
      {status.label}
    </span>
  );
}

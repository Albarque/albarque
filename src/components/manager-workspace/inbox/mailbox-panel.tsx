"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { ComposeSignatureEditor } from "./compose-signature-editor";
import { useProductTransport } from "@/lib/product-transport/context";
import styles from "./mailbox-panel.module.css";
import { flushSync } from "react-dom";
import { DraftAttachments, useDraftFileInput, useQueuedDraftAttachments } from "@/components/email/draft-attachments";
import { EmailFormatEditor } from "./email-format-editor";
import { savedReplyRecipientName } from "@/lib/email-saved-replies";
import { EmailRevision } from "./email-revision";
import { joinForwardDraft, splitForwardDraft } from "@/lib/email-forward-draft-body";
import { useRecipientSuggestions } from "./use-recipient-suggestions";
import { isConfirmedDraftSend, readDraftSendOutcome, sendDraftWithOutcome } from "@/lib/draft-send-outcome";
import { MailboxDate } from "./mailbox-date";
import { cacheMailboxDraft, loadMailbox as loadCachedMailbox, readMailbox, removeMailboxDraft, subscribeMailbox } from "@/lib/mailbox-cache";
import type { TodayEmailDraftSuggestion } from "@/lib/today-review-conversation";
import { localizedCopy } from "@/lib/preferences";
import { detectEmailLanguage } from "@/lib/email-language";
import { mergeAccountDraftingPreferences } from "@/lib/email-account-preferences";
import { UnifiedFromPicker } from "@/components/email/UnifiedFromPicker";
import { useMailAccounts } from "@/components/email/use-mail-accounts";
import { EmailDeliveryStatus } from "@/components/email/EmailDeliveryStatus";
import { emailDeliveryStatus, sentMailStatus } from "@/lib/email-delivery-status";
import { resolveNewMailSender } from "@/lib/mail-sender-default";
import { useComposeDraftSafety } from "@/components/email/use-compose-draft-safety";
import { useEmailSendSafety } from "@/components/email/email-send-safety-context";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { useLocale, useTranslations } from "next-intl";
import { isImmediateSend } from "@/lib/email-send-events";
import { ApprovalInbox } from "../ApprovalInbox";
import { Clock3, RefreshCw, Sparkles, Trash2, X } from "lucide-react";
import { Banner } from "@/components/primitives/Banner";
import { DismissibleDialog } from "@/components/primitives/DismissibleDialog";
import { useOptionalToast } from "@/components/primitives/Toast";
import { NestedBackButton } from "@/components/primitives/NestedBack";
import { appendEmailDraftSignature, normalizeEmailDraftingPreferences, normalizeEmailDraftSignature, resolveReplyStyle } from "@/lib/email-drafting-preferences";
import type { EmailDraftSignature, PendingEmailDraft } from "@/lib/types";
import { useManagerWorkspace } from "../ManagerWorkspaceProvider";
import { toComposeRecipients, RecipientInput, SentMessageDetail } from "./compose";
import type { ComposeRecipient } from "./compose";
import { EmailDraftQualityNotice } from "../EmailDraftQualityNotice";
export function StandaloneMailboxPanel({
  initialMode,
  onClose,
  onDraftSaved,
  selectedAccountIds = [],
  primaryAccountId,
  inline,
  initialRecipient,
  initialDraft,
  suggestion,
  suggestionOpen,
  suggestionRecoverySlot,
  subjectGenerating, onCancelSubject, onGenerateBody, subjectGenerationError,
}: {
  initialMode: "compose" | "drafts" | "sent";
  onClose: () => void;
  onDraftSaved: (draft: PendingEmailDraft) => void;
  selectedAccountIds?: string[];
  primaryAccountId?: string | null;
  initialRecipient?: ComposeRecipient;
  initialDraft?: PendingEmailDraft;
  suggestion?: TodayEmailDraftSuggestion;
  suggestionOpen?: boolean;
  suggestionRecoverySlot?: string;
  subjectGenerating?: boolean;
  onCancelSubject?: () => void;
  onGenerateBody?: (signal: AbortSignal) => Promise<string>;
  subjectGenerationError?: string;
  inline?: {
    view: "drafts" | "sent";
    query: string;
    accountId: string;
    since: number;
    leaveRef: RefObject<(() => Promise<boolean>) | null>;
    onSent: () => void;
  };
}) {
  const { mailDrafts } = useProductTransport();
  const manager = useManagerWorkspace();
  const mailboxOwnerRef = useRef({ userId: manager.userId, active: true });
  useEffect(() => {
    const owner = { userId: manager.userId, active: true };
    mailboxOwnerRef.current = owner;
    return () => { owner.active = false; };
  }, [manager.userId]);
  const mailAccounts=useMailAccounts();
  const [accountId,setAccountId]=useState("");
  const [fromEmail, setFromEmail] = useState("");
  const [smtpIdentityId, setSmtpIdentityId] = useState<string>();
  // Freeze the scope for this editor. Inbox filtering must not change a draft.
  const [initialSenderScope] = useState({ selectedAccountIds, primaryAccountId });
  const [senderInitialized, setSenderInitialized] = useState(false);
  const contextAccountRef = useRef(accountId);
  contextAccountRef.current = accountId;
  const interfaceLocale = useLocale(), zh = interfaceLocale.startsWith("zh"), ja = interfaceLocale.startsWith("ja");
  const tSend = useTranslations("emailSend");
  const suggestionDialog = useRef<HTMLDialogElement>(null);
  const restoredDraftDialog = useRef<HTMLDialogElement>(null);
  const recipientPlaceholder = localizedCopy(interfaceLocale, "Name or email address", "姓名或邮箱地址", "名前またはメールアドレス");
  const subjectLabel = localizedCopy(interfaceLocale, "Subject", "主题", "件名");
  const noSubject = localizedCopy(interfaceLocale, "(no subject)", "（无主题）", "（件名なし）");
  const backToItemLabel = localizedCopy(interfaceLocale, "Back to item", "返回事项", "項目に戻る");
  useEffect(() => {
    const dialog = suggestionDialog.current;
    if (!suggestionOpen || !dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [suggestionOpen]);
  useLayoutEffect(() => {
    const dialog = restoredDraftDialog.current;
    if (!dialog) return;
    dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, []);
  const [reviewHistory, setReviewHistory] = useState(false);
  const [mode, setMode] = useState(initialMode);

  const [draft, setDraft] = useState<PendingEmailDraft | null>(null);
  const signatureReviewed = useRef(false);
  const sendPending = useRef(false);
  const statusRefreshPending = useRef(false);
  const activeDraftRef = useRef(draft);
  useLayoutEffect(() => { activeDraftRef.current = draft; }, [draft]);
  const [checkingSendStatus, setCheckingSendStatus] = useState(false);
  const sendBlocked = draft ? !emailDeliveryStatus(draft.state, interfaceLocale).canSend : false;
  const defaultSender = resolveNewMailSender(initialSenderScope.selectedAccountIds,
    initialSenderScope.primaryAccountId ?? mailAccounts.primaryAccountId, mailAccounts.accounts);
  if (!senderInitialized && mailAccounts.loaded !== false && !mailAccounts.error) {
    setSenderInitialized(true);
    if (!draft) setAccountId(defaultSender.accountId);
  }
  const [justSent, setJustSent] = useState<PendingEmailDraft | null>(null);
  const [selectedSentMessage, setSelectedSentMessage] =
    useState<PendingEmailDraft | null>(null);
  const [toRecipients, setToRecipients] = useState<ComposeRecipient[]>(() => suggestion ? toComposeRecipients(suggestion.toEmails) : initialRecipient ? [initialRecipient] : []);
  const [ccRecipients, setCcRecipients] = useState(() => toComposeRecipients(suggestion?.ccEmails ?? []));
  const [bccRecipients, setBccRecipients] = useState<ComposeRecipient[]>([]);
  const [ccVisible, setCcVisible] = useState(Boolean(suggestion?.ccEmails.length));
  const [bccVisible, setBccVisible] = useState(false);
  const toFlushRef = useRef<(() => ComposeRecipient[]) | null>(null);
  const ccFlushRef = useRef<(() => ComposeRecipient[]) | null>(null);
  const bccFlushRef = useRef<(() => ComposeRecipient[]) | null>(null);
  const { suggestions: recipientSuggestions, onSearch: searchRecipients } = useRecipientSuggestions(manager.userId, accountId || undefined, mode === "compose");
  const [composeSignature, setComposeSignature] = useState<EmailDraftSignature>(
    () =>
      normalizeEmailDraftSignature(manager.workspace.emailDraftingPreferences),
  );
  const [loadedSignature, setLoadedSignature] = useState<{ ownerId: string; accountId: string; signature: EmailDraftSignature }>();
  const [signatureSaving, setSignatureSaving] = useState(false);
  const [signatureStatus, setSignatureStatus] = useState<string | null>(null);
  const [subject, setSubject] = useState(suggestion?.subject ?? "");
  const [body, setBody] = useState(suggestion?.body ?? "");
  const suggestionEdited = useRef({ subject: false, to: false, cc: false });
  const bodyRequest = useRef<AbortController | null>(null);
  const bodyEdited = useRef(false);
  const senderEdited = useRef(false);
  const [bodyGenerating, setBodyGenerating] = useState(false);
  const [bodyGenerationError, setBodyGenerationError] = useState(false);
  useEffect(() => () => bodyRequest.current?.abort(), []);
  useEffect(() => {
    if (!suggestion || !suggestionOpen || draft) return;
    if (!senderEdited.current && suggestion.accountId) { setSenderInitialized(true); setAccountId(suggestion.accountId); }
    if (!suggestionEdited.current.subject && suggestion.subject) setSubject(suggestion.subject);
    if (!suggestionEdited.current.to && suggestion.toEmails.length) setToRecipients(toComposeRecipients(suggestion.toEmails));
    if (!suggestionEdited.current.cc && suggestion.ccEmails.length) {
      setCcRecipients(toComposeRecipients(suggestion.ccEmails));
      setCcVisible(true);
    }
  }, [suggestion, suggestionOpen, draft]);
  async function generateBody() {
    if (!onGenerateBody || bodyRequest.current) return;
    const controller = new AbortController();
    bodyRequest.current = controller;
    setBodyGenerating(true);
    setBodyGenerationError(false);
    try {
      const generated = await onGenerateBody(controller.signal);
      if (!controller.signal.aborted && !bodyEdited.current) setBody(current => current.trim() ? current : generated);
    } catch {
      if (!controller.signal.aborted) setBodyGenerationError(true);
    } finally {
      if (bodyRequest.current === controller) { bodyRequest.current = null; setBodyGenerating(false); }
    }
  }

  const forwardContent = draft?.draftKind === "forward" ? splitForwardDraft(body) : null;
  const editableBody = forwardContent?.note ?? body;
  const setEditableBody = (value: string) => setBody(forwardContent ? joinForwardDraft(value, forwardContent.original) : value);
  const baseSignature = loadedSignature && loadedSignature.ownerId === manager.userId && loadedSignature.accountId === accountId
    ? loadedSignature.signature
    : undefined;
  const preferences = useMemo(() => mergeAccountDraftingPreferences(
    normalizeEmailDraftingPreferences({
      ...manager.workspace.emailDraftingPreferences,
      signatureName: manager.workspace.emailDraftingPreferences?.signatureName || baseSignature?.signatureName,
    }),
    mailAccounts.accounts.find(account => account.id === accountId)?.draftingOverrides,
  ), [manager.workspace.emailDraftingPreferences, baseSignature, mailAccounts.accounts, accountId]);
  const language = detectEmailLanguage({ subject, text: body }, interfaceLocale === "ja" ? "ja" : zh ? "zh" : "en");
  // A kanji-only salutation is otherwise indistinguishable from Chinese.
  const composeLanguage = language === "zh" && /(?:先生|様|さま)\s*$/mu.test(body) ? "ja" : language;
  const defaultSignature = useMemo(() => normalizeEmailDraftSignature(
    resolveReplyStyle(preferences, composeLanguage),
  ), [preferences, composeLanguage]);
  useEffect(() => {
    if (!signatureReviewed.current) {
      setComposeSignature(current => {
        if (current.closingPhrase === defaultSignature.closingPhrase &&
            current.signatureName === defaultSignature.signatureName &&
            current.signatureText === defaultSignature.signatureText) return current;
        return { ...defaultSignature, ...(current.disabled ? { disabled: true } : {}) };
      });
    }
  }, [accountId, defaultSignature, draft]);
  const [busy, setBusy] = useState(false);
  const attachmentPending = useRef(false);
  const queuedFiles = useQueuedDraftAttachments(manager.userId);

  const [savingDraft, setSavingDraft] = useState(false);
  const [sending, setSending] = useState(false);
  const sendSafety = useEmailSendSafety();
  const { toast } = useOptionalToast();
  const isComposeDrawer = !inline && !suggestion;
  const [scheduledAt, setScheduledAt] = useState("");
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const scheduleId = useId();
  const scheduleButton = useRef<HTMLButtonElement>(null);
  const scheduleInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (scheduleOpen && sendSafety.enabled) scheduleInput.current?.focus();
  }, [scheduleOpen, sendSafety.enabled]);
  const [highPriority, setHighPriority] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mailbox = inline?.view ?? (mode === "sent" ? "sent" : "drafts");
  const showMailboxList = Boolean(inline) || mode !== "compose";
  const resource = useSyncExternalStore(
    useCallback(listener => showMailboxList ? subscribeMailbox(manager.userId, mailbox, listener) : () => {}, [manager.userId, mailbox, showMailboxList]),
    useCallback(() => readMailbox(manager.userId, mailbox), [manager.userId, mailbox]),
    useCallback(() => readMailbox(manager.userId, mailbox), [manager.userId, mailbox]),
  );
  const drafts = (resource.items ?? []).filter(item => {
    if (!inline) return true;
    if (selectedAccountIds.length && !selectedAccountIds.includes(item.accountId ?? "")) return false;
    if (inline.accountId && item.accountId !== inline.accountId) return false;
    const date = mailbox === "sent" ? item.sentAt ?? item.updatedAt : item.updatedAt;
    if (inline.since && !(Date.parse(date) >= inline.since)) return false;
    return !inline.query || [item.subject, item.suggestedReply, ...(item.toEmails ?? [item.toEmail])]
      .some(value => value.toLowerCase().includes(inline.query.toLowerCase()));
  });
  const mailboxLoading = resource.items === undefined && !resource.error;
  const listRef = useRef<HTMLDivElement>(null);

  if (useInputsChanged(initialMode)) {
    setMode(initialMode);
    setSelectedSentMessage(null);
  }
  useEffect(() => {
    if (mode !== "compose") return;
    const controller = new AbortController();
    void mailDrafts.getComposeContext({ accountId: accountId || undefined, signatureOnly: true, signal: controller.signal }).then(context => {
      if (!controller.signal.aborted && context?.signature) {
        setLoadedSignature({ ownerId: manager.userId, accountId, signature: normalizeEmailDraftSignature(context.signature) });
      }
    }).catch(() => {});
    return () => controller.abort();
  }, [accountId, manager.userId, mode, mailDrafts]);
  useEffect(() => {
    if (showMailboxList) void loadCachedMailbox(manager.userId, mailbox, mailDrafts.listMailboxDrafts);
  }, [manager.userId, mailbox, showMailboxList, mailDrafts]);

  function loadDraft(next: PendingEmailDraft) {
    queuedFiles.clear();
    safety.reset(next);
    signatureReviewed.current = Boolean(next.composeSignature);
    setSenderInitialized(true);
    setDraft(next);
    setToRecipients(toComposeRecipients(next.toEmails ?? [next.toEmail]));
    setCcRecipients(toComposeRecipients(next.ccEmails ?? []));
    setBccRecipients(toComposeRecipients(next.bccEmails ?? []));
    setCcVisible(Boolean(next.ccEmails?.length));
    setBccVisible(Boolean(next.bccEmails?.length));
    setAccountId(next.accountId??"");
    setSmtpIdentityId(next.smtpIdentityId);
    setFromEmail(next.senderEmail ?? next.fromEmail);
    setHighPriority(next.highPriority === true);
    setScheduledAt("");
    setScheduleOpen(false);
    setSubject(next.subject);
    setBody(next.suggestedReply);
    setComposeSignature(next.composeSignature ?? defaultSignature);
    void loadComposeContext([
      ...(next.toEmails ?? [next.toEmail]),
      ...(next.ccEmails ?? []),
      ...(next.bccEmails ?? []),
    ], next.accountId ?? "");
    setMode("compose");
  }

  async function leaveEditor() {
    if (busy || sending || savingDraft || attachmentPending.current || sendPending.current) return false;
    if (mode === "compose" && safety.recovery) { setError((ja ? "先に前回の下書きのコピーを復元するか破棄してください。" : zh ? "请先恢复或放弃上次编辑的副本。" : "Restore or discard the previous draft copy first.")); return false; }
    if (mode !== "compose" || sendBlocked) return true;
    const recipients = flushRecipients();
    if (!recipients) return false;
    if (draft || subject || body || recipients.hasRecipients || queuedFiles.queued.length) {
      setBusy(true);
      const saved = await saveWithAttachments();
      setBusy(false);
      if (!saved) return false;
    }
    return true;
  }

  async function closeRestoredDraft() {
    if (await leaveEditor()) onClose();
  }

  function closeSuggestion() {
    // The item remains open and the editor retains its draft and recovery copy.
    if (!sending && !sendPending.current) { bodyRequest.current?.abort(); bodyRequest.current = null; setBodyGenerating(false); onClose(); }
  }

  const leaveRef = inline?.leaveRef;
  useEffect(() => {
    if (!leaveRef) return;
    leaveRef.current = leaveEditor;
    return () => { leaveRef.current = null; };
  });

  async function selectMailbox(nextMode: "compose" | "drafts" | "sent") {
    if (nextMode === mode || !await leaveEditor()) return;
    setReviewHistory(false);
    setSelectedSentMessage(null);
    if (inline || nextMode === "compose") resetCompose();
    setMode(nextMode);
  }

  function resetCompose() {
    queuedFiles.clear();
    safety.reset();
    signatureReviewed.current = false;
    setSenderInitialized(mailAccounts.loaded !== false);
    setDraft(null);
    setToRecipients(initialRecipient ? [initialRecipient] : []);
    setCcRecipients([]);
    setBccRecipients([]);
    setCcVisible(false);
    setBccVisible(false);
    setAccountId(defaultSender.accountId);
    setFromEmail(""); setSmtpIdentityId(undefined);
    setHighPriority(false);
    setScheduledAt("");
    setScheduleOpen(false);
    setSubject("");
    setBody("");
    setComposeSignature(defaultSignature);
    setSignatureStatus(null);
    setError(null);
  }

  const toEmails = toRecipients.map((recipient) => recipient.email);
  const ccEmails = ccRecipients.map((recipient) => recipient.email);
  const bccEmails = bccRecipients.map((recipient) => recipient.email);
  const safety = useComposeDraftSafety({
    ownerId: manager.userId,
    snapshot: { ...(mailAccounts.enabled ? { accountId, ...(smtpIdentityId ? { smtpIdentityId } : {}), ...(fromEmail ? { fromEmail } : {}) } : {}), toEmails, ccEmails, bccEmails, subject, body, ...(smtpIdentityId ? {} : { composeSignature }), highPriority },
    active: mode === "compose",
    recoverySlot: initialDraft?.id ?? suggestionRecoverySlot,
    canSave: mailAccounts.loaded !== false && !mailAccounts.error && (!mailAccounts.enabled || Boolean(accountId || smtpIdentityId)) && !sendBlocked,
    paused: sending || busy,
    onSaved: saved => { setDraft(saved); cacheMailboxDraft(manager.userId, saved); },
  });
  const loadDraftRef = useRef(loadDraft);
  loadDraftRef.current = loadDraft;
  useEffect(() => {
    if (initialDraft) loadDraftRef.current(initialDraft);
  }, [initialDraft]);

  const resetDraftSafety = safety.reset;
  const editorOwner = useRef(manager.userId);
  useEffect(() => {
    if (editorOwner.current === manager.userId) return;
    editorOwner.current = manager.userId;
    resetDraftSafety(); signatureReviewed.current = false; setSenderInitialized(false);
    setDraft(null); setToRecipients([]); setCcRecipients([]); setBccRecipients([]); setCcVisible(false); setBccVisible(false);
    setHighPriority(false); setScheduledAt(""); setScheduleOpen(false);
    setSubject(""); setBody(""); setAccountId(""); setFromEmail(""); setSmtpIdentityId(undefined); setComposeSignature(defaultSignature); setError(null);
  }, [manager.userId, resetDraftSafety, defaultSignature]);

  async function restoreCompose() {
    try {
      const snapshot = await safety.restore();
      if (!snapshot) return;
      setSenderInitialized(true);
      signatureReviewed.current = true;
      setAccountId(snapshot.accountId ?? "");
      setSmtpIdentityId(snapshot.smtpIdentityId);
    setFromEmail(snapshot.fromEmail ?? "");
      setToRecipients(toComposeRecipients(snapshot.toEmails));
      setCcRecipients(toComposeRecipients(snapshot.ccEmails));
      setBccRecipients(toComposeRecipients(snapshot.bccEmails));
      setCcVisible(Boolean(snapshot.ccEmails.length));
      setBccVisible(Boolean(snapshot.bccEmails.length));
      setHighPriority(snapshot.highPriority === true);
      setSubject(snapshot.subject); setBody(snapshot.body); setComposeSignature(snapshot.composeSignature ?? defaultSignature);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Could not restore draft."); }
  }

  async function loadComposeContext(emails: string[], requestedAccount: string) {
    if (!emails.length) return;
    const owner = mailboxOwnerRef.current;
    try {
      const context = await mailDrafts.getComposeContext({ emails, accountId: requestedAccount || undefined });
      if (!owner.active || !context || requestedAccount !== contextAccountRef.current) return;
      const names = new Map((context.recipients ?? []).map(item => [item.email.toLowerCase(), item.displayName]));
      const hydrate = (recipients: ComposeRecipient[]) => recipients.map(recipient => ({
        ...recipient, displayName: names.get(recipient.email.toLowerCase()) ?? recipient.displayName,
      }));
      setToRecipients(hydrate);
      setCcRecipients(hydrate);
      setBccRecipients(hydrate);
    } catch { /* A saved address remains usable without its display name. */ }
  }

  function flushRecipients() {
    try {
      let hasRecipients = false;
      flushSync(() => {
        const to = toFlushRef.current?.() ?? toRecipients;
        const cc = ccFlushRef.current?.() ?? ccRecipients;
        const bcc = bccFlushRef.current?.() ?? bccRecipients;
        hasRecipients = Boolean(to.length || cc.length || bcc.length);
      });
      return { hasRecipients };
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Invalid email recipients.");
      return null;
    }
  }

  async function saveSignatureAsDefault() {
    setSignatureSaving(true);
    setSignatureStatus(null);
    try {
      const current = normalizeEmailDraftingPreferences(
        manager.workspace.emailDraftingPreferences,
      );
      if (accountId) {
        const account = mailAccounts.accounts.find(item => item.id === accountId);
        await mailDrafts.saveAccountSignature(accountId, composeSignature, composeLanguage === "en" ? undefined : {
          language: composeLanguage, languageOverrides: account?.draftingOverrides?.languageOverrides,
        });
        await mailAccounts.refresh();
      } else await manager.patchWorkspaceSettings({
        emailDraftingPreferences: composeLanguage === "en" ? { ...current, ...composeSignature } : {
          ...current, languageOverrides: { ...current.languageOverrides,
            [composeLanguage]: { ...current.languageOverrides?.[composeLanguage], ...composeSignature },
          },
        },
      });
      setLoadedSignature(undefined);
      setSignatureStatus(localizedCopy(interfaceLocale, "Signature saved as default.", "已将签名设为默认。", "署名を既定として保存しました。"));
    } catch {
      setSignatureStatus(localizedCopy(interfaceLocale, "Could not save the default signature.", "无法保存默认签名。", "既定の署名を保存できませんでした。"));
    } finally {
      setSignatureSaving(false);
    }
  }

  async function saveDraft(allowEmpty = false): Promise<PendingEmailDraft | null> {
    if (sendBlocked) return null;
    const owner = mailboxOwnerRef.current;
    if (mailAccounts.enabled && !accountId && !smtpIdentityId) {
      setError((ja ? "利用できる送信アカウントを選んでください。必要なら設定で元のアカウントを再接続するか有効にしてください。" : zh ? "请选择可用的发件邮箱。若原邮箱已断开或暂停，请先到设置中恢复连接。" : "Choose an available sending account. Reconnect or enable the original account in Settings if needed."));
      return null;
    }
    if (!flushRecipients()) return null;
    setError(null);
    const saved = await safety.saveNow(allowEmpty);
    return owner.active ? saved : null;
  }

  async function handleSaveDraft() {
    if (attachmentPending.current) return;
    setSavingDraft(true);
    const saved = await saveWithAttachments();
    setSavingDraft(false);
    if (saved) {
      if (inline) {
        resetCompose();
        setMode(inline.view);
      }
      onDraftSaved(saved);
    }
  }

  async function deleteDraft(item: PendingEmailDraft) {
    const rows = Array.from(listRef.current?.querySelectorAll<HTMLElement>("[data-mailbox-row]") ?? []);
    const index = rows.findIndex(row => row.dataset.mailboxRow === item.id);
    const nextFocus = (rows[index + 1] ?? rows[index - 1])?.querySelector<HTMLButtonElement>("button");
    const ownedFocus = rows[index]?.contains(document.activeElement);
    const rollback = removeMailboxDraft(manager.userId, item);
    if (!rollback) return;
    setError(null);
    if (ownedFocus) {
      if (nextFocus) nextFocus.focus();
      else listRef.current?.focus();
    }
    try {
      await mailDrafts.deleteEmailDraft(item.id);
    } catch (deleteError) {
      rollback(deleteError);
    }
  }

  async function saveWithAttachments(entries = queuedFiles.queued): Promise<PendingEmailDraft | null> {
    const owner = mailboxOwnerRef.current;
    const saved = await saveDraft(entries.length > 0);
    if (!saved || !entries.length) return saved;
    let current = saved;
    try {
      await queuedFiles.upload(async file => {
        if (!owner.active) throw new Error("The draft is no longer open.");
        const attachment = await mailDrafts.uploadDraftAttachment(saved.id, file);
        if (!owner.active) throw new Error("The draft is no longer open.");
        current = { ...current, attachments: [...current.attachments, attachment] };
        safety.acknowledgeAttachments(current);
        setDraft(current);
        cacheMailboxDraft(owner.userId, current);
      }, entries);
      return current;
    } catch (error) {
      if (owner.active) setError(error instanceof Error ? error.message : "Could not upload attachment.");
      return null;
    }
  }

  async function uploadFiles(files: File[]) {
    if (attachmentPending.current || sendPending.current) return;
    attachmentPending.current = true;
    setBusy(true);
    try {
      await saveWithAttachments([...queuedFiles.queued, ...queuedFiles.add(files)]);
    } finally {
      attachmentPending.current = false;
      setBusy(false);
    }
  }
  async function removeAttachment(attachmentId: string) {
    if (!draft || attachmentPending.current || sendPending.current) return;
    attachmentPending.current = true;
    setBusy(true);
    const owner = mailboxOwnerRef.current;
    try {
      await mailDrafts.deleteDraftAttachment(draft.id, attachmentId);
      if (!owner.active) return;
      const updated = { ...draft, attachments: draft.attachments.filter(attachment => attachment.id !== attachmentId) };
      safety.acknowledgeAttachments(updated);
      setDraft(current => current?.id === draft.id ? { ...current, attachments: updated.attachments } : current);
      cacheMailboxDraft(owner.userId, updated);
    } catch (removeError) {
      setError(
        removeError instanceof Error
          ? removeError.message
          : "Could not remove attachment.",
      );
    } finally {
      attachmentPending.current = false;
      setBusy(false);
    }
  }

  async function send(when?: string) {
    if (sendPending.current || attachmentPending.current || sendBlocked) return;
    if (when && (!Number.isFinite(Date.parse(when)) || Date.parse(when) <= Date.now() + 10000)) {
      setError((ja ? "10秒以上先の送信時刻を選んでください。" : zh ? "请选择至少十秒后的发送时间。" : "Choose a send time at least ten seconds from now."));
      return;
    }
    sendPending.current = true;
    const owner = mailboxOwnerRef.current;
    setSending(true);
    const saved = await saveWithAttachments();
    if (!saved) {
      sendPending.current = false;
      setSending(false);
      return;
    }
    setBusy(true);
    try {
      const outcome = await sendDraftWithOutcome(mailDrafts, saved.id, mailDrafts.getStandaloneDraft, owner.userId, undefined, {
        expectedUpdatedAt: saved.updatedAt,
        ...(when ? { scheduledAt: new Date(when).toISOString() } : {}),
      }, isComposeDrawer && !when ? { resolveWhenQueued: true, ...(sendSafety.reopenDraftAfterUndo && { onUndo: sendSafety.reopenDraftAfterUndo }) } : undefined);
      if (!owner.active || (activeDraftRef.current && activeDraftRef.current.id !== saved.id)) return;
      if (outcome.kind === "confirmed") {
        showConfirmedSend(outcome.draft, owner.userId);
        return;
      }
      if (outcome.kind === "unconfirmed") {
        const latest = outcome.draft ?? { ...saved, state: "delivery_unknown" as const };
        setDraft(current => current?.id === saved.id ? latest : current);
        cacheMailboxDraft(owner.userId, latest);
        setError(outcome.error instanceof Error ? outcome.error.message : "Could not send email.");
        return;
      }
      const { receipt } = outcome;
      if (receipt?.queuedSend) {
        resetCompose();
        if (isComposeDrawer && !when) onClose();
        else setMode("drafts");
        return;
      }
      const sent = {
        ...saved,
        state: "sent" as const,
        sentAt: receipt?.sentAt,
        suggestedReply: appendEmailDraftSignature(
          saved.suggestedReply,
          saved.composeSignature,
        ),
        updatedAt: new Date().toISOString(),
      };
      showConfirmedSend(sent, owner.userId);
    } finally {
      sendPending.current = false;
      setBusy(false);
      setSending(false);
    }
  }

  async function refreshSendStatus() {
    if (!draft || statusRefreshPending.current || sendPending.current) return;
    statusRefreshPending.current = true;
    const owner = mailboxOwnerRef.current;
    setCheckingSendStatus(true);
    try {
      const latest = await readDraftSendOutcome(draft.id, mailDrafts.getStandaloneDraft, owner.userId);
      if (!latest) throw new Error();
      if (!owner.active || activeDraftRef.current?.id !== latest.id) return;
      if (isConfirmedDraftSend(latest)) { showConfirmedSend(latest, owner.userId); return; }
      setDraft(current => current?.id === latest.id ? latest : current);
      cacheMailboxDraft(owner.userId, latest);
      setError(null);
    } catch {
      if (owner.active && activeDraftRef.current?.id === draft.id) setError((ja ? "送信結果を確認できませんでした。元のメールボックスの送信済みを確認してください。再送信はしないでください。" : zh ? "暂时无法确认发送结果，请先检查原邮箱的已发送文件夹，请勿重复发送。" : "Could not confirm the send result. Check Sent in the original mailbox; do not resend."));
    } finally { statusRefreshPending.current = false; setCheckingSendStatus(false); }
  }

  function showConfirmedSend(item: PendingEmailDraft, ownerId: string) {
    cacheMailboxDraft(ownerId, item);
    if (isComposeDrawer) {
      resetCompose();
      toast({ tone: "success", body: tSend("sent") });
      onClose();
      return;
    }
    setJustSent({ ...item, ownerId });
    setSelectedSentMessage(null);
    setMode(inline?.view ?? "sent");
    resetCompose();
    inline?.onSent();
  }

  // Read status only: a pending result must never trigger another send.
  const pendingStatusDraftId = mode === "compose" && !sending && draft && ["sending", "delivery_unknown"].includes(draft.state) ? draft.id : null;
  const refreshSendStatusRef = useRef(refreshSendStatus);
  refreshSendStatusRef.current = refreshSendStatus;
  useEffect(() => {
    if (!pendingStatusDraftId) return;
    const refresh = () => { if (document.visibilityState !== "hidden") void refreshSendStatusRef.current(); };
    const timer = window.setInterval(refresh, 5000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [pendingStatusDraftId, manager.userId]);
  async function refreshMailboxStatus() {
    if (checkingSendStatus) return;
    const owner = mailboxOwnerRef.current;
    setCheckingSendStatus(true);
    try {
      await loadCachedMailbox(owner.userId, mailbox, mailDrafts.listMailboxDrafts, true);
      // Mailbox-synced rows are not drafts; the reloaded list already holds them.
      if (selectedSentMessage && selectedSentMessage.origin !== "mailbox") {
        const latest = await mailDrafts.getStandaloneDraft(selectedSentMessage.id);
        if (owner.active && latest) setSelectedSentMessage(current => current?.id === latest.id ? latest : current);
      }
    } catch {
      if (owner.active) setError((ja ? "メールの状態を更新できませんでした。少し待ってからもう一度お試しください。" : zh ? "无法刷新邮件状态，请稍后重试。" : "Could not refresh mail status. Try again shortly."));
    } finally { setCheckingSendStatus(false); }
  }

  async function openMailboxItem(item: PendingEmailDraft) {
    if (mode === "compose" && (draft?.id === item.id || !await leaveEditor())) return;
    setReviewHistory(false);
    if (mailbox === "drafts") loadDraft(item);
    else setSelectedSentMessage(item);
  }

  const detailOpen = mode === "compose" || Boolean(selectedSentMessage) || reviewHistory;
  const mailboxList = (
    <div className={inline ? "om-inbox-message-list om-inbox-inline-mailbox-list" : styles.mailboxList} ref={listRef} tabIndex={-1} aria-label={(interfaceLocale === "ja" ? "メールリスト" : zh ? "邮件列表" : "Mail list")}>
      {inline && error && !detailOpen ? <Banner tone="warning">{error}</Banner> : null}
      {inline && resource.error && !resource.items ? (
        <Banner tone="warning">{resource.error} <button type="button" onClick={() => void refreshMailboxStatus()}>Retry</button></Banner>
      ) : mailboxLoading ? (
        <p className="quiet">Loading...</p>
      ) : drafts.length ? (
        drafts.map((item) => {
          const scheduledSend = mailbox === "drafts"
            ? sendSafety.sends.find(send => send.draftId === item.id && send.state === "pending" && !isImmediateSend(send))
            : undefined;
          const sendingNow = mailbox === "drafts" && sendSafety.isSending(item.id);
          return (
          <div className={styles.mailboxRow} data-mailbox-row={item.id} key={item.id}>
            <button
              type="button"
              className={styles.mailboxItem}
              onClick={() => void openMailboxItem(item)}
              aria-current={inline && (draft?.id === item.id || selectedSentMessage?.id === item.id) ? "true" : undefined}
            >
              <span className={styles.meta}>
                <span className={styles.recipient} title={(item.toEmails ?? [item.toEmail]).join(", ")}>{item.toEmail || ((ja ? "宛先なし" : zh ? "无收件人" : "No recipient"))}</span>
                <MailboxDate item={item} mailbox={mailbox} />
              </span>
              <span className={styles.subjectLine}>
                <strong title={item.subject || noSubject}>{item.subject || noSubject}</strong>
                <small className={styles.state} title={scheduledSend || sendingNow ? undefined : sentMailStatus(item, interfaceLocale).hint}>{scheduledSend
                  ? tSend("scheduledFor", { time: new Date(scheduledSend.sendAt).toLocaleString(interfaceLocale) })
                  : sendingNow ? tSend("cardSending") : sentMailStatus(item, interfaceLocale).label}</small>
              </span>
            </button>
            {scheduledSend ? (
              <button
                type="button"
                className={`om-button om-button-quiet ${styles.cancelScheduled}`}
                aria-label={tSend("cancelScheduledLabel", { subject: item.subject || noSubject })}
                onClick={() => void sendSafety.cancel(scheduledSend)}
              >
                {tSend("cancelScheduled")}
              </button>
            ) : null}
            {mailbox === "drafts" && draft?.id !== item.id && !sendingNow ? (
              <button
                type="button"
                className={styles.deleteDraft}
                title={(ja ? "下書きを削除" : zh ? "删除草稿" : "Delete draft")}
                aria-label={`${(ja ? "下書きを削除" : zh ? "删除草稿" : "Delete draft")} ${item.subject || noSubject}`}
                onClick={() => void deleteDraft(item)}
              >
                <Trash2 size={16} aria-hidden="true" />
              </button>
            ) : null}
          </div>
          );
        })
      ) : (
        <p className="quiet">{mailbox === "drafts"
          ? localizedCopy(interfaceLocale, "No drafts.", "没有草稿。", "下書きはありません。")
          : localizedCopy(interfaceLocale, "No sent mail.", "没有已发送的邮件。", "送信済みのメールはありません。")}</p>
      )}
    </div>
  );
  const composeLocked = busy || sending || savingDraft || sendBlocked || Boolean(safety.recovery);
  const fileDrop = useDraftFileInput(files => void uploadFiles(files), composeLocked);
  const priorityLabel = interfaceLocale === "ja" ? "重要度: 高" : zh ? "高重要性" : "High priority";
  const priorityHelp = interfaceLocale === "ja"
    ? "受信者に高重要度として送信します。表示はメールソフトによって異なります。"
    : zh ? "以高重要性发送；具体显示取决于收件人的邮件客户端。"
    : "Send with high importance. Display depends on the recipient’s email app.";
  const scheduleLabel = interfaceLocale === "ja" ? "送信をスケジュール" : zh ? "定时发送" : "Schedule send";
  const scheduleOptionsLabel = interfaceLocale === "ja" ? "送信スケジュールの設定" : zh ? "定时发送选项" : "Schedule send options";

  const detail = (
    <>
        <div className={inline ? "om-inbox-inline-mailbox-header" : "om-sheet-header"}>
          <div className="om-compose-sheet-heading">
            {selectedSentMessage ? (
              <NestedBackButton
                destination="mailboxSentMessage"
                onBack={() => setSelectedSentMessage(null)}
                iconSize={16}
              />
            ) : null}
            <h2>
              {selectedSentMessage
                ? localizedCopy(interfaceLocale, "Sent message", "已发送的邮件", "送信したメール")
                : mode === "compose"
                  ? draft
                    ? localizedCopy(interfaceLocale, "Edit draft", "编辑草稿", "下書きを編集")
                    : localizedCopy(interfaceLocale, "New email", "新邮件", "新規メール")
                  : mode === "drafts"
                    ? localizedCopy(interfaceLocale, "Drafts", "草稿", "下書き")
                    : localizedCopy(interfaceLocale, "Sent", "已发送", "送信済み")}
            </h2>
          </div>
          <button
            type="button"
            className="om-icon-button"
            aria-label={suggestion && !selectedSentMessage ? backToItemLabel : localizedCopy(interfaceLocale, "Close mail", "关闭邮件", "メールを閉じる")}
            onClick={inline ? () => {
              if (mode === "compose") void selectMailbox(inline.view);
              else { setSelectedSentMessage(null); setReviewHistory(false); }
            } : suggestion ? closeSuggestion : initialDraft ? () => void closeRestoredDraft() : onClose}
          >
            <X size={16} />
          </button>
        </div>
        {!inline && !suggestion ? <div
          className="om-mailbox-tabs"
          role="tablist"
          aria-label={localizedCopy(interfaceLocale, "Mailbox views", "邮箱视图", "メールボックスの表示")}
        >
          <button
            type="button"
            className={
              mode === "compose"
                ? "om-button om-button-primary"
                : "om-button om-button-secondary"
            }
            disabled={busy || sending || savingDraft}
            onClick={() => void selectMailbox("compose")}
          >
            {localizedCopy(interfaceLocale, "Compose", "写邮件", "新規作成")}
          </button>
          <button
            type="button"
            className={
              mode === "drafts"
                ? "om-button om-button-primary"
                : "om-button om-button-secondary"
            }
            disabled={busy || sending || savingDraft}
            onClick={() => void selectMailbox("drafts")}
          >
            {localizedCopy(interfaceLocale, "Drafts", "草稿", "下書き")}
          </button>
          <button
            type="button"
            className={
              mode === "sent"
                ? "om-button om-button-primary"
                : "om-button om-button-secondary"
            }
            disabled={busy || sending || savingDraft}
            onClick={() => void selectMailbox("sent")}
          >
            {localizedCopy(interfaceLocale, "Sent", "已发送", "送信済み")}
          </button>
          {mode !== "compose" ? <button type="button" className="om-icon-button" aria-label={interfaceLocale === "ja" ? "メールのステータスを更新" : zh ? "刷新邮件状态" : "Refresh mail status"} title={interfaceLocale === "ja" ? "メールのステータスを更新" : zh ? "刷新邮件状态" : "Refresh mail status"} disabled={checkingSendStatus} onClick={() => void refreshMailboxStatus()}><RefreshCw size={16} aria-hidden="true" /></button> : null}
        </div> : null}
        <div className={`om-compose-body ${inline ? "om-inbox-inline-mailbox-body" : "om-sheet-body"} ${mode === "compose" ? styles.composeBody : styles.mailboxBody}`}>
          {!inline && mode !== "compose" && resource.error ? <Banner tone="warning">{resource.error} <button type="button" className="om-button om-button-quiet" onClick={() => void loadCachedMailbox(manager.userId, mailbox, mailDrafts.listMailboxDrafts, true)}>{(interfaceLocale === "ja" ? "再試行" : zh ? "重试" : "Retry")}</button></Banner> : null}
          {error ? <Banner tone="warning">{error}</Banner> : null}
          {mode === "compose" && safety.recovery ? <Banner tone="warning">{(interfaceLocale === "ja" ? "未送信のメールが利用可能です。" : zh ? "发现上次未完成的邮件。" : "An unfinished email is available.")} <button type="button" onClick={() => void restoreCompose()}>{(interfaceLocale === "ja" ? "前の下書きを復元" : zh ? "恢复上次编辑" : "Restore previous draft")}</button><button type="button" onClick={() => safety.reset()}>{(interfaceLocale === "ja" ? "復元コピーを破棄" : zh ? "放弃恢复副本" : "Discard recovery copy")}</button></Banner> : null}
          {!inline && mode === "drafts" ? <button type="button" className={`om-button om-button-quiet ${styles.history}`} aria-expanded={reviewHistory} onClick={() => setReviewHistory(!reviewHistory)}>{interfaceLocale === "ja" ? (reviewHistory ? "下書きに戻る" : "後で・履歴") : zh ? (reviewHistory ? "返回草稿" : "稍后与历史") : (reviewHistory ? "Back to drafts" : "Later & history")}</button> : null}
          {mode === "sent" && !selectedSentMessage && justSent?.ownerId === manager.userId && <button type="button" className="om-button om-button-secondary" onClick={()=>setSelectedSentMessage(justSent)}>{(interfaceLocale === "ja" ? "送信済みの会話を見る" : zh?"查看刚发送的会话":"View sent conversation")}</button>}
          {mode === "drafts" && reviewHistory ? <ApprovalInbox destination="inbox" initialView="history" followLinks={false} /> : mode === "compose" ? (
            <>
              <fieldset className={styles.editFields + " om-composer"} disabled={composeLocked}>
              {mailAccounts.enabled ? <div className="om-compose-from"><UnifiedFromPicker accounts={mailAccounts.accounts} accountId={accountId} fromEmail={fromEmail} smtpIdentityId={smtpIdentityId} nativeTransportLocked={Boolean(draft && !draft.smtpIdentityId)} ownerId={manager.userId} lockedAccountId={draft?.accountId ?? undefined} requiredSenderEmail={draft && !draft.accountId && draft.draftKind !== "new" ? draft.senderEmail ?? draft.fromEmail : undefined} disabled={busy || signatureSaving || Boolean(draft?.smtpIdentityId || (draft?.accountId && draft.draftKind !== "new"))} onChange={(id, email, identityId) => {
                senderEdited.current = true;
                setSenderInitialized(true);
                if (id !== accountId || identityId !== smtpIdentityId) {
                  signatureReviewed.current = false;
                  setSignatureStatus(null);
                }
                setAccountId(id); setFromEmail(email); setSmtpIdentityId(identityId);
              }} /></div> : null}
              <div className="om-reply-recipient-row">
                <RecipientInput locale={interfaceLocale} label={localizedCopy(interfaceLocale, "To", "收件人", "宛先")} recipients={toRecipients} onChange={value => { suggestionEdited.current.to = true; setToRecipients(value); }} flushRef={toFlushRef}
                  suggestions={recipientSuggestions} onSearch={searchRecipients} placeholder={recipientPlaceholder} />
                <div className="om-reply-recipient-actions">
                  <button type="button" className={styles.recipientDisclosure} aria-expanded={ccVisible || bccVisible}
                    onClick={() => {
                      const expanded = !(ccVisible || bccVisible);
                      setCcVisible(expanded);
                      setBccVisible(expanded);
                    }}>
                    {localizedCopy(interfaceLocale, "Cc / Bcc", "抄送 / 密送", "Cc / Bcc")}
                    {ccRecipients.length + bccRecipients.length > 0 ? ` (${ccRecipients.length + bccRecipients.length})` : ""}
                  </button>
                  <button type="button" className={`om-button-link ${styles.recipientDesktopToggle}`} aria-expanded={ccVisible} onClick={() => setCcVisible(value => !value)}>
                    {ccRecipients.length ? "Cc (" + ccRecipients.length + ")" : "Cc"}
                  </button>
                  <button type="button" className={`om-button-link ${styles.recipientDesktopToggle}`} aria-expanded={bccVisible} onClick={() => setBccVisible(value => !value)}>
                    {bccRecipients.length ? "Bcc (" + bccRecipients.length + ")" : "Bcc"}
                  </button>
                </div>
              </div>
              <div hidden={!ccVisible}><RecipientInput locale={interfaceLocale} label="Cc" recipients={ccRecipients} onChange={value => { suggestionEdited.current.cc = true; setCcRecipients(value); }} flushRef={ccFlushRef}
                suggestions={recipientSuggestions} onSearch={searchRecipients} placeholder={recipientPlaceholder} /></div>
              <div hidden={!bccVisible}><RecipientInput locale={interfaceLocale} label="Bcc" recipients={bccRecipients} onChange={setBccRecipients} flushRef={bccFlushRef}
                suggestions={recipientSuggestions} onSearch={searchRecipients} placeholder={recipientPlaceholder} /></div>
              {mailAccounts.enabled && draft && !draft.accountId && !draft.smtpIdentityId ? <p role="status">{(ja ? `元の送信アカウント ${draft.senderEmail ?? draft.fromEmail} を関連付けてください。選べるアカウントがない場合は、設定で接続して有効にしてください。` : zh ? `请关联原发件邮箱 ${draft.senderEmail ?? draft.fromEmail}。如果没有可选邮箱，请先在设置中连接并启用该邮箱。` : `Link the original sending account ${draft.senderEmail ?? draft.fromEmail}. If none is available, connect and enable it in Settings.`)}</p> : null}
              {mailAccounts.enabled && !draft && !accountId && !smtpIdentityId ? <p role="status">{mailAccounts.loaded === false
                ? ((interfaceLocale === "ja" ? "送信アカウントを読み込み中…" : zh ? "正在加载发件邮箱…" : "Loading sending accounts…"))
                : mailAccounts.error
                ? ((interfaceLocale === "ja" ? "メールアカウントの読み込みに失敗しました。更新して再度お試しください。" : zh ? "无法加载邮箱，请刷新后重试。" : "Unable to load email accounts. Refresh and try again."))
                : defaultSender.reason === "unavailable"
                  ? ((interfaceLocale === "ja" ? "デフォルトの送信者が切断または一時停止されています。再接続するか、送信アカウントを選択してください。" : zh ? "默认发件邮箱已断开或暂停，请恢复连接或手动选择发件邮箱。" : "The default sender is disconnected or paused. Reconnect it or choose a sending account."))
                  : ((interfaceLocale === "ja" ? "既定のアカウントが設定されていません。送信者を選択するか、設定のメールアカウント管理で既定のアカウントを設定してください。" : zh ? "尚未设置主邮箱，请选择发件邮箱，或在邮箱设置的账户管理中设置主邮箱。" : "No primary account is set. Choose a sender or set a primary account in Manage accounts in Email settings."))}</p> : null}
              <div className={subjectGenerating ? "om-reply-subject om-subject-generating" : "om-reply-subject"}>
                <label htmlFor="compose-subject">{subjectLabel}</label>
                <input
                  id="compose-subject"
                  aria-label={subjectLabel}
                  placeholder={subjectGenerating ? localizedCopy(interfaceLocale, "Generating subject…", "正在生成主题…", "件名を生成中…") : localizedCopy(interfaceLocale, "Add a subject", "添加主题", "件名を追加")}
                  value={subject}
                  onChange={(event) => { suggestionEdited.current.subject = true; onCancelSubject?.(); setSubject(event.target.value); }}
                />
                {subjectGenerating ? <button type="button" className="om-icon-button" aria-label={localizedCopy(interfaceLocale, "Cancel subject generation", "取消生成主题", "件名の生成をキャンセル")} onClick={() => { suggestionEdited.current.subject = true; onCancelSubject?.(); }}><X size={16} /></button> : null}
              </div>
              {subjectGenerationError ? <p role="status">{subjectGenerationError}</p> : null}
              <EmailFormatEditor
                fileDrop={fileDrop}
                key={manager.userId + ":" + (draft?.draftKind === "forward" ? "forward" : "compose")}
                value={editableBody}
                onChange={value => { bodyEdited.current = true; setEditableBody(value); }}
                placeholder={forwardContent ? localizedCopy(interfaceLocale, "Add a note above the forwarded message…", "在转发内容上方添加备注…", "転送するメッセージの上にメモを追加…") : localizedCopy(interfaceLocale, "Write your message…", "撰写邮件…", "メッセージを入力…")}
                disabled={composeLocked}
                allowFormatting={draft?.draftKind !== "forward" || Boolean(forwardContent)}
                savedReplies={{ userId: manager.userId, accountId: accountId || null, language: composeLanguage,
                  recipientName: toRecipients.length === 1 ? savedReplyRecipientName(toRecipients[0].displayName) : null }}
                signature={smtpIdentityId ? undefined : <div className={styles.editorSignature}>
                  <ComposeSignatureEditor
                    label={localizedCopy(interfaceLocale, "Email signature", "邮件签名", "メールの署名")}
                    signature={composeSignature}
                    defaultSignature={defaultSignature}
                    disabled={composeLocked}
                    saving={signatureSaving}
                    status={signatureStatus}
                    onChange={signatureText => {
                      signatureReviewed.current = true;
                      setComposeSignature(current => ({ ...current, signatureText }));
                    }}
                    onToggle={included => setComposeSignature(current => normalizeEmailDraftSignature({ ...current, disabled: !included }))}
                    onSave={() => void saveSignatureAsDefault()}
                  />
                </div>}
              />
              <EmailDraftQualityNotice text={subject + "\n" + editableBody} />
              {forwardContent ? <details className="om-forward-preview"><summary>{localizedCopy(interfaceLocale, "Forwarded message", "转发的邮件", "転送メッセージ")}</summary><pre>{forwardContent.original}</pre></details> : null}
              <div className={styles.composeTools}>
                <DraftAttachments attachments={draft?.attachments} queued={queuedFiles.queued} disabled={composeLocked}
                  onFiles={files => void uploadFiles(files)} onRemoveQueued={queuedFiles.remove} onRemove={id => void removeAttachment(id)} />
                {onGenerateBody && !editableBody.trim() ? <button type="button" className="om-button om-button-secondary" disabled={composeLocked || bodyGenerating} onClick={() => void generateBody()}>
                  <Sparkles size={15} aria-hidden="true" />{bodyGenerating ? localizedCopy(interfaceLocale, "Drafting…", "正在起草…", "下書きを作成中…") : localizedCopy(interfaceLocale, "Draft with AI", "使用 AI 起草", "AIで下書き")}
                </button> : <EmailRevision key={manager.userId} text={editableBody} onApply={setEditableBody}
                  disabled={composeLocked || (draft?.draftKind === "forward" && !forwardContent)} />}
                <label className={styles.priority} title={priorityHelp}>
                  <input type="checkbox" aria-describedby={scheduleId + "-priority-help"} checked={highPriority}
                    onChange={event => setHighPriority(event.target.checked)} />
                  {priorityLabel}
                </label>
                <span id={scheduleId + "-priority-help"} className="om-sr-only">{priorityHelp}</span>
                {bodyGenerationError ? <p role="status">{localizedCopy(interfaceLocale, "Could not generate a draft. Try again.", "无法生成草稿，请重试。", "下書きを生成できませんでした。再試行してください。")}</p> : null}
              </div>
              </fieldset>
              {draft && draft.state !== "draft" ? <EmailDeliveryStatus state={draft.state} /> : null}
              <div className={styles.composeFooter}>
                {sendSafety.enabled && scheduleOpen ? (
                  <section
                    id={scheduleId}
                    className={styles.schedulePanel}
                    aria-label={scheduleLabel}
                    onKeyDown={event => {
                      if (event.key !== "Escape") return;
                      event.stopPropagation();
                      setScheduleOpen(false);
                      scheduleButton.current?.focus();
                    }}
                  >
                    <div className={styles.scheduleFields}>
                      <label>
                        {interfaceLocale === "ja" ? "予定送信時間" : zh ? "定时发送时间" : "Scheduled send time"}
                        <input
                          ref={scheduleInput}
                          type="datetime-local"
                          value={scheduledAt}
                          disabled={composeLocked}
                          onChange={event => setScheduledAt(event.target.value)}
                        />
                      </label>
                      <button type="button" className="om-button om-button-secondary"
                        disabled={composeLocked || !scheduledAt} onClick={() => void send(scheduledAt)}>
                        {scheduleLabel}
                      </button>
                    </div>
                    <p className="quiet">{interfaceLocale === "ja"
                      ? "端末のタイムゾーンを使用します。「送信待ち」からキャンセルできます。下書きを編集すると予約が取り消されます。"
                      : zh ? "使用设备时区。可在待发送中取消。编辑草稿会取消定时发送。"
                      : "Uses your local time. Cancel in Pending sends. Editing the draft cancels the schedule."}</p>
                  </section>
                ) : null}
                <div className={styles.deliveryActions}>
                  <p role="status" className={`quiet ${styles.draftStatus}`}>{{ empty: "", unsaved: (interfaceLocale === "ja" ? "変更がまだ保存されていません" : zh ? "尚未保存到邮箱" : "Changes not yet saved"), saving: (interfaceLocale === "ja" ? "下書きを保存しています…" : zh ? "正在自动保存…" : "Saving draft…"), saved: (interfaceLocale === "ja" ? "下書きを保存しました" : zh ? "草稿已保存" : "Draft saved"), error: (interfaceLocale === "ja" ? "保存に失敗しました；編集内容は保持されています" : zh ? "保存失败，编辑内容仍保留" : "Save failed; your edits are retained") }[safety.state]}{safety.localCopy && safety.state !== "saved" ? ((interfaceLocale === "ja" ? " · 復元コピーがこのタブに保存されています" : zh ? " · 当前标签页已有恢复副本" : " · Recovery copy saved in this tab")) : ""}{safety.state === "error" ? <button type="button" onClick={() => void safety.saveNow()}>{(interfaceLocale === "ja" ? "保存を再試行" : zh ? "重试保存" : "Retry saving")}</button> : null}</p>
                  {sendBlocked ? (
                    <button type="button" className="om-button om-button-secondary" disabled={checkingSendStatus} onClick={() => void refreshSendStatus()}>
                      {checkingSendStatus
                        ? (interfaceLocale === "ja" ? "状態を確認しています…" : zh ? "正在确认…" : "Checking status…")
                        : (interfaceLocale === "ja" ? "送信状態を更新" : zh ? "刷新发送状态" : "Refresh send status")}
                    </button>
                  ) : null}
                  <button type="button" className="om-button om-button-quiet" disabled={composeLocked} onClick={() => void handleSaveDraft()}>
                    {savingDraft ? localizedCopy(interfaceLocale, "Saving draft…", "正在保存草稿…", "下書きを保存中…") : localizedCopy(interfaceLocale, "Save draft", "保存草稿", "下書きを保存")}
                  </button>
                  <div className={styles.sendGroup}>
                    <button type="button" className="om-button om-button-primary" disabled={composeLocked} onClick={() => void send()}>
                      {sending ? localizedCopy(interfaceLocale, "Sending…", "正在发送…", "送信中…") : localizedCopy(interfaceLocale, "Send", "发送", "送信")}
                    </button>
                    {sendSafety.enabled ? (
                      <button
                        ref={scheduleButton}
                        type="button"
                        className={`om-button om-button-primary ${styles.scheduleToggle}`}
                        aria-label={scheduleOptionsLabel}
                        title={scheduleLabel}
                        aria-expanded={scheduleOpen}
                        aria-controls={scheduleOpen ? scheduleId : undefined}
                        disabled={composeLocked}
                        onClick={() => setScheduleOpen(open => !open)}
                      >
                        <Clock3 size={16} aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                </div>
                {sendSafety.enabled && !scheduleOpen ? (
                  <p className={`quiet ${styles.undoHint}`}>{interfaceLocale === "ja"
                    ? "送信後10秒以内は取り消せます。"
                    : zh ? "发送后 10 秒内可以撤销。" : "You can undo Send for 10 seconds."}</p>
                ) : null}
              </div>
            </>
          ) : selectedSentMessage ? (
            <SentMessageDetail message={selectedSentMessage} userId={manager.userId} />
          ) : (
            inline ? null : mailboxList
          )}
        </div>
    </>
  );

  if (inline) return (
    <div className="om-inbox-split-layout">
      {inline.view === "drafts" ? (
        <div className="om-inbox-outbound-list">
          <button type="button" className={`om-button om-button-quiet ${styles.history}`} disabled={mode === "compose"} onClick={() => {
            setReviewHistory(value => !value);
          }}>{(interfaceLocale === "ja" ? "後でと履歴" : zh ? "稍后与历史" : "Later & history")}</button>
          {mailboxList}
        </div>
      ) : mailboxList}
      <div className="om-inbox-reading-pane" data-mobile-open={detailOpen ? "true" : "false"}>
        {detailOpen ? detail : <div className="om-inbox-mailbox-placeholder quiet">{localizedCopy(interfaceLocale, "Select a message", "选择一封邮件", "メールを選択")}</div>}
      </div>
    </div>
  );

  if (suggestion) return <dialog ref={suggestionDialog} className={styles.suggestionDialog}
    aria-label={localizedCopy(interfaceLocale, "Suggested email", "建议邮件", "メールの下書き")}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); closeSuggestion(); }}>
    {detail}
  </dialog>;

  if (initialDraft) return (
    <DismissibleDialog
      ref={restoredDraftDialog}
      className={`om-sheet om-compose-sheet ${styles.restoredDraftDialog}`}
      aria-label={localizedCopy(interfaceLocale, "Restored email draft", "已恢复的邮件草稿", "取り消したメールの下書き")}
      onCancel={event => { event.preventDefault(); void closeRestoredDraft(); }}
    >
      {detail}
    </DismissibleDialog>
  );

  return (
    <>
      <div className="om-sheet-overlay" aria-hidden="true" onClick={onClose} />
      <aside className="om-sheet om-compose-sheet" role="dialog" aria-modal="true" aria-label={localizedCopy(interfaceLocale, "Mail compose and mailbox", "写邮件和邮箱", "メール作成とメールボックス")}>
        {detail}
      </aside>
    </>
  );
}

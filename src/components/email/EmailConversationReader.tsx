"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import { useProductTransport } from "@/lib/product-transport/context";
import { ArrowLeftRight, CornerUpLeft, Download, FileText, Forward, MoreHorizontal, Paperclip, Quote, ReplyAll, Unlink } from "lucide-react";
import { useFormatter, useTranslations, useLocale } from "next-intl";
import { ActionMenu } from "@/components/manager-workspace/inbox/action-menu";
import { EmailGraphWorkspace } from "./EmailGraphWorkspace";
import { EmailPlainText } from "./EmailPlainText";
import { conversationBody, displayHtmlWithAttachments } from "@/lib/email-conversation-display";
import { uniqueEmailAttachments, EmailAttachmentGallery, type RenderAttachmentDownload } from "./EmailAttachments";
import { EmailInviteCards } from "./EmailInviteCard";
import { isCalendarAttachment } from "@/lib/email-calendar-invite";
import { conversationMessages, conversationTimeline, conversationParent, conversationRelation, conversationDepth, displayEmailSegments, emailPeople } from "@/lib/email-conversation";
import { conversationFoldCaption } from "@/lib/email-conversation-graph";
import type { EmailConversationMessage, EmailConversationPage, EmailThreadItem } from "@/lib/types";
const ConversationGraph = dynamic(() => import("./EmailConversationGraph"), {
  ssr: false,
});
export type ConversationMessageAction = {
  kind: "reply" | "reply_all" | "forward";
  /** Saved inbound email that the reply or forward targets. */
  message: EmailConversationMessage;
  /** Quoted excerpt to include in a reply that targets the email quoting it. */
  quote?: EmailConversationMessage;
};
const SEEN_STORAGE_PREFIX = "albarque-conversation-seen:";
function readSeen(key: string): number | undefined {
  try {
    const value = Number(window.localStorage.getItem(SEEN_STORAGE_PREFIX + key));
    return Number.isFinite(value) && value > 0 ? value : undefined;
  } catch {
    return undefined;
  }
}
function writeSeen(key: string, value: number) {
  try {
    window.localStorage.setItem(SEEN_STORAGE_PREFIX + key, String(value));
  } catch {
    // Storage can be unavailable in private or restricted contexts.
  }
}
function inboxHref(id: string) {
  const parts = window.location.pathname.split("/").filter(Boolean);
  const localePrefix = parts[0] && parts[0].length <= 5 && parts[0] !== "inbox" ? `/${parts[0]}` : "";
  return `${window.location.origin}${localePrefix}/inbox?message=${encodeURIComponent(id)}`;
}
/** Only saved inbound mail has a server-side source a reply or forward can target. */
export function canRespondToConversationMessage(m: EmailConversationMessage) {
  return m.source === "stored" && m.kind === "inbound";
}
export function EmailConversationReader({
  items,
  conversation: conversationProp,
  selectedMessageId,
  hostMetadata,
  tabsTarget,
  renderAttachmentDownload,
  onMessageAction,
}: {
  items: EmailThreadItem[];
  conversation?: EmailConversationPage;
  selectedMessageId: string;
  tabsTarget?: HTMLElement | null;
  renderAttachmentDownload?: RenderAttachmentDownload;
  onMessageAction?: (action: ConversationMessageAction) => void;
  hostMetadata?: {
    messageId: string;
    fields: readonly ("from" | "to" | "date" | "subject" | "cc" | "bcc")[];
  };
}) {
  const t = useTranslations("emailConversation");
  const format = useFormatter();
  const locale = useLocale();
  const { email } = useProductTransport();
  const [imageView, setImageView] = useState<{ source: string; page: EmailConversationPage }>();
  const [imagesBusy, setImagesBusy] = useState(false);
  const [imageNotice, setImageNotice] = useState<{ source: string; text: string }>();
  const [imageError, setImageError] = useState<{ source: string; text: string }>();
  const currentSummary = useRef<HTMLElement>(null);
  const conversation = imageView?.source === selectedMessageId ? imageView.page : conversationProp;
  const [pages, setPages] = useState<EmailConversationMessage[]>([]);
  const [nextOffset, setNextOffset] = useState<number | undefined>(
    conversation?.nextOffset,
  );
  const [laterOpen, setLaterOpen] = useState(false);
  const [currentOpen, setCurrentOpen] = useState(true);
  const [earlierOpen, setEarlierOpen] = useState(false);
  const [tab, setTab] = useState<"timeline" | "graph">("timeline");
  const [selected, setSelected] = useState(selectedMessageId);
  const [expanded, setExpanded] = useState(new Set([selectedMessageId]));
  const [mobileReading, setMobileReading] = useState(false);
  const [highlighted, setHighlighted] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [separateThreads, setSeparateThreads] = useState(false);
  const [localContentLanguageMode, setContentLanguageMode] = useState<"product" | "source" | "designated">("product");
  const contentLanguageMode = conversation?.contentLanguage?.mode ?? localContentLanguageMode;
  const designatedLanguage = conversation?.contentLanguage?.language;
  const [htmlReady, setHtmlReady] = useState(false);
  // Messages whose invite card is showing; their .ics file leaves the attachment list.
  const [inviteCards, setInviteCards] = useState<ReadonlySet<string>>(() => new Set());
  const onInviteAvailable = useCallback((messageId: string, available: boolean) => {
    setInviteCards(old => {
      if (old.has(messageId) === available) return old;
      const next = new Set(old);
      if (available) next.add(messageId);
      else next.delete(messageId);
      return next;
    });
  }, []);
  useEffect(() => {
    setHtmlReady(true);
    try {
      const saved = window.localStorage.getItem("albarque-content-language-mode");
      if (saved === "product" || saved === "source" || saved === "designated") {
        setContentLanguageMode(saved);
      }
    } catch {
      // Ignore storage access errors in restricted contexts.
    }
  }, []);
  const sourceRef = useRef(selectedMessageId);
  sourceRef.current = selectedMessageId;
  const threadKey =
    conversation?.messages.find((m) => m.id === selectedMessageId)?.threadKey ??
    conversation?.messages.find((m) => m.threadKey)?.threadKey ??
    selectedMessageId;
  // Rows a reader expanded stay expanded while they move between messages of one thread.
  const rememberedExpanded = useRef(new Map<string, Set<string>>());
  const [trimmedOpen, setTrimmedOpen] = useState(new Set<string>());
  const [menuOpen, setMenuOpen] = useState<string>();
  const [copied, setCopied] = useState<string>();
  const [seenBefore, setSeenBefore] = useState<number>();
  useEffect(() => {
    setSeenBefore(readSeen(threadKey));
  }, [threadKey]);
  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !(event.target as Element | null)?.closest?.(".email-conversation-row-menu")) {
        setMenuOpen(undefined);
      }
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [menuOpen]);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(undefined), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const expandedThreadKey = useRef(threadKey);
  useEffect(() => {
    rememberedExpanded.current.set(expandedThreadKey.current, expanded);
  }, [expanded]);
  useEffect(() => {
    setPages([]);
    setLaterOpen(false);
    setCurrentOpen(true);
    setEarlierOpen(false);
    setSeparateThreads(false);
    setNextOffset(conversation?.nextOffset);
    setSelected(selectedMessageId);
    expandedThreadKey.current = threadKey;
    setExpanded(new Set([selectedMessageId, ...(rememberedExpanded.current.get(threadKey) ?? [])]));
    setTrimmedOpen(new Set());
    setMenuOpen(undefined);
    setMobileReading(false);
    setNote("");
    setBusy(false);
    setError("");
  }, [selectedMessageId, conversation, threadKey]);
  const rawAll = useMemo(
    () =>
      conversationMessages([
        ...(conversation?.messages ??
          items.map((m) => ({
            ...m,
            source:
              m.kind === "inbound" ||
              (m.kind === "sent" &&
                ["sent", "delivered", "bounced", "complained"].includes(
                  m.state ?? "",
                ))
                ? ("stored" as const)
                : ("draft" as const),
          }))),
        ...pages,
      ], selectedMessageId, htmlReady),
    [conversation, items, pages, selectedMessageId, htmlReady],
  );
  const relatedThreadCount = useMemo(
    () => new Set(rawAll.filter((m) => m.relatedTopic).map((m) => m.threadKey || m.id)).size,
    [rawAll],
  );
  const all = useMemo(
    () => {
      if (!separateThreads) return rawAll;
      const relatedIds = new Set(rawAll.filter(m => m.relatedTopic && m.id !== selectedMessageId).map(m => m.id));
      return rawAll.flatMap(m => {
        if (relatedIds.has(m.id)) return [];
        if (!m.quotedInId) return [m];
        const visibleHosts = (m.quotedInIds ?? [m.quotedInId]).filter(id => !relatedIds.has(id));
        const quotedInId = visibleHosts.includes(m.quotedInId) ? m.quotedInId : visibleHosts[0];
        return quotedInId ? [{ ...m, quotedInId, quotedInIds: visibleHosts }] : [];
      });
    },
    [rawAll, separateThreads, selectedMessageId],
  );
  const mails = useMemo(() => all.filter((m) => m.source !== "draft"), [all]);
  const timeline = conversationTimeline(all, selectedMessageId);
  const chosen = all.find((m) => m.id === selected) ?? mails.at(-1);
  const date = (m: EmailConversationMessage) => {
    const stamp = Date.parse(m.occurredAt);
    return Number.isFinite(stamp)
      ? new Intl.DateTimeFormat(locale, {
          dateStyle: "medium",
          timeStyle: "short",
        }).format(stamp)
      : m.dateLabel || t("unknownDate");
  };
  const name = (m: EmailConversationMessage) =>
    m.fromLabel || m.fromEmail || t("unknownSender");
  const latestStoredAt = mails.reduce((latest, m) => {
    const stamp = m.source === "stored" ? Date.parse(m.occurredAt) : NaN;
    return Number.isFinite(stamp) && stamp > latest ? stamp : latest;
  }, 0);
  useEffect(() => {
    if (latestStoredAt) writeSeen(threadKey, Math.max(latestStoredAt, readSeen(threadKey) ?? 0));
  }, [threadKey, latestStoredAt]);
  const isNew = (m: EmailConversationMessage) =>
    seenBefore !== undefined && canRespondToConversationMessage(m) &&
    m.id !== selectedMessageId && Date.parse(m.occurredAt) > seenBefore;
  const newEarlier = timeline.earlier.filter(isNew).length;
  const newLater = timeline.later.filter(isNew).length;
  const hostOf = (m: EmailConversationMessage) =>
    m.quotedInId ? all.find((source) => source.id === m.quotedInId) : undefined;
  /**
   * The relation badge already says Reply / Forward / Quoted, so the meta line
   * only adds a label when it carries extra information.
   */
  const label = (m: EmailConversationMessage, withBadge: boolean) => {
    if (m.source === "quoted") {
      const count = m.quotedInIds?.length ?? 0;
      if (count > 1) return t("quotedInMultiple", { count });
      const host = hostOf(m);
      return host ? t("quotedInHost", { sender: name(host) }) : t(m.quotedForward ? "quotedForward" : "quotedOnly");
    }
    if (m.source === "draft") return t("draft");
    if (!m.inReplyTo && !m.references?.length) return m.messageHeaderId ? (withBadge ? "" : t("original")) : t("earliestAvailable");
    if (m.id === mails.filter((m) => m.source === "stored").at(-1)?.id) return t("latestReply");
    return withBadge ? "" : t("reply");
  };
  function rowActions(m: EmailConversationMessage) {
    if (!onMessageAction) return null;
    if (m.source === "quoted") {
      const host = hostOf(m);
      if (!host || !canRespondToConversationMessage(host)) return null;
      return (
        <div className="email-conversation-row-actions" role="group" aria-label={t("messageActions")}>
          <button type="button" className="email-conversation-row-action is-text"
            onClick={() => onMessageAction({ kind: "reply", message: host, quote: m })}>
            <Quote size={14} aria-hidden="true" />
            <span>{t("replyQuoting")}</span>
          </button>
        </div>
      );
    }
    if (!canRespondToConversationMessage(m)) return null;
    const others = new Set([...m.toEmails, ...(m.ccEmails ?? [])].map((v) => v.toLowerCase())).size;
    return (
      <div className="email-conversation-row-actions" role="group" aria-label={t("messageActions")}>
        <button type="button" className="email-conversation-row-action" title={t("replyToMessage")} aria-label={t("replyToMessage")}
          onClick={() => onMessageAction({ kind: "reply", message: m })}>
          <CornerUpLeft size={15} aria-hidden="true" />
        </button>
        {others > 1 ? (
          <button type="button" className="email-conversation-row-action" title={t("replyAllToMessage")} aria-label={t("replyAllToMessage")}
            onClick={() => onMessageAction({ kind: "reply_all", message: m })}>
            <ReplyAll size={15} aria-hidden="true" />
          </button>
        ) : null}
        <button type="button" className="email-conversation-row-action" title={t("forwardMessage")} aria-label={t("forwardMessage")}
          onClick={() => onMessageAction({ kind: "forward", message: m })}>
          <Forward size={15} aria-hidden="true" />
        </button>
        <span className="email-conversation-row-menu">
          <button type="button" className="email-conversation-row-action" title={t("moreMessageActions")} aria-label={t("moreMessageActions")}
            aria-haspopup="menu" aria-expanded={menuOpen === m.id}
            onClick={() => setMenuOpen((current) => (current === m.id ? undefined : m.id))}>
            <MoreHorizontal size={15} aria-hidden="true" />
          </button>
          {menuOpen === m.id ? (
            <span className="email-conversation-row-menu-list" role="menu">
              <a role="menuitem" href={inboxHref(m.id)} onClick={() => setMenuOpen(undefined)}>{t("openAsCurrent")}</a>
              <button type="button" role="menuitem" onClick={() => {
                void navigator.clipboard?.writeText(inboxHref(m.id)).then(() => setCopied(m.id), () => undefined);
                setMenuOpen(undefined);
              }}>{t("copyLink")}</button>
            </span>
          ) : null}
          {copied === m.id ? <span className="email-conversation-row-copied" role="status">{t("linkCopied")}</span> : null}
        </span>
      </div>
    );
  }
  const pick = useCallback((id: string, related: string[] = [], status = "") => {
    setSelected(id);
    setExpanded((old) => new Set([...old, id]));
    setHighlighted(related);
    setNote(status);
    setMobileReading(true);
  }, []);
  async function refreshImageView(source: string, fallback: string, images?: "show") {
    const result = await email.threadPage(source, { offset: 0, images }, { request: fallback, missingMessage: fallback });
    if (!result.conversation) throw new Error(fallback);
    if (sourceRef.current === source) setImageView({ source, page: result.conversation });
  }

  async function showImages(trustSender?: EmailConversationMessage) {
    if (busy || imagesBusy) return;
    setImagesBusy(true);
    setImageError(undefined);
    setImageNotice(undefined);
    const sourceId = selectedMessageId;
    const fallback = t("imagesError");
    try {
      if (trustSender && email.alwaysShowSenderImages) {
        const { sender } = await email.alwaysShowSenderImages(trustSender.id, fallback);
        if (sourceRef.current === sourceId) setImageNotice({ source: sourceId, text: t("imagesTrusted", { sender }) });
      }
      await refreshImageView(sourceId, fallback, trustSender ? undefined : "show");
    } catch {
      if (sourceRef.current === sourceId) setImageError({ source: sourceId, text: fallback });
    } finally {
      setImagesBusy(false);
    }
  }

  async function restoreDefaultImages(sender: string) {
    if (busy || imagesBusy || !email.removeSenderImageException || !conversation) return;
    setImagesBusy(true);
    setImageError(undefined);
    setImageNotice(undefined);
    const sourceId = selectedMessageId;
    let fallback = t("imagesRemoveError");
    try {
      await email.removeSenderImageException(sender, fallback);
      if (sourceRef.current !== sourceId) return;
      currentSummary.current?.focus();
      // Do not reuse rendered images after removal, even if the refresh fails.
      setImageView({
        source: sourceId,
        page: {
          messages: conversation.messages.map(message => {
            if (message.senderImageException === sender) return { ...message, bodyHtml: undefined, senderImageException: undefined };
            return conversation.allowRemoteImages ? { ...message, bodyHtml: undefined } : message;
          }),
          contentLanguage: conversation.contentLanguage,
        },
      });
      setImageNotice({ source: sourceId, text: t("imagesDefaultRestored") });
      fallback = t("imagesRefreshError");
      await refreshImageView(sourceId, fallback);
    } catch {
      if (sourceRef.current === sourceId) setImageError({ source: sourceId, text: fallback });
    } finally {
      setImagesBusy(false);
    }
  }
  async function loadEarlier() {
    if (nextOffset === undefined || busy || imagesBusy) return;
    setBusy(true);
    setError("");
    const sourceId = selectedMessageId;
    try {
      const message = await email.threadPage(sourceId, { offset: nextOffset, ...(conversation?.allowRemoteImages === undefined ? {} : { images: conversation.allowRemoteImages ? "show" as const : "hide" as const }) }, { request: t("loadError"), missingMessage: t("loadError") });
      if (!message.conversation) throw new Error(t("loadError"));
      if (sourceRef.current !== sourceId) return;
      setPages((old) => [...old, ...message.conversation!.messages]);
      setNextOffset(message.conversation.nextOffset);
    } catch (e) {
      if (sourceRef.current === sourceId)
        setError(e instanceof Error ? e.message : t("loadError"));
    } finally {
      if (sourceRef.current === sourceId) setBusy(false);
    }
  }
  function body(m: EmailConversationMessage) {
    // Drafts are not extracted into saved history. Keep their complete composed
    // content, including a forwarded/quoted source, in this single body.
    const content = conversationBody(m.source === "draft" ? { ...m, bodyText: "" } : m, htmlReady);
    if (m.source === "draft") content.text = m.bodyText;
    const attachments = uniqueEmailAttachments(m.attachments ?? []).filter(a => {
      // Inline resources already visible in this body do not need another card.
      const representedHtml = m.bodyHtml || content.html;
      if (!representedHtml) return true;
      const srcs = Array.from(representedHtml.matchAll(/<img\b[^>]*\bsrc=["']([^"']+)["']/gi), match => match[1]);
      return !srcs.some(src => {
        if (a.contentId && src.toLowerCase() === `cid:${a.contentId.replace(/^<|>$/g, "")}`.toLowerCase()) return true;
        try { return new URL(src, "https://email.invalid").pathname === `/api/email/messages/${m.id}/attachments/${a.id}`; }
        catch { return false; }
      });
    });
    const images = m.source === "stored" ? attachments.filter(a => a.downloadUrl && /^(image\/(avif|gif|jpeg|png|webp))$/i.test(a.contentType.split(";")[0].trim())) : [];
    const files = attachments.filter(a => !images.includes(a));
    const calendarFiles = m.source === "stored" ? files.filter(isCalendarAttachment) : [];
    const inviteCardShown = calendarFiles.length > 0 && inviteCards.has(m.id);
    const listedFiles = inviteCardShown ? files.filter(a => !calendarFiles.includes(a)) : files;
    const listedCount = attachments.length - (inviteCardShown ? calendarFiles.length : 0);
    const displayed = m.source === "stored" && content.html && attachments.length && htmlReady
      ? displayHtmlWithAttachments(content.html, files.flatMap(a => a.downloadUrl ? [a.downloadUrl] : []))
      : { html: content.html };
    const text = content.html ? "" : content.text.trim();
    // Quoted history removed from a saved email stays one click away, so a bad split is visible.
    const hasTrimmed = m.source === "stored" && content.quotes.length > 0;
    const showTrimmed = hasTrimmed && trimmedOpen.has(m.id);
    if (!displayed.html && !text && !attachments.length && !hasTrimmed) return null;
    const trimmedToggle = hasTrimmed ? (
      <button type="button" className="email-conversation-trimmed-toggle" aria-expanded={showTrimmed}
        onClick={() => setTrimmedOpen((old) => {
          const next = new Set(old);
          if (next.has(m.id)) next.delete(m.id);
          else next.add(m.id);
          return next;
        })}>
        <span aria-hidden="true">•••</span> {t(showTrimmed ? "hideTrimmed" : "showTrimmed")}
      </button>
    ) : null;
    const imagesNotice = m.source === "stored" && m.hasBlockedRemoteImages ? (
      <div className="email-conversation-images-notice" role="note">
        <span>{t("imagesHidden")}</span>
        <button type="button" disabled={imagesBusy || busy} onClick={() => void showImages()}>{t("showImages")}</button>
        {email.alwaysShowSenderImages && m.kind === "inbound" && m.fromEmail && !m.senderImageException ? (
          <button type="button" disabled={imagesBusy || busy} onClick={() => void showImages(m)}>{t("alwaysShowImages", { sender: m.fromEmail })}</button>
        ) : null}
      </div>
    ) : null;
    return (
      <div className="email-conversation-body">
        {imagesNotice}
        {calendarFiles.length ? <EmailInviteCards messageId={m.id} onAvailableChange={onInviteAvailable} /> : null}
        {listedCount ? (
          <section className="email-conversation-attachment-block" aria-label={t("attachments")}>
            <div className="email-conversation-attachment-title">
              <strong>{t("attachments")}</strong>
              <span>{listedCount}</span>
            </div>
            {listedFiles.length ? (
              <ul className="email-conversation-attachments" role="list">
                {listedFiles.map(a => <li key={a.id}>
                  {!a.downloadUrl || renderAttachmentDownload ? (
                    <div className="email-conversation-attachment-row">
                      <FileText size={16} aria-hidden="true" />
                      <span>{a.downloadUrl && renderAttachmentDownload
                        ? renderAttachmentDownload(m.id, a)
                        : a.filename}</span>
                    </div>
                  ) : (
                    <a className="email-conversation-attachment-row" href={a.downloadUrl} download={a.filename}>
                      <FileText size={16} aria-hidden="true" />
                      <span>{a.filename}</span>
                      <Download size={16} aria-hidden="true" />
                    </a>
                  )}
                </li>)}
              </ul>
            ) : null}
            {images.length ? <EmailAttachmentGallery messageId={m.id} attachments={images} renderAttachmentDownload={renderAttachmentDownload} /> : null}
          </section>
        ) : null}
        {/* Reviewed: the HTML comes from sanitizeEmailHtmlBody on the server. */}
        {/* nosemgrep: albarque-unsanitised-html, react-dangerouslysetinnerhtml */}
        {displayed.html ? (
          <div className="om-email-thread-html" dangerouslySetInnerHTML={{ __html: displayed.html }} />
        ) : text ? <EmailPlainText text={content.text} /> : null}
        {trimmedToggle}
        {/* Trimmed history opens below the toggle, so the toggle stays where it was clicked. */}
        {showTrimmed ? (
          <div className="email-conversation-trimmed">
            {/* Reviewed: the HTML comes from sanitizeEmailHtmlBody on the server. */}
            {/* nosemgrep: albarque-unsanitised-html, react-dangerouslysetinnerhtml */}
            {content.historyHtml ? (
              <div className="om-email-thread-html" dangerouslySetInnerHTML={{ __html: content.historyHtml }} />
            ) : content.quotes.map((q, i) => (
              <div key={q.id ?? i} className="email-conversation-trimmed-part">
                {q.headerText ? <EmailPlainText className="email-conversation-trimmed-header" text={q.headerText} /> : null}
                {q.bodyHtml
                  // Reviewed: the HTML comes from sanitizeEmailHtmlBody on the server.
                  // nosemgrep: albarque-unsanitised-html
                  ? <div className="om-email-thread-html" dangerouslySetInnerHTML={{ __html: q.bodyHtml }} />
                  : <EmailPlainText text={q.bodyText} />}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    );
  }

  function message(m: EmailConversationMessage, open = true, anchor = false) {
    const hosted = new Set(hostMetadata?.messageId === m.id ? hostMetadata.fields : []);
    const fixed = anchor || (tab === "graph" && hosted.size > 0);
    const Heading = fixed ? "div" : "button";
    const showHeading = !hosted.has("from") || !hosted.has("date") || (!hosted.has("subject") && !!m.subject);
    const subject = !hosted.has("subject") && (anchor || m.subject !== timeline.anchor?.subject || (tab === "graph" && !hostMetadata?.fields.includes("subject"))) ? m.subject : "";
    const people = (values: string[]) => emailPeople(values).map(p => p.label === p.email ? p.email : `${p.label} <${p.email}>`).join(", ");
    const stamp = Date.parse(m.occurredAt);
    const parent = conversationParent(m, all);
    const relation = conversationRelation(m, all);
    const depth = anchor ? 0 : conversationDepth(m, all);
    const foldSummary = !open
      ? conversationFoldCaption(m, { locale, languageMode: contentLanguageMode, designatedLanguage })
      : undefined;
    const showBadge = !anchor && m.source !== "draft";
    const metaLabel = label(m, showBadge);
    const fresh = !anchor && isNew(m);
    const toList = emailPeople(m.toEmails);
    const recipientSummary = !open && toList.length
      ? ` → ${toList[0].label || toList[0].email}${toList.length > 1 ? ` +${toList.length - 1}` : ""}`
      : "";
    const badgeKind = m.source === "quoted" ? "quoted" : relation;
    const relationBadgeText =
      m.source === "quoted"
        ? t(m.quotedForward ? "quotedForward" : "quotedOnly")
        : relation === "forward"
          ? `↪ ${t("forward")}`
          : relation === "topic"
            ? `⇄ ${t("relatedThread")}`
            : relation === "reply"
              ? `↩ ${t("reply")}`
              : t("original");
    const missing =
      m.source === "stored" && (m.inReplyTo || m.references?.length) && !parent;
    const hasAddresses = (!hosted.has("to") && m.toEmails.length > 0) || (!hosted.has("cc") && !!m.ccEmails?.length) || (!hosted.has("bcc") && !!m.bccEmails?.length);
    const renderedBody = open ? body(m) : null;
    if (!showHeading && !hasAddresses && !missing && !renderedBody) return null;
    return (
      <article
        key={m.id}
        data-message-id={m.id}
        data-source={m.source}
        data-relation={relation}
        data-depth={depth}
        data-new={fresh ? "true" : undefined}
        className={`email-conversation-message ${anchor ? "is-anchor" : ""} ${m.source === "quoted" ? "is-quoted" : ""} ${(tab === "timeline" ? anchor : selected === m.id) ? "is-selected" : ""} ${highlighted.includes(m.id) ? "is-related" : ""}`}
      >
        {!anchor ? rowActions(m) : null}
        {showHeading ? <Heading
          className="email-conversation-message-heading"
          {...(!fixed ? {
            type: "button" as const,
            "aria-expanded": open,
            onClick: () => {
              // Expanding context never changes the clicked source/reply target.
              setExpanded((old) => {
                const n = new Set(old);
                if (n.has(m.id)) n.delete(m.id);
                else n.add(m.id);
                return n;
              });
            },
          } : {})}
        >
          {!hosted.has("from") ? <span className="email-conversation-avatar" aria-hidden="true">{m.source === "quoted" ? <Quote size={13} /> : name(m).slice(0, 1).toUpperCase()}</span> : null}
          <span>
            {!hosted.has("from") ? (
              <span className="email-conversation-heading-top">
                {showBadge ? (
                  <span className={`email-conversation-relation-badge is-${badgeKind}`}>
                    {relationBadgeText}
                  </span>
                ) : null}
                <strong>{name(m)}</strong>
                {recipientSummary ? (
                  <span className="email-conversation-recipient-route">{recipientSummary}</span>
                ) : null}
                {m.fromEmail && name(m) !== m.fromEmail ? <span className="email-conversation-sender-address">{m.fromEmail}</span> : null}
                {!open && m.attachments?.length ? (
                  <Paperclip className="email-conversation-attachment-flag" size={13} aria-label={t("hasAttachments")} role="img" />
                ) : null}
                {fresh ? <span className="email-conversation-new-flag">{t("newMessage")}</span> : null}
              </span>
            ) : null}
            {!hosted.has("date") ? <small>
              {metaLabel ? `${metaLabel} · ` : ""}{Number.isFinite(stamp) ? (
                <time
                  dateTime={m.occurredAt}
                  title={new Intl.DateTimeFormat(locale, {
                    dateStyle: "full", timeStyle: "long",
                  }).format(stamp)}
                >{date(m)}</time>
              ) : (
                <span>{date(m)}{m.dateLabel ? ` · ${t("unknownTimezone")}` : ""}</span>
              )}
            </small> : null}
            {subject ? <span className="email-conversation-subject">{subject}</span> : null}
            {!open ? (
              foldSummary ? (
                <span className={`email-conversation-summary ${foldSummary.summary ? "" : "is-preview"}`}>
                  {foldSummary.summary ? <><span className="email-conversation-summary-label">{t("savedSummary")}:</span>{" "}</> : null}
                  {foldSummary.text}
                </span>
              ) : (
                <span className="email-conversation-preview">
                  {displayEmailSegments(m.bodyText)[0]
                    ?.bodyText.replace(/\s+/g, " ")
                    .slice(0, 120)}
                </span>
              )
            ) : null}
          </span>
          {!fixed ? <span aria-hidden="true">{open ? "−" : "+"}</span> : null}
        </Heading> : null}
        {open ? (
          <>
            {hasAddresses ? (
              <dl className="email-conversation-addresses">
                {!hosted.has("to") && m.toEmails.length ? <div><dt>{t("to")}</dt><dd>{people(m.toEmails)}</dd></div> : null}
                {!hosted.has("cc") && m.ccEmails?.length ? <div><dt>Cc</dt><dd>{people(m.ccEmails)}</dd></div> : null}
                {!hosted.has("bcc") && m.bccEmails?.length ? <div><dt>Bcc</dt><dd>{people(m.bccEmails)}</dd></div> : null}
              </dl>
            ) : null}
            {m.source === "quoted" ? all.filter(source =>
              (m.quotedInIds ?? [m.quotedInId]).includes(source.id),
            ).map(source => (
              <p className="email-conversation-notice" key={source.id}>{t("quotedSource", { sender: name(source), date: date(source) })}</p>
            )) : null}
            {missing ? (
              <p className="email-conversation-notice">{t("missingParent")}</p>
            ) : null}
            {renderedBody}
          </>
        ) : null}
      </article>
    );
  }
  const views = (
    <div className="email-conversation-views">
      {relatedThreadCount > 0 ? (
        <ActionMenu
          className="email-conversation-topic-menu"
          viewportAnchor="start"
          label={separateThreads ? t("separatedThreadsLabel") : t("relatedThreadsLabel", { count: relatedThreadCount })}
          icon={separateThreads ? <Unlink size={14} aria-hidden="true" /> : (
            <>
              <ArrowLeftRight size={14} aria-hidden="true" />
              <span className="email-conversation-topic-count" aria-hidden="true">
                {format.number(relatedThreadCount)}
              </span>
            </>
          )}
          leadingGroup={{
            label: separateThreads ? t("separatedTopicNotice") : t("sharedTopicNotice", { count: relatedThreadCount }),
            items: [{
              key: "toggle-related-threads",
              label: separateThreads ? t("relinkThread") : t("separateThread"),
              className: "om-button om-button-secondary",
              onSelect: () => setSeparateThreads((prev) => !prev),
              restoreFocusOnSelect: true,
            }],
          }}
          items={[]}
        />
      ) : null}
      <div
        role="tablist"
        aria-label={t("views")}
        className="email-conversation-tabs"
      >
        <button
          role="tab"
          aria-selected={tab === "timeline"}
          onClick={() => {
            setTab("timeline");
            setMobileReading(false);
          }}
        >
          {t("timeline")}
        </button>
        <button
          role="tab"
          aria-selected={tab === "graph"}
          onClick={() => {
            setTab("graph");
            setMobileReading(false);
          }}
        >
          {t("graph")}
        </button>
      </div>
    </div>
  );
  function expandControls(list: EmailConversationMessage[]) {
    if (list.length < 2) return null;
    const ids = list.map((m) => m.id);
    return (
      <div className="email-conversation-expand-controls">
        <button type="button" onClick={() => setExpanded((old) => new Set([...old, ...ids]))}>{t("expandAll")}</button>
        <button type="button" onClick={() => setExpanded((old) => new Set([...old].filter((id) => !ids.includes(id))))}>{t("collapseAll")}</button>
      </div>
    );
  }
  const currentMessage = tab === "timeline" && timeline.anchor
    ? message(timeline.anchor, true, true)
    : null;
  const senderImageException = timeline.anchor?.senderImageException;
  return (
    <section
      className={`email-conversation-reader ${tab === "graph" ? "is-graph" : ""} ${mobileReading ? "is-reading" : ""}`}
      aria-label={t("reader")}
    >
      {tabsTarget ? createPortal(views, tabsTarget) : views}
      {tab === "timeline" && error ? <p role="alert">{error}</p> : null}
      {tab === "timeline" && imageError?.source === selectedMessageId ? <p role="alert">{imageError.text}</p> : null}
      {tab === "timeline" && imageNotice?.source === selectedMessageId ? <p role="status" className="email-conversation-images-notice">{imageNotice.text}</p> : null}
      {tab === "timeline" && conversation?.truncated ? <p className="email-conversation-notice">{t("partialHistory")}</p> : null}
      {tab === "timeline" ? (
        <div className="email-conversation-timeline" role="tabpanel">
          {timeline.later.length ? (
            <details className="email-conversation-disclosure email-conversation-later" open={laterOpen}
              onToggle={(event) => setLaterOpen(event.currentTarget.open)}>
              <summary>
                {t("laterMessages", { count: timeline.later.length })} · {t("latestMessageDate", { date: date(timeline.later[0]) })}
                {newLater ? <span className="email-conversation-new-count">{t("newSinceVisit", { count: newLater })}</span> : null}
              </summary>
              {laterOpen ? <>{expandControls(timeline.later)}{timeline.later.map((m) => message(m, expanded.has(m.id)))}</> : null}
            </details>
          ) : null}
          {currentMessage ? (
            <div className="email-conversation-current-wrap">
              <details className="email-conversation-disclosure email-conversation-current" open={currentOpen}
                onToggle={(event) => setCurrentOpen(event.currentTarget.open)}>
                <summary ref={currentSummary}>{t("currentMessage")}</summary>
                {currentMessage}
              </details>
              {senderImageException && email.removeSenderImageException ? (
                <details key={senderImageException} className="email-conversation-image-menu">
                  <summary className="om-button om-button-secondary">
                    {t("imagePrivacy")} <span aria-hidden="true">▾</span>
                  </summary>
                  <div className="email-conversation-row-menu-list">
                    <button type="button" disabled={busy || imagesBusy} onClick={() => void restoreDefaultImages(senderImageException)}>
                      {t("useDefaultImages")}
                    </button>
                  </div>
                </details>
              ) : null}
            </div>
          ) : null}
          {timeline.earlier.length ? (
            <details className="email-conversation-disclosure email-conversation-earlier" open={earlierOpen}
              onToggle={(event) => setEarlierOpen(event.currentTarget.open)}>
              <summary>
                {t("earlierMessages", { count: timeline.earlier.length })}
                {newEarlier ? <span className="email-conversation-new-count">{t("newSinceVisit", { count: newEarlier })}</span> : null}
              </summary>
              {expandControls(timeline.earlier)}
              {timeline.earlier.map((m) => message(m, expanded.has(m.id)))}
            </details>
          ) : null}
          {nextOffset !== undefined ? (
            <button className="om-button om-button-secondary" type="button" disabled={busy || imagesBusy} onClick={() => void loadEarlier()}>
              {busy ? t("loading") : t("loadEarlier")}
            </button>
          ) : null}
          {timeline.undated.length ? (
            <section aria-label={t("unplacedMessages")}>
              <h3 className="email-conversation-section-title">{t("unplacedMessages")}</h3>
              {timeline.undated.map((m) => message(m, expanded.has(m.id)))}
            </section>
          ) : null}
          {timeline.drafts.length ? (
            <section aria-label={t("draft")}>
              <h3 className="email-conversation-section-title">{t("draft")}</h3>
              {timeline.drafts.map((m) => message(m, expanded.has(m.id)))}
            </section>
          ) : null}
        </div>
      ) : (
        <EmailGraphWorkspace sourceId={selectedMessageId} reading={mobileReading}>
          {(openFullScreen, fullScreen) => (
            <>
              {nextOffset !== undefined ? (
                <button className="om-button om-button-secondary" type="button"
                  disabled={busy} onClick={() => void loadEarlier()}>
                  {busy ? t("loading") : t("loadEarlier")}
                </button>
              ) : null}
              {error ? <p role="alert">{error}</p> : null}
              {conversation?.truncated ? (
                <p className="email-conversation-notice">{t("partialHistory")}</p>
              ) : null}
              <div className="email-conversation-graph-layout" role="tabpanel">
                <div className="email-conversation-graph-pane">
                  <ConversationGraph key={selectedMessageId} languageMode={contentLanguageMode} designatedLanguage={designatedLanguage} messages={mails.filter(m => m.source !== "quoted" || m.quotedForward)}
                    opened={selectedMessageId} fullScreen={fullScreen}
                    onFullScreen={openFullScreen} selected={selected}
                    highlighted={highlighted} onSelect={pick} />
                </div>
                <div className="email-conversation-selected">
                  <button className="om-button om-button-secondary email-conversation-back"
                    type="button" onClick={() => setMobileReading(false)}>
                    {t("backToGraph")}
                  </button>
                  {note ? <p className="email-conversation-notice">{note}</p> : null}
                  {chosen ? message(chosen, expanded.has(chosen.id)) : null}
                </div>
              </div>
            </>
          )}
        </EmailGraphWorkspace>
      )}
    </section>
  );
}

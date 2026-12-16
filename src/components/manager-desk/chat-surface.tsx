"use client";
import { useClock, useInputsChanged } from "@/lib/use-render-inputs";
import { onManagerComposerKeyDown } from "@/lib/manager-composer-keyboard";
import Link from "next/link";
import { ChatSavedContext } from "../manager-workspace/ChatSavedContext";
import { ChatPendingEmailSendCard } from "./ChatPendingEmailSendCard";
import "./manager-chat.css";
import { chatMessageKey } from "@/lib/manager-chat-messages";
import { managerChatStarters } from "@/lib/manager-chat-starters";
import { localizedCopy } from "@/lib/preferences";
import { CalendarDays, ArrowDown, Check, LoaderCircle, MessageSquareText, Pencil, RotateCcw, Send } from "lucide-react";
import React, { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ChatEmailMessage } from "../manager-workspace/ChatEmailMessage";
import { EmailPreviewLink } from "../manager-workspace/EmailPreviewLink";
import { BriefingReport } from "@/components/manager-workspace/BriefingReport";
import { RoutineBriefingThread, orderedBriefingMessages } from "@/components/manager-workspace/RoutineBriefingThread";
import { useMessageReplyMenu } from "../manager-workspace/useMessageReplyMenu";
import { UpdatesMessageBody } from "@/components/manager-workspace/UpdatesMessageBody";
import { OnboardingChecklist, SetupGuideButton } from "@/components/onboarding-checklist";
import { PageHelp } from "@/components/primitives/PageHelp";
import type { AgentSession, CanonicalMemoryEntry, ChatMessage, OnboardingTodoItem } from "@/lib/types";
export function ChatSurface({
  assistantName,
  modernChat = false,
  welcome = false,
  ownerId,
  busy,
  composerAccessory,
  messageAccessory,
  renderMessage,
  routineBriefing,
  onReplyMessage,
  composerFocusKey,
  conversationTitle,
  continuousChatSession,
  headerLeading,
  headerActions,
  inPageHeader = false,
  headerTitle,
  afterHeader,
  threadLeading,
  panelId,
  panelLabelledBy,
  autoScrollToLatest = true,
  messagePrefix,
  input,
  memoryEntries = [],
  messages,
  onboardingChecklistCollapsed,
  onboardingTodos,
  onAsk,
  onChecklistCollapse,
  onChecklistItemClick,
  onChecklistReopen,
  onShowConnections,
  onInput,
  onInlineMessageAction,
  onInlineMemoryAction,
  onInlineProposalAction,
  onRotateChatSession,
  showSetupGuideButtonGlow,
  status,
  activity,
}: {
  assistantName: string;
  modernChat?: boolean;
  welcome?: boolean;
  ownerId?: string;
  busy: boolean;
  composerAccessory?: React.ReactNode;
  messageAccessory?: (message: ChatMessage) => React.ReactNode;
  renderMessage?: (message: ChatMessage) => React.ReactNode;
  routineBriefing?: { id: string; timeZone: string };
  onReplyMessage?: (message: ChatMessage) => void;
  composerFocusKey?: number;
  conversationTitle?: string;
  continuousChatSession?: AgentSession;
  headerLeading?: React.ReactNode;
  headerActions?: React.ReactNode;
  /** The page already shows the assistant's name, subtitle and help in its own header bar. */
  inPageHeader?: boolean;
  headerTitle?: React.ReactNode;
  afterHeader?: React.ReactNode;
  threadLeading?: React.ReactNode;
  panelId?: string;
  panelLabelledBy?: string;
  autoScrollToLatest?: boolean;
  messagePrefix?: (message: ChatMessage) => React.ReactNode;
  input: string;
  memoryEntries?: CanonicalMemoryEntry[];
  messages: ChatMessage[];
  onboardingChecklistCollapsed: boolean;
  onboardingTodos: OnboardingTodoItem[];
  onAsk: (event: FormEvent<HTMLFormElement>) => void;
  onChecklistCollapse: () => void;
  onChecklistItemClick: (item: OnboardingTodoItem) => void;
  onChecklistReopen: () => void;
  onShowConnections?: () => void;
  onInput: (value: string) => void;
  onInlineMessageAction: (message: ChatMessage) => void;
  onInlineMemoryAction?: (
    entryId: string,
    patch: Partial<
      Pick<CanonicalMemoryEntry, "bodyMd" | "topicTitle" | "status">
    >,
  ) => void | Promise<void>;
  onInlineProposalAction?: (
    messageId: string,
    action: "approve" | "reject",
    edits?: Partial<{ name: string; description: string; routingInstructions: string }>,
  ) => void;
  onRotateChatSession?: () => void | Promise<void>;
  showSetupGuideButtonGlow: boolean;
  status?: string;
  activity?: string;
}) {
  const locale = useLocale();
  const showWelcome = modernChat && welcome && !messages.length && !busy && !routineBriefing;
  const tChat = useTranslations("chat.header");
  const tComposer = useTranslations("chat.composer");
  const composerRef = useRef<HTMLInputElement | HTMLTextAreaElement>(null);
  useEffect(() => { if (composerFocusKey) composerRef.current?.focus(); }, [composerFocusKey]);
  function reviseDraft(message: ChatMessage, prompt: string) {
    onReplyMessage?.(message);
    onInput(input.trim() ? `${input.trimEnd()} ${prompt}` : prompt);
    composerRef.current?.focus();
  }
  const threadRef = useRef<HTMLDivElement>(null);
  const lastMessageIdRef = useRef<string | null>(null);
  const sentTurnRef = useRef<string | undefined>(undefined);
  const [stuck, setStuck] = useState(false);
  const [reminderDismissed, setReminderDismissed] = useState(false);
  const latestBriefingId = routineBriefing ? orderedBriefingMessages(messages)[0]?.id : undefined;
  const lastBriefingTarget = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!routineBriefing) { lastBriefingTarget.current = undefined; return; }
    if (!latestBriefingId) return;
    const key = `${routineBriefing.id}:${latestBriefingId}`;
    if (lastBriefingTarget.current === key) return;
    const thread = threadRef.current;
    const target = thread?.querySelector<HTMLElement>("[data-latest-briefing]");
    if (!thread || !target) return;
    lastBriefingTarget.current = key;
    const top = target.getBoundingClientRect().top - thread.getBoundingClientRect().top + thread.scrollTop;
    if (typeof thread.scrollTo === "function") thread.scrollTo({ top, behavior: "instant" });
    else thread.scrollTop = top;
  }, [routineBriefing, latestBriefingId]);

  const now = useClock(60_000, Boolean(continuousChatSession?.lastRotatedAt));
  const shouldShowReminder = useMemo(() => {
    if (
      !continuousChatSession?.lastRotatedAt &&
      !continuousChatSession?.messageCount
    )
      return false;
    const oneMonth = 1000 * 60 * 60 * 24 * 30;
    if (continuousChatSession.lastRotatedAt) {
      const age =
        now - new Date(continuousChatSession.lastRotatedAt).getTime();
      if (age > oneMonth) return true;
    }
    if ((continuousChatSession.messageCount ?? 0) > 1000) return true;
    return false;
  }, [
    now,
    continuousChatSession?.lastRotatedAt,
    continuousChatSession?.messageCount,
  ]);

  // Auto-scroll to bottom when new messages arrive (only if user is already at the bottom)
  useEffect(() => {
    if (routineBriefing || !autoScrollToLatest) return;
    const el = threadRef.current;
    if (!el) return;
    const lastMessage = messages[messages.length - 1];
    if (!lastMessage) return;
    const lastKey = chatMessageKey(lastMessage);
    let newSentTurn = false;
    if (modernChat) {
      const pendingTurn = [...messages].reverse().find(message => message.role === "user" && message.id.startsWith("pending-"));
      if (pendingTurn) {
        const turnKey = chatMessageKey(pendingTurn);
        newSentTurn = sentTurnRef.current !== turnKey;
        sentTurnRef.current = turnKey;
      }
    }
    if (lastKey === lastMessageIdRef.current) return;
    lastMessageIdRef.current = lastKey;
    // Keep the submitted turn anchored while its response grows below it.
    if (modernChat && sentTurnRef.current && lastMessage.role !== "user") return;
    if (stuck && !newSentTurn) return;
    if (typeof el.scrollTo === "function") {
      el.scrollTo({ top: el.scrollHeight, behavior: modernChat ? "instant" : "smooth" });
    } else {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, stuck, routineBriefing, autoScrollToLatest, modernChat]);

  // Track whether the user has scrolled up (so we can pause auto-scroll and show jump button)
  if (useInputsChanged(showWelcome) && showWelcome) setStuck(false);
  useEffect(() => {
    const el = threadRef.current;
    if (!el) return;
    if (showWelcome) {
      el.scrollTo?.({ top: 0, behavior: "instant" });
      return;
    }
    const handleScroll = () => {
      const distanceFromBottom =
        el.scrollHeight - el.scrollTop - el.clientHeight;
      setStuck(distanceFromBottom > 100);
    };
    handleScroll();
    el.addEventListener("scroll", handleScroll, { passive: true });
    return () => el.removeEventListener("scroll", handleScroll);
  }, [showWelcome]);

  return (
    <div
      className={`chat-surface${modernChat ? " manager-chat-modern" : ""}${routineBriefing ? " manager-routine-surface" : ""}`}
      data-empty={messages.length === 0 ? "true" : undefined}
    >
      <header className="chat-header">
        {headerLeading}
        <div>
          {headerTitle ?? (inPageHeader
            ? <h2 className="chat-header-title">{conversationTitle ?? (modernChat ? localizedCopy(locale, "New chat", "新对话", "新しいチャット") : tChat("talkTo", { name: assistantName }))}</h2>
            : <h1 className="chat-header-title">{conversationTitle ?? (modernChat ? assistantName : tChat("talkTo", { name: assistantName }))}</h1>)}
          {modernChat && !headerTitle && !inPageHeader ? <p className="manager-chat-subtitle">{localizedCopy(locale, "Your AI assistant", "你的 AI 助手", "あなたのAIアシスタント")}</p> : null}
        </div>
        <div className="chat-header-actions">
          {headerActions}
          {inPageHeader ? null : <PageHelp />}
          <SetupGuideButton
            onClick={onChecklistReopen}
            showGlow={showSetupGuideButtonGlow}
          />
        </div>
      </header>
      {afterHeader}

      {shouldShowReminder && !reminderDismissed ? (
        <div className="reminder-banner" role="status">
          <div>
            <strong>{localizedCopy(locale, "Your chat has grown long.", "这段对话已经很长了。", "チャットが長くなりました。")}</strong>
            <p>
              {localizedCopy(locale, "Compaction keeps important context safe. Start fresh if this thread feels stale.", "压缩会保留重要的上下文。如果对话显得过时，可以重新开始。", "要約で大切な文脈は保たれます。話がかみ合わなくなったら新しく始めてください。")}
            </p>
          </div>
          <div className="mutation-actions">
            {onRotateChatSession ? (
              <button
                className="approve-action"
                disabled={busy}
                onClick={onRotateChatSession}
                type="button"
              >
                <RotateCcw size={14} aria-hidden />
                {localizedCopy(locale, "Start new session", "开始新对话", "新しいセッションを開始")}
              </button>
            ) : null}
            <button
              className="reject-action"
              onClick={() => setReminderDismissed(true)}
              type="button"
            >
              {localizedCopy(locale, "Dismiss", "关闭", "閉じる")}
            </button>
          </div>
        </div>
      ) : null}

      {onboardingChecklistCollapsed ? null : (
        <OnboardingChecklist
          items={onboardingTodos}
          collapsed={onboardingChecklistCollapsed}
          onCollapse={onChecklistCollapse}
          onItemClick={onChecklistItemClick}
          onShowConnections={onShowConnections}
        />
      )}

      <div className="chat-thread" ref={threadRef} id={panelId} role={panelId ? "tabpanel" : undefined} aria-labelledby={panelLabelledBy}>
        {threadLeading}
        {showWelcome ? <section className="manager-chat-welcome" aria-labelledby="manager-chat-greeting">
          <span className="manager-chat-avatar" aria-hidden="true">{Array.from(assistantName.trim())[0]?.toLocaleUpperCase(locale)}</span>
          <h2 id="manager-chat-greeting">{localizedCopy(locale, `Hi, I’m ${assistantName}.`, `你好，我是${assistantName}。`, `こんにちは、${assistantName}です。`)}</h2>
          <p className="manager-chat-question">{localizedCopy(locale, "What would you like to work on?", "今天想一起处理什么？", "何から取り組みましょうか？")}</p>
          <p className="manager-chat-intro">{localizedCopy(locale, "Review your schedule, or tell me what you’d like help with.", "可以先查看日程，或告诉我你需要什么帮助。", "予定を確認したり、相談したいことを教えてください。")}</p>
          <div className="manager-chat-starters">
            {managerChatStarters(locale).map(starter => <button key={starter.id} type="button" disabled={busy || Boolean(input.trim())}
              onClick={() => { onInput(starter.prompt); composerRef.current?.focus(); }}>
              <CalendarDays size={18} aria-hidden="true" />{starter.label}
            </button>)}
          </div>
        </section> : null}
        {routineBriefing ? <RoutineBriefingThread key={routineBriefing.id} messages={messages} timeZone={routineBriefing.timeZone} renderMessage={message => <>{renderMessage?.(message) ?? <ChatBubble ownerId={ownerId} assistantName={assistantName} busy={busy} memoryEntries={memoryEntries.filter(entry => message.memoryEntryIds?.includes(entry.id))} message={message} briefingTimeZone={routineBriefing.timeZone} onReply={!message.id.startsWith("pending-") && message.id !== "generating-briefing" ? onReplyMessage : undefined} onDraftRevision={reviseDraft} onInlineAction={onInlineMessageAction} onInlineMemoryAction={onInlineMemoryAction} onInlineProposalAction={onInlineProposalAction} />}{messageAccessory?.(message)}</>} /> : messages.map((message) => (
          <React.Fragment key={chatMessageKey(message)}>{messagePrefix?.(message)}{renderMessage?.(message) ?? <ChatBubble
            ownerId={ownerId} assistantName={assistantName}
            busy={busy}
            key={chatMessageKey(message)}
            memoryEntries={memoryEntries.filter((entry) =>
              message.memoryEntryIds?.includes(entry.id),
            )}
            message={message}
            onReply={!message.id.startsWith("pending-") && message.id !== "generating-briefing" ? onReplyMessage : undefined}
            onDraftRevision={reviseDraft} onInlineAction={onInlineMessageAction}
            onInlineMemoryAction={onInlineMemoryAction}
            onInlineProposalAction={onInlineProposalAction}
          />}{messageAccessory?.(message)}</React.Fragment>
        ))}
        <div className="chat-activity" role="status">
          {activity ? <><LoaderCircle className="chat-activity-spinner" size={15} aria-hidden="true" />{activity}</> : null}
        </div>
        {autoScrollToLatest && stuck && !routineBriefing && !showWelcome ? (
          <button
            className="jump-to-latest"
            onClick={() => {
              const el = threadRef.current;
              if (!el) return;
              if (typeof el.scrollTo === "function") {
                el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
              } else {
                el.scrollTop = el.scrollHeight;
              }
              setStuck(false);
            }}
            type="button"
          >
            <ArrowDown size={14} aria-hidden />
            Jump to latest
          </button>
        ) : null}
      </div>

      {status ? <p className="agent-status">{status}</p> : null}

      {composerAccessory}

      <form className="composer" onSubmit={onAsk}>
        {modernChat ? <textarea
          ref={node => { composerRef.current = node; }}
          rows={2}
          aria-label={tComposer("label")}
          disabled={busy}
          onChange={event => onInput(event.target.value)}
          onKeyDown={onManagerComposerKeyDown}
          placeholder={localizedCopy(locale, "What would you like to get done?", "想一起完成什么？", "何を進めたいですか？")}
          value={input}
        /> : <><MessageSquareText size={19} aria-hidden /><input onKeyDown={onManagerComposerKeyDown}
          ref={node => { composerRef.current = node; }}
          aria-label={tComposer("label")}
          disabled={busy}
          onChange={event => onInput(event.target.value)}
          placeholder={tComposer("placeholder")}
          value={input}
        /></>}
        <button aria-label={tComposer("send")} disabled={busy || !input.trim()} type="submit">
          <Send size={18} aria-hidden />
        </button>
      </form>
      {modernChat ? <p className="manager-chat-composer-hint">{localizedCopy(locale, "Ctrl + Enter to send · Enter for a new line", "Ctrl + Enter 发送 · Enter 换行", "Ctrl + Enter で送信 · Enter で改行")}</p> : null}
    </div>
  );
}
function todayContext(body: string) {
  const match = /^(?:Review my current Today view|请根据我当前的“今天”视图|現在の「今日」ビューを確認し)[\s\S]*?\n\n([\s\S]+)$/.exec(body);
  return match?.[1];
}
function ChatBubble({
  assistantName,
  ownerId,
  busy,
  memoryEntries,
  message,
  briefingTimeZone,
  onInlineAction,
  onDraftRevision,
  onReply,
  onInlineMemoryAction,
  onInlineProposalAction,
}: {
  assistantName: string;
  ownerId?: string;
  busy: boolean;
  memoryEntries: CanonicalMemoryEntry[];
  message: ChatMessage;
  briefingTimeZone?: string;
  onDraftRevision?: (message: ChatMessage, prompt: string) => void;
  onInlineAction?: (message: ChatMessage) => void;
  onReply?: (message: ChatMessage) => void;
  onInlineMemoryAction?: (
    entryId: string,
    patch: Partial<
      Pick<CanonicalMemoryEntry, "bodyMd" | "topicTitle" | "status">
    >,
  ) => void | Promise<void>;
  onInlineProposalAction?: (
    messageId: string,
    action: "approve" | "reject",
    edits?: Partial<{ name: string; description: string; routingInstructions: string }>,
  ) => void;
}) {
  const locale = useLocale();
  const replyMenu = useMessageReplyMenu(onReply ? () => onReply(message) : undefined, busy);
  const context = message.role === "user" ? todayContext(message.body) : undefined;
  const sources = Array.from(new Map((message.citations ?? []).filter(source => source && typeof source.id === "string")
    .map(source => [source.id, source])).values());
  const body = sources.length && message.role === "assistant"
    ? message.body.replace(/[ \t]*\[[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\](?!\()/gi, "")
    : message.body;
  return (
    <article
      className={message.role === "user" ? "message user" : "message assistant"}
      onContextMenu={replyMenu.onContextMenu}
      onKeyDown={replyMenu.onKeyDown}
    >
      <div className="message-header">
        <div className="message-role">
          {message.role === "user" ? "You" : assistantName}
        </div>
        {onReply ? <div className="message-reply-controls">{replyMenu.controls}</div> : null}
      </div>
      {message.replyTo ? <blockquote className="message-reply-reference">{message.replyTo.preview}</blockquote> : null}
      {message.emailDraftId ? message.replyTo?.sourceMessageId ? <EmailPreviewLink messageId={message.replyTo.sourceMessageId} reviewDraft>{localizedCopy(locale, "Review draft", "查看草稿", "下書きを確認")}</EmailPreviewLink> : <Link href="/inbox?mailbox=drafts" prefetch={false}>{localizedCopy(locale, "Review draft", "查看草稿", "下書きを確認")}</Link> : null}
      {message.pendingEmailSend ? <ChatPendingEmailSendCard pending={message.pendingEmailSend} locale={locale} /> : null}
      {context ? <>
        <p>{localizedCopy(locale, "Help me choose what to do next today.", "帮我选出今天接下来最该做的事。", "今日、次に取り組むことを選ぶのを手伝って。")}</p>
        <details className="om-chat-today-context">
          <summary>{localizedCopy(locale, `Today context shared with ${assistantName}`, `与 ${assistantName} 共享的今天概况`, `${assistantName} に共有した今日の概要`)}</summary>
          <p>{context}</p>
        </details>
      </> : message.role === "user" ? <p>{message.body}</p> : message.proactive ? <UpdatesMessageBody message={message} /> : message.briefing?.report ? <BriefingReport report={message.briefing.report} timeZone={briefingTimeZone} /> : <ChatEmailMessage ownerId={ownerId} sourceKey={message.id} body={body} busy={busy} onRevise={onDraftRevision ? prompt => onDraftRevision(message, prompt) : undefined} />}
      {sources.length > 0 && <details className="om-chat-sources">
        <summary>{localizedCopy(locale, `Sources (${sources.length})`, `来源（${sources.length}）`, `出典（${sources.length}件）`)}</summary>
        <ul>{sources.map((source, index) => {
          const email = ["gmail", "outlook", "email"].includes(source.sourceType);
          const excerpt = typeof source.excerpt === "string" ? source.excerpt.trim() : "";
          const label = (typeof source.label === "string" && source.label.trim())
            || (email ? localizedCopy(locale, `Source email ${index + 1}`, `来源邮件 ${index + 1}`, `元のメール ${index + 1}`)
              : localizedCopy(locale, `Source ${index + 1}`, `来源 ${index + 1}`, `出典 ${index + 1}`));
          return <li key={source.id}>
            {email ? <a href={`/inbox?message=${encodeURIComponent(source.id)}`}>{label}</a> : <strong>{label}</strong>}
            {excerpt && <blockquote>{excerpt}</blockquote>}
          </li>;
        })}</ul>
      </details>}
      <ChatSavedContext message={message} />
      {message.inlineAction && onInlineAction ? (
        <div className="inline-message-action">
          <button
            className="approve-action"
            onClick={() => onInlineAction(message)}
            type="button"
          >
            {message.inlineAction.label}
          </button>
        </div>
      ) : null}
      {memoryEntries.length > 0 && onInlineMemoryAction ? (
        <div className="inline-memory-list" aria-label={localizedCopy(locale, "Memory updates", "记忆更新", "メモリの更新")}>
          {memoryEntries.map((entry) => (
            <InlineMemoryCard
              busy={busy}
              entry={entry}
              key={entry.id}
              onPatch={onInlineMemoryAction}
            />
          ))}
        </div>
      ) : null}
      {message.inlineProposal && onInlineProposalAction ? (
        <div className="inline-proposal">
          <div className="inline-proposal-summary">
            <strong>{message.inlineProposal.name}</strong>
            <p>{message.inlineProposal.routingInstructions || message.inlineProposal.description}</p>
          </div>
          <div className="inline-message-action">
            <button className="approve-action" onClick={() => onInlineProposalAction(message.id, "approve")} type="button">{localizedCopy(locale, "Create category", "创建分类", "カテゴリを作成")}</button>
            <button className="reject-action" onClick={() => onInlineProposalAction(message.id, "reject")} type="button">{localizedCopy(locale, "Reject", "拒绝", "却下")}</button>
          </div>
        </div>
      ) : null}
    </article>
  );
}
function InlineMemoryCard({
  busy,
  entry,
  onPatch,
}: {
  busy: boolean;
  entry: CanonicalMemoryEntry;
  onPatch: (
    entryId: string,
    patch: Partial<
      Pick<CanonicalMemoryEntry, "bodyMd" | "topicTitle" | "status">
    >,
  ) => void | Promise<void>;
}) {
  const locale = useLocale();
  const lc = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  const memoryLabel = lc("Memory", "记忆", "メモリ");
  const [editing, setEditing] = useState(false);
  const [bodyMd, setBodyMd] = useState(entry.bodyMd);
  const [topicTitle, setTopicTitle] = useState(entry.topicTitle ?? "Memory");

  function beginEdit() {
    setBodyMd(entry.bodyMd);
    setTopicTitle(entry.topicTitle ?? "Memory");
    setEditing(true);
  }

  async function saveEdit() {
    if (!bodyMd.trim()) return;
    await onPatch(entry.id, {
      bodyMd: bodyMd.trim(),
      topicTitle: topicTitle.trim(),
      status: "active",
    });
    setEditing(false);
  }

  const isSuggested = entry.status === "suggested";
  const isActive = entry.status === "active";
  const title = isSuggested
    ? lc("Remember this?", "要记住这个吗？", "これを覚えておきますか？")
    : isActive
      ? entry.lastReviewedAt
        ? lc("Remembered", "已记住", "覚えました")
        : lc("Saved to Memory", "已保存到记忆", "メモリに保存しました")
      : lc("Not saved", "未保存", "保存されていません");

  return (
    <article
      className={`inline-memory-card inline-memory-card-${entry.status}`}
    >
      <div className="inline-memory-heading">
        <div>
          <span className="inline-memory-kicker">
            {isSuggested ? lc("Proposed memory", "建议的记忆", "メモリの提案") : (entry.topicTitle ?? memoryLabel)}
          </span>
          <strong>{title}</strong>
        </div>
        {isActive ? <Check size={17} aria-hidden /> : null}
      </div>

      {editing ? (
        <div className="inline-memory-editor">
          <label>
            {lc("Topic", "主题", "トピック")}
            <input
              aria-label={lc("Memory topic", "记忆主题", "メモリのトピック")}
              disabled={busy}
              onChange={(event) => setTopicTitle(event.target.value)}
              value={topicTitle}
            />
          </label>
          <label>
            {lc("Summary", "摘要", "要約")}
            <textarea
              aria-label={lc("Memory wording", "记忆内容", "メモリの内容")}
              disabled={busy}
              onChange={(event) => setBodyMd(event.target.value)}
              rows={3}
              value={bodyMd}
            />
          </label>
        </div>
      ) : (
        <>
          <div className="inline-memory-content">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>
              {entry.bodyMd}
            </ReactMarkdown>
          </div>
          {isSuggested ? (
            <span className="inline-memory-section">
              {entry.topicTitle ?? memoryLabel}
            </span>
          ) : null}
        </>
      )}

      {isSuggested || isActive ? (
        <div className="inline-memory-actions">
          {editing ? (
            <>
              <button
                className="approve-action"
                disabled={busy || !bodyMd.trim()}
                onClick={() => void saveEdit()}
                type="button"
              >
                {lc("Save", "保存", "保存")}
              </button>
              <button
                className="secondary-action"
                disabled={busy}
                onClick={() => setEditing(false)}
                type="button"
              >
                {lc("Cancel", "取消", "キャンセル")}
              </button>
            </>
          ) : isSuggested ? (
            <>
              <button
                className="approve-action"
                disabled={busy}
                onClick={() => void onPatch(entry.id, { status: "active" })}
                type="button"
              >
                {lc("Remember", "记住", "覚える")}
              </button>
              <button
                className="secondary-action"
                disabled={busy}
                onClick={beginEdit}
                type="button"
              >
                <Pencil size={14} aria-hidden /> {lc("Edit", "编辑", "編集")}
              </button>
              <button
                className="reject-action"
                disabled={busy}
                onClick={() => void onPatch(entry.id, { status: "deleted" })}
                type="button"
              >
                {lc("Don’t save", "不保存", "保存しない")}
              </button>
            </>
          ) : (
            <>
              <button
                className="secondary-action"
                disabled={busy}
                onClick={beginEdit}
                type="button"
              >
                <Pencil size={14} aria-hidden /> {lc("Edit", "编辑", "編集")}
              </button>
              <button
                className="reject-action"
                disabled={busy}
                onClick={() => void onPatch(entry.id, { status: "archived" })}
                type="button"
              >
                <RotateCcw size={14} aria-hidden /> {lc("Undo", "撤销", "元に戻す")}
              </button>
            </>
          )}
        </div>
      ) : null}
    </article>
  );
}

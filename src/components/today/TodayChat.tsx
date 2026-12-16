"use client";
import { useBrowserState, useInputsChanged } from "@/lib/use-render-inputs";
import { useDurableChatComposer } from "@/components/manager-workspace/use-durable-chat-composer";
import { newerChatRun } from "@/lib/chat-run-reconciliation";
import { onManagerComposerKeyDown } from "@/lib/manager-composer-keyboard";
import { useLayoutEffect, useEffect, useId, useRef, useState } from "react";
import { useLocale } from "next-intl";
import { LockKeyhole, MessageCircle, Paperclip, Send } from "lucide-react";
import { FloatingManagerChat } from "../primitives/FloatingManagerChat";
import { useAssistantIdentity } from "../primitives/assistant-identity";
import floating from "../primitives/floating-manager-chat.module.css";
import styles from "../manager-workspace/project-chat.module.css";
import type { AgentChatRequest } from "@/lib/api/manager";
import { useProductTransport } from "@/lib/product-transport/context";
import { isAppLocale, localizedCopy } from "@/lib/preferences";
import { chatRunActive, type ManagerChatRun } from "@/lib/manager-chat-runs";
import type { ChatMessage } from "@/lib/types";
import type { TodayScope, TodaySource } from "@/lib/today-context";
export type TodayChatTarget = { key: string; title: string; requestId: number };
type ContextChatProps = {
  owner: string; day: string; sources: TodaySource[]; target?: TodayChatTarget; onUpdated: () => void;
  relationship?: { id: string; name: string };
};
export function TodayChat(props: Omit<ContextChatProps, "relationship">) {
  return <ContextChat key={`${props.owner}.${props.day}`} {...props} />;
}
export function RelationshipChat({ owner, relationship, onUpdated }: {
  owner: string; relationship: { id: string; name: string }; onUpdated: () => void;
}) {
  return <ContextChat key={`${owner}.${relationship.id}`} owner={owner} relationship={relationship} day="" sources={[]} onUpdated={onUpdated} />;
}
function ContextChat({ owner, day, sources, target, onUpdated, relationship }: ContextChatProps) {
  const locale = useLocale(), assistant = useAssistantIdentity(locale), { conversations: conversationReads, chat, todayActions } = useProductTransport();
  const l = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  const button = useRef<HTMLButtonElement>(null), input = useRef<HTMLTextAreaElement>(null), file = useRef<HTMLInputElement>(null);
  const panelId = useId(), storageKey = relationship ? `albarque.relationship-chat.${owner}.${relationship.id}` : `albarque.today-chat.${owner}.${day}`;
  const [open, setOpen] = useState(Boolean(target));
  const { draft, draftRef, setDraft: changeDraft, snapshot, clearSubmitted, isScopeCurrent } = useDurableChatComposer(storageKey + ".instruction");
  const { draft: notes, draftRef: notesRef, setDraft: changeNotes, snapshot: notesSnapshot, clearSubmitted: clearNotes, appendNotes } = useDurableChatComposer(storageKey + ".notes");
  const notesInstruction = l("Review these notes.", "请查看这些笔记。", "このメモを確認してください。");
  const currentMessage = () => draftRef.current.trim() || notesInstruction;
  const matchesDraft = (request: AgentChatRequest) => request.contextualChat
    ? request.userMessage === currentMessage() && (request.contextualChat.notes ?? "") === notesRef.current && request.contextualChat.relationshipId === relationship?.id
    : !draftRef.current.trim() && [notesRef.current, relationship ? `[Relationship: ${relationship.name}; ID: ${relationship.id}]\n\n${notesRef.current}` : ""].includes(request.userMessage);
  const [conversation, setConversation] = useBrowserState<string | undefined>(undefined, () => {
    try { return sessionStorage.getItem(storageKey + ".conversation") ?? undefined; } catch { return undefined; }
  }), [messages, setMessages] = useState<ChatMessage[]>([]);
  const [run, setRun] = useState<ManagerChatRun>(), [sending, setSending] = useState(false), [reading, setReading] = useState(false);
  const [error, setError] = useState(""), [unread, setUnread] = useState(false), [selected, setSelected] = useState<TodayChatTarget | undefined>(target);
  const openRef = useRef(open);
  useLayoutEffect(() => { openRef.current = open; });
  const activeRef = useRef(false), live = useRef(true), callback = useRef(onUpdated);
  useLayoutEffect(() => { callback.current = onUpdated; });
  const latestRun = useRef<ManagerChatRun | undefined>(undefined);
  const optimistic = useRef<{ id: string; body: string; at: number } | undefined>(undefined);
  const pending = useRef<AgentChatRequest | undefined>(undefined);
  const busy = sending || !!run && chatRunActive(run);
  useEffect(() => {
    live.current = true;
    latestRun.current = undefined; optimistic.current = undefined; pending.current = undefined; activeRef.current = false;
    try {
      // Old drafts can contain imported text even if the file heading was edited away.
      const legacyDraft = sessionStorage.getItem(storageKey + ".draft");
      if (legacyDraft && !notesRef.current) {
        changeNotes(legacyDraft);
        sessionStorage.removeItem(storageKey + ".draft");
      }
      const saved = sessionStorage.getItem(storageKey + ".pending");
      if (saved) pending.current = JSON.parse(saved);
    } catch { /* Storage is optional; an accepted run remains server-owned. */ }
    return () => { live.current = false; };
  }, [storageKey, changeNotes, notesRef]);
  if (useInputsChanged(target)) {
    if (target) { setSelected(target); setOpen(true); setUnread(false); }
  }
  useEffect(() => {
    if (!conversation) return;
    let disposed = false, timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const [history, data] = await Promise.all([
          conversationReads.get(conversation!), chat.runs(),
        ]);
        if (disposed) return;
        const remote = data.filter(row => row.conversationId === conversation).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
        const current = newerChatRun(latestRun.current, remote);
        latestRun.current = current;
        if (activeRef.current && current && !chatRunActive(current)) {
          callback.current(); if (!openRef.current) setUnread(true);
        }
        activeRef.current = !!current && chatRunActive(current);
        setRun(current);
        const stored = history.messages ?? [];
        if (optimistic.current && (!activeRef.current || stored.some(m => m.role === "user" && m.body === optimistic.current?.body && Date.parse(m.createdAt ?? "") >= optimistic.current!.at))) optimistic.current = undefined;
        setMessages(optimistic.current ? [...stored, { id: optimistic.current.id, role: "user", body: optimistic.current.body }] : stored);
        if (pending.current && data.some(row => row.clientTurnId === pending.current?.clientTurnId)) {
          if (matchesDraft(pending.current)) { changeDraft(""); changeNotes(""); }
          pending.current = undefined; sessionStorage.removeItem(storageKey + ".pending");
        }
      } catch { if (!disposed && openRef.current) setError(l("Could not refresh chat. Your messages are preserved.", "无法刷新对话，消息已保留。", "会話を更新できませんでした。メッセージは保持されています。")); }
      if (!disposed) timer = setTimeout(() => void refresh(), activeRef.current ? 2000 : 12000);
    }
    void refresh(); return () => { disposed = true; clearTimeout(timer); };
  // A daily owner-scoped conversation continues polling when the window is dismissed.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversation, storageKey]);
  const close = (returnFocus = false) => { setOpen(false); if (returnFocus) button.current?.focus(); };
  async function send() {
    if ((!draft.trim() && !notes) || busy || reading) return;
    const submittedDraft = snapshot(), submittedNotes = notesSnapshot();
    const userMessage = currentMessage();
    if (pending.current && !matchesDraft(pending.current)) {
      setError(l("Retry the original message and notes before starting another request.", "开始新请求前，请重试原来的消息和笔记。", "新しい依頼の前に元のメッセージとメモを再送してください。"));
      return;
    }
    setSending(true); setError("");
    try {
      let id = conversation;
      if (!id) {
        const result = await conversationReads.create();
        if (!isScopeCurrent(submittedDraft)) return;
        if (!result.conversation) throw new Error();
        id = result.conversation.id; setConversation(id);
        sessionStorage.setItem(storageKey + ".conversation", id);
      }
      if (!pending.current) {
        const scope: TodayScope = { day, sources, ...(selected && sources.some(s => s.key === selected.key) ? { selectedKey: selected.key } : {}) };
        pending.current = { mode: "chat", conversationId: id, clientTurnId: crypto.randomUUID(), userMessage,
          contextualChat: { relationshipId: relationship?.id, notes: submittedNotes.value || undefined },
          locale: isAppLocale(locale) ? locale : "en", clientTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...(relationship ? {} : { todayChat: scope }) };
        sessionStorage.setItem(storageKey + ".pending", JSON.stringify(pending.current));
      }
      const submitted = pending.current;
      const run = await chat.submit(submitted);
      if (!isScopeCurrent(submittedDraft)) return;
      activeRef.current = true;
      latestRun.current = run;
      optimistic.current = { id: submitted.clientTurnId, body: submitted.userMessage, at: Date.now() - 1000 };
      if (live.current) { setRun(run); setMessages(current => [...current, { id: submitted.clientTurnId, role: "user", body: submitted.userMessage }]); clearSubmitted(submittedDraft); clearNotes(submittedNotes); }
      pending.current = undefined; sessionStorage.removeItem(storageKey + ".pending");
    } catch { if (isScopeCurrent(submittedDraft)) setError(l("Could not confirm submission. Your message is kept. Retry the same message before starting another request.", "无法确认提交，消息已保留。请先重试同一消息，再发起其他请求。", "送信を確認できませんでした。入力は保持されています。別の依頼の前に同じ内容で再試行してください。")); }
    finally { if (isScopeCurrent(submittedDraft)) setSending(false); }
  }
  async function insertNotes(document: File) {
    const submittedNotes = notesSnapshot();
    if (document.size > 4 * 1024 * 1024) { setError(l("Use notes smaller than 4 MB.", "请使用小于 4 MB 的笔记文件。", "4 MB 未満のファイルを使用してください。")); return; }
    setReading(true);
    try {
      const response = await todayActions.readChatNotes(document);
      const result = response.ok ? response.value : {};
      if (!response.ok || typeof result.text !== "string") throw new Error();
      if (live.current) appendNotes(submittedNotes, `[${result.filename}]\n${result.text}`);
    } catch { if (live.current) setError(l("Could not read the complete notes. Paste the text or use a shorter document.", "无法完整读取笔记，请粘贴文字或使用更短的文档。", "全文を読み取れませんでした。テキストを貼り付けるか短い文書をお使いください。")); }
    finally { if (live.current) setReading(false); if (file.current) file.current.value = ""; }
  }
  return <>
    <button ref={button} type="button" className="om-button om-button-primary" aria-expanded={open} aria-controls={panelId} onClick={() => { setOpen(value => !value); setUnread(false); }}>
      <MessageCircle size={16} aria-hidden />{assistant.chat}{busy ? <span role="status">{l("Working", "处理中", "処理中")}</span> : unread ? <span className={floating.unread}>{l("New response", "新回复", "新しい返信")}</span> : null}
    </button>
    <FloatingManagerChat id={panelId} open={open} title={assistant.name} subtitle={relationship?.name ?? `${l("Today", "今天", "今日")} · ${day}`} triggerRef={button} onClose={close}>
      <div className={styles.messages} aria-live="polite">
        {selected && <p className={styles.receipt}>{l("Selected source", "已选来源", "選択した情報")}: {selected.title} <button type="button" onClick={() => setSelected(undefined)}>{l("Remove", "移除", "解除")}</button></p>}
        {!messages.length && <div className={styles.intro}><h3>{relationship ? l("How can I help with this relationship?", "这段关系有什么需要帮忙的？", "この関係について何をお手伝いしましょうか？") : l("How can I help today?", "今天有什么可以帮你？", "今日は何をお手伝いしましょうか？")}</h3><p>{l("Plan your next step or share an update.", "规划下一步，或分享进展。", "次に取り組むことを考えたり、進捗を共有できます。")}</p><div className={styles.todaySuggestions}>{(relationship ? [l("Summarize our recent interactions", "总结近期互动", "最近のやり取りを要約して"), l("Would a follow-up be useful?", "是否需要跟进？", "フォローアップは必要ですか？")] : [
          l("What should I focus on today?", "今天我应该重点做什么？", "今日は何に集中すればよいですか？"), l("I have 30 minutes. What should I work on?", "我有30分钟，应该先做什么？", "30分あります。何に取り組めばよいですか？"),
        ]).map(label => <button type="button" key={label} onClick={() => { changeDraft(label); input.current?.focus(); }}>{label}</button>)}</div><small>{l("Choose a suggestion to edit before sending.", "选择一个建议，编辑后再发送。", "候補を選び、編集してから送信できます。")}</small></div>}
        {messages.map(message => <div key={message.id} className={message.role === "user" ? styles.user : styles.assistant}><small>{message.role === "user" ? l("You", "你", "あなた") : assistant.name}</small><p>{message.body}</p></div>)}
        {busy && <p role="status" className={styles.working}>{l("Working on your request…", "正在处理你的请求…", "リクエストを処理中…")}</p>}
      </div>
      {(error || run?.error) && <p className={styles.error} role="alert">{error || run?.error}</p>}
      <form className={floating.composer} onSubmit={event => { event.preventDefault(); void send(); }}><label className={floating.inputLabel} htmlFor={panelId + "-draft"}>{assistant.message}</label><textarea onKeyDown={onManagerComposerKeyDown} id={panelId + "-draft"} ref={input} rows={3} value={draft} maxLength={24000} onChange={event => changeDraft(event.target.value)} placeholder={relationship ? l("Ask about this relationship…", "询问这段关系…", "この関係について質問…") : l("Ask about today or share an update…", "询问今天的安排或分享进展…", "今日について質問・進捗を伝える…")} />{notes && <details><summary>{l("Attached notes", "附加的笔记", "添付メモ")}</summary><p style={{ whiteSpace: "pre-wrap", maxHeight: "8rem", overflow: "auto", overflowWrap: "anywhere" }}>{notes}</p><button type="button" disabled={busy || reading} onClick={() => changeNotes("")}>{l("Remove notes", "移除笔记", "メモを削除")}</button></details>}<div className={floating.tools}><button type="button" className="om-icon-button" aria-label={l("Attach notes from file", "从文件附加笔记", "ファイルからメモを添付")} disabled={reading || busy} onClick={() => file.current?.click()}><Paperclip size={16} /></button><input type="file" ref={file} hidden accept=".txt,.md,.pdf,.docx" onChange={event => { const document = event.target.files?.[0]; if (document) void insertNotes(document); }} /><small>{reading ? l("Reading notes…", "读取笔记中…", "メモを読み込み中…") : l("Attach notes for reference", "附加笔记供参考", "参考メモを添付")}</small><button className="om-button om-button-primary" type="submit" disabled={busy || reading || (!draft.trim() && !notes)}>{l("Send", "发送", "送信")}<Send size={15} /></button></div></form>
      <footer className={floating.footer}><LockKeyhole size={12} />{l("Private to you · Keeps working when closed", "仅你可见 · 关闭后继续处理", "あなた専用 · 閉じても処理を継続")}</footer>
    </FloatingManagerChat>
  </>;
}

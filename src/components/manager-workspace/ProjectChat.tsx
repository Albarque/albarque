"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useDurableChatComposer } from "./use-durable-chat-composer";
import { newerChatRun } from "@/lib/chat-run-reconciliation";
import { createSubmissionIdentities } from "@/lib/submission-identity";
import { onManagerComposerKeyDown } from "@/lib/manager-composer-keyboard";
import { useLayoutEffect, useCallback, useEffect, useId, useRef, useState } from "react";
import { FloatingManagerChat } from "@/components/primitives/FloatingManagerChat";
import { useAssistantIdentity } from "@/components/primitives/assistant-identity";
import floatingStyles from "@/components/primitives/floating-manager-chat.module.css";
import { useLocale } from "next-intl";
import { LoaderCircle, LockKeyhole, MessageCircle, Paperclip, Send } from "lucide-react";
import { isAppLocale, localizedCopy } from "@/lib/preferences";
import { chatRunActive } from "@/lib/manager-chat-runs";
import { nextProjectMilestone, type ProjectChatState } from "@/lib/project-chat";
import type { ProjectChatTransport } from "@/lib/project-chat-client";
import type { WorkspacePlan } from "@/lib/types";
import styles from "./project-chat.module.css";
const empty: ProjectChatState = { messages: [], run: null, updates: [], context: null };
export function ProjectChat({ projectChat, project, nextStep, onViewUpdate, onState, onUpdated }: { projectChat: ProjectChatTransport; project: WorkspacePlan; nextStep?: string; onViewUpdate?: (id: string) => void; onState: (value: ProjectChatState) => void; onUpdated: () => void }) {
  const locale = useLocale(), copy = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  const assistant = useAssistantIdentity(locale);
  const storageKey = `albarque.project-draft.${project.id}`;
  const { draft, setDraft, snapshot, clearSubmitted, appendNotes, isScopeCurrent } = useDurableChatComposer(storageKey);
  const [open, setOpen] = useState(false), [state, setState] = useState(empty);
  const [sending, setSending] = useState(false), [unread, setUnread] = useState(false), [error, setError] = useState("");
  const [applying, setApplying] = useState(false);
  const [hint, setHint] = useState("");
  const [reading, setReading] = useState(false);
  const [notesInserted, setNotesInserted] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null), input = useRef<HTMLTextAreaElement>(null);
  const openRef = useRef(false), activeRef = useRef(false), key = useRef<string | null>(null);
  const latestRun = useRef<ProjectChatState["run"]>(null);
  // An unconfirmed update keeps its request ID, per project, for as long as the same text is sent again.
  const [identities] = useState(createSubmissionIdentities);
  const revision = useRef(0);
  const callbacks = useRef({ onState, onUpdated });
  useLayoutEffect(() => { callbacks.current = { onState, onUpdated }; });
  const panelId = useId();
  const busy = sending || applying || !!(state.run && chatRunActive(state.run));
  const projectId = project.id;
  const close = useCallback((focus = false) => { openRef.current = false; setOpen(false); if (focus) button.current?.focus(); }, []);
  if (useInputsChanged(projectId)) { setState(empty); setSending(false); }
  useEffect(() => {
    latestRun.current = null; activeRef.current = false; key.current = null;
    revision.current += 1;
  }, [projectId]);
  const accept = useCallback((value: ProjectChatState) => {
    if (newerChatRun(latestRun.current ?? undefined, value.run ?? undefined) !== (value.run ?? undefined)) return;
    latestRun.current = value.run;
    const nextKey = JSON.stringify(value.updates.filter(u => u.event).map(u => [u.id, u.undoneAt]));
    const changed = key.current !== null && key.current !== nextKey;
    const finished = activeRef.current && !!value.run && !chatRunActive(value.run);
    key.current = nextKey; activeRef.current = !!(value.run && chatRunActive(value.run));
    if ((changed || finished) && !openRef.current) setUnread(true);
    setState(value); callbacks.current.onState(value);
    if (changed) callbacks.current.onUpdated();
  }, []);
  useEffect(() => {
    let disposed = false, timer: ReturnType<typeof setTimeout>;
    async function poll() {
      const startedAtRevision = revision.current;
      try {
        const value = await projectChat.load(projectId);
        if (!disposed && startedAtRevision === revision.current) accept(value);
      } catch { if (!disposed && openRef.current) setError(copy("Could not refresh chat. Your messages are preserved.", "无法刷新对话，已保存的消息不会丢失。", "会話を更新できませんでした。保存済みのメッセージは保持されています。")); }
      if (!disposed) timer = setTimeout(() => void poll(), activeRef.current ? 2000 : 12000);
    }
    void poll(); return () => { disposed = true; clearTimeout(timer); };
  // Locale affects only copy; polling is scoped to the mounted project.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, projectChat, accept, locale]);
  async function send(proposeChanges = false) {
    if (!draft.trim() || busy || reading) return;
    const submittedDraft = snapshot();
    // Preserve the exact identity on an uncertain admission; never silently
    // create a second run because its HTTP response was lost.
    const submitted = { requestId: identities.identify(storageKey, JSON.stringify([draft, proposeChanges]), storageKey + ".pending"), message: draft, ...(proposeChanges ? { proposeChanges: true as const } : {}) };
    setSending(true); setError("");
    revision.current += 1;
    try {
      const run = await projectChat.send(projectId, { ...submitted, locale: isAppLocale(locale) ? locale : "en", timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
      if (!isScopeCurrent(submittedDraft)) return;
      revision.current += 1;
      latestRun.current = run;
      activeRef.current = true; setState(previous => ({ ...previous, run }));
      clearSubmitted(submittedDraft); identities.settle(storageKey, storageKey + ".pending");
      const next = await projectChat.load(projectId).catch(() => undefined);
      if (next && isScopeCurrent(submittedDraft)) accept(next);
    } catch { setError(copy("Could not confirm submission. Your text is preserved. Retry to check the same request.", "未能确认提交。文字已保留，请重试以确认同一请求。", "送信を確認できませんでした。入力は保持されています。同じリクエストを確認するため再試行してください。")); }
    finally { if (isScopeCurrent(submittedDraft)) setSending(false); }
  }
  async function insertNotes(file: File) {
    const submittedDraft = snapshot();
    if (file.size > 4 * 1024 * 1024) { setError(copy("Use notes smaller than 4 MB.", "请使用小于 4 MB 的笔记文件。", "4 MB 未満のファイルを使用してください。")); return; }
    setReading(true); setError("");
    try {
      const value = await projectChat.readNotes(projectId, file);
      if (!isScopeCurrent(submittedDraft)) return;
      const note = `[${value.filename}]\n${value.text}`;
      appendNotes(submittedDraft, note);
      setNotesInserted(true);
      setHint(copy("Notes inserted as text. The original file is not stored.", "笔记已作为文字插入，不保存原文件。", "メモをテキストとして挿入しました。元のファイルは保存されません。"));
    } catch { setError(copy("Could not read the full notes. Paste their text or use a shorter text-based document.", "无法完整读取笔记，请粘贴文字或使用较短的文本文件。", "メモ全体を読み込めませんでした。テキストを貼り付けるか、短い文書を使用してください。")); }
    finally { setReading(false); if (fileInput.current) fileInput.current.value = ""; }
  }
  async function approve(updateId: string) {
    if (busy) return;
    setApplying(true); setError("");
    revision.current += 1;
    try {
      await projectChat.approve(projectId, updateId);
      revision.current += 1;
      accept(await projectChat.load(projectId));
    } catch { setError(copy("Could not confirm these changes. Refresh the project before trying again.", "无法确认这些更改。请刷新项目后重试。", "変更を確認できませんでした。プロジェクトを更新してから再試行してください。")); }
    finally { setApplying(false); }
  }
  async function undo(updateId: string) {
    setError("");
    try {
      await projectChat.undo(projectId, updateId);
      accept(await projectChat.load(projectId));
    } catch { setError(copy("This project has changed. Refresh and review it before undoing.", "项目已有更改，请刷新并检查后再撤销。", "プロジェクトが変更されています。更新して内容を確認してから取り消してください。")); }
  }
  const next = nextProjectMilestone(project.milestones), latest = state.updates.find(u => !u.undoneAt && u.event);
  const progressTarget = next?.title ?? state.context?.nextStep ?? nextStep;
  const suggestions = [
    { label: copy("Add an objective", "添加目标", "目標を追加"), hint: copy("Add an objective: what do you want to achieve, and by when?", "添加目标：你想实现什么，何时完成？", "目標を追加：何を、いつまでに達成したいですか？") },
    { label: progressTarget ? copy(`Update progress on “${progressTarget}”`, `更新「${progressTarget}」的进展`, `「${progressTarget}」の進捗を伝える`) : copy("Add project context", "补充项目背景", "プロジェクトの背景を追加"), hint: progressTarget ? copy(`What changed with “${progressTarget}”?`, `「${progressTarget}」有什么进展？`, `「${progressTarget}」にどのような進展がありましたか？`) : "" },
    { label: copy("Add meeting notes", "添加会议记录", "会議メモを追加"), hint: copy("Paste your meeting notes here…", "在此粘贴会议记录…", "会議メモを貼り付けてください…") },
    { label: copy("Ask about next steps", "询问下一步", "次のステップについて質問"), hint: copy("What would you like to know about this project?", "你想了解这个项目的什么信息？", "このプロジェクトについて何を知りたいですか？") }
  ];
  return <>
    <button ref={button} type="button" className="om-button om-button-primary" aria-expanded={open} aria-controls={panelId} onClick={() => { const value = !open; openRef.current = value; setOpen(value); if (value) { setUnread(false); setError(""); } }}>
      <MessageCircle size={16} aria-hidden />{assistant.chat}
      {busy ? <span role="status">{copy("Working", "处理中", "処理中")}</span> : unread ? <span className={styles.unread} aria-label={copy("New response", "新回复", "新しい返信")}>1</span> : null}
    </button>
    <FloatingManagerChat id={panelId} open={open} title={assistant.name} subtitle={project.title} triggerRef={button} onClose={close}>
      <div className={styles.messages} aria-live="polite">
        {!state.messages.length && <div className={styles.intro}><h3>{copy("What’s new?", "有什么新进展？", "新しい進展はありますか？")}</h3><p>{copy("Add what happened outside email, share notes, or ask about this project.", "补充邮件之外的进展、分享笔记，或询问这个项目。", "メール以外での進展やメモを共有したり、プロジェクトについて質問できます。")}</p><small>{copy("Using this project’s emails, timeline and objectives.", "结合此项目的邮件、时间线和目标。", "このプロジェクトのメール、履歴、目標を参照します。")}</small><div className={styles.suggestions}>{suggestions.map(item => <button type="button" key={item.label} onClick={() => { setHint(item.hint); input.current?.focus(); }}>{item.label}</button>)}</div></div>}
        {state.messages.map(message => <div className={message.role === "user" ? styles.user : styles.assistant} key={message.id}><small>{message.role === "user" ? copy("You", "你", "あなた") : assistant.name}</small><p>{message.body}</p></div>)}
        {busy && <p className={styles.working} role="status"><LoaderCircle size={16} aria-hidden />{copy("Working…", "正在处理…", "処理中…")}</p>}
        {state.run && (state.run.status === "failed" || state.run.status === "interrupted") && <p role="alert">{copy("Alba could not finish. Your message is saved. Review the project before sending another update.", "Alba 未能完成更新，消息已保存。请检查项目后再发送更新。", "更新を完了できませんでした。メッセージは保存されています。次の更新を送る前に内容をご確認ください。")}</p>}
        {state.updates.map(({ id, proposal, message }) => proposal && <section className={styles.receipt} key={id}>
          <strong>{copy("Review proposed project changes", "审核拟议的项目更改", "プロジェクトの変更案を確認")}</strong>
          <p>{copy("Request:", "请求：", "依頼：")} {message}</p>
          <p>{copy("Timeline:", "时间线：", "履歴：")} {proposal.event.title} · {proposal.event.occurredAt}<br />{proposal.event.summary}</p>
          {proposal.overview !== undefined && <p>{copy("Replace introduction:", "替换简介：", "概要を置き換え：")} {proposal.overview || copy("(clear)", "（清空）", "（空にする）")}</p>}
          {proposal.handoff && <p>{copy("Project status and next step:", "项目状态和下一步：", "プロジェクトの状況と次のステップ：")} {proposal.handoff.status} · {{
            your_turn: copy("Your turn", "轮到你", "あなたの番"),
            waiting: copy("Waiting", "等待中", "待機中"),
            no_open_step: copy("No open step", "没有待办步骤", "保留中のステップなし"),
            needs_review: copy("Needs review", "需要审核", "要確認"),
          }[proposal.handoff.state]}<br />{proposal.handoff.nextStep ?? copy("No next step", "没有下一步", "次のステップなし")}</p>}
          <ul>{proposal.milestones.map(change => <li key={change.id}>
            <strong>{({
              create: copy("Create objective", "创建目标", "目標を作成"),
              update: copy("Edit objective", "编辑目标", "目標を編集"),
              delete: copy("Delete objective", "删除目标", "目標を削除"),
              archive: copy("Archive objective", "归档目标", "目標をアーカイブ"),
              restore: copy("Restore objective", "恢复目标", "目標を復元"),
            })[change.action ?? change.operation]}: </strong>
            {change.previousTitle && change.previousTitle !== change.title ? `${change.previousTitle} → ` : ""}{change.title}
            {change.operation === "update" && <small> ({change.id})</small>}<br />
            {{ open: copy("Open", "待开始", "未着手"), in_progress: copy("In progress", "进行中", "進行中"),
              done: copy("Done", "已完成", "完了"), dismissed: copy("Dismissed", "已归档", "アーカイブ済み") }[change.status]}
            {" · "}{change.dueAt ?? copy("No due date", "无截止日期", "期限なし")}
          </li>)}</ul>
          <button type="button" className="om-button" disabled={busy} onClick={() => void approve(id)}>{copy("Apply these changes", "应用这些更改", "この変更を適用")}</button>
        </section>)}
        {latest && <div className={styles.receipt}><p>{latest.undoneAt ? copy("Changes undone", "已撤销更改", "変更を取り消しました") : copy(`Timeline updated · ${latest.milestoneChanges} objective ${latest.milestoneChanges === 1 ? "change" : "changes"}`, `时间线已更新 · ${latest.milestoneChanges} 项目标更改`, `履歴を更新 · 目標の変更 ${latest.milestoneChanges} 件`)}</p><button type="button" className="om-button" onClick={() => { close(); if (onViewUpdate) onViewUpdate(latest.id); else document.getElementById("project-update-" + latest.id)?.scrollIntoView({ block: "center" }); }}>{copy("View update", "查看更新", "更新を見る")}</button><button type="button" className="om-button" disabled={busy} onClick={() => void undo(latest.id)}>{copy("Undo", "撤销", "取り消す")}</button></div>}
      </div>
      {state.messages.length > 0 && <div className={styles.suggestions}><button type="button" onClick={() => { setHint(suggestions[0].hint); input.current?.focus(); }}>{suggestions[0].label}</button></div>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <form className={floatingStyles.composer} onSubmit={event => { event.preventDefault(); void send(); }}><label className={floatingStyles.inputLabel} htmlFor={panelId + "-draft"}>{assistant.message}</label><textarea onKeyDown={onManagerComposerKeyDown} id={panelId + "-draft"} ref={input} value={draft} maxLength={24000} onChange={event => setDraft(event.target.value)} placeholder={hint || copy("Share an update or ask a question…", "分享更新或提出问题…", "進展を共有、または質問…")} rows={3} /><div className={`${floatingStyles.tools} ${styles.composerTools}`}><button className="om-icon-button" type="button" disabled={reading || busy} onClick={() => fileInput.current?.click()} aria-label={copy("Insert notes from file", "从文件插入笔记", "ファイルからメモを挿入")}><Paperclip size={16} aria-hidden /></button><input ref={fileInput} type="file" hidden accept=".txt,.md,.pdf,.docx" onChange={event => { const file = event.target.files?.[0]; if (file) void insertNotes(file); }} /><small>{reading ? copy("Reading notes…", "读取笔记中…", "メモを読み込み中…") : draft.length ? `${draft.length.toLocaleString()} / 24,000` : copy("Paste notes directly", "可直接粘贴笔记", "メモを直接貼り付け")}</small><button type="button" className="om-button" disabled={busy || reading || !draft.trim()} onClick={() => void send(true)}>{copy("Propose changes", "提出更改", "変更を提案")}</button><button type="submit" className="om-button om-button-primary" disabled={busy || reading || !draft.trim()}>{copy("Send", "发送", "送信")}<Send size={15} aria-hidden /></button></div></form>
      {notesInserted ? <p className={styles.noteHint}>{copy("Notes inserted as text. The original file is not stored.", "笔记已作为文字插入，不保存原文件。", "メモをテキストとして挿入しました。元のファイルは保存されません。")}</p> : null}
      <footer className={floatingStyles.footer}><LockKeyhole size={12} aria-hidden />{copy("Private to you · Keeps working when closed", "仅你可见 · 关闭后仍会继续处理", "あなた専用 · 閉じても処理を継続")}</footer>
    </FloatingManagerChat>
  </>;
}

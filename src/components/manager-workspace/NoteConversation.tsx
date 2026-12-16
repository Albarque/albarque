"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { MessageCircle, X } from "lucide-react";
import { NOTE_AI_MAX_TEXT } from "@/lib/notes";
import type { LinkedAction, NoteConversationApi, NoteRequest, NoteThread, Passage } from "@/lib/living-notes";
import { NoteActionReview } from "./NoteActions";
import type { Note } from "@/lib/types";
export function NoteConversation({ api, name, note, dirty, selection, onClose, onLinked, onApplied, onApplying }: {
  api: NoteConversationApi; name: string; note: Note; dirty: boolean; selection?: Passage;
  onClose: () => void; onApplied: (bodyMd: string, updatedAt: string, assistedLines: number[]) => void;
  onApplying: (value: boolean) => void;
  onLinked?: (action: LinkedAction) => void;
}) {
  const t = useTranslations("livingNotes");
  const locale = useLocale();
  const [thread, setThread] = useState<NoteThread>();
  const [question, setQuestion] = useState("");
  const [scope, setScope] = useState(selection);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<"changed" | "failed" | "duplicate">();
  const [refresh, setRefresh] = useState(0);
  const pending = useRef<AbortController | undefined>(undefined);
  const list = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const requestId = useRef<string | undefined>(undefined);
  const selected = scope ? note.bodyMd.replace(/\r\n?/g, "\n").slice(scope.start, scope.end) : undefined;
  // Manual saves can be optimistic, so the client's timestamp alone is not a revision.
  const stale = !!thread && (thread.title !== note.title || thread.bodyMd !== note.bodyMd);
  const latest = thread?.turns.at(-1)?.id;
  const blocked = !thread || busy || dirty || stale || error === "changed";
  const tooLong = (selected ?? note.bodyMd).length > NOTE_AI_MAX_TEXT;

  if (useInputsChanged(api, note.id, note.updatedAt, refresh)) {
    setBusy(true);
    setError(undefined);
  }
  useEffect(() => {
    const controller = pending.current = new AbortController();
    void api.read(note.id, controller.signal).then(result => {
      if (!controller.signal.aborted) setThread(result);
    }).catch(() => { if (!controller.signal.aborted) setError("failed"); })
      .finally(() => { if (!controller.signal.aborted) { pending.current = undefined; setBusy(false); } });
    return () => { pending.current?.abort(); pending.current = undefined; };
  }, [api, note.id, note.updatedAt, refresh]);
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [latest]);
  useEffect(() => { composer.current?.focus(); }, []);
  if (useInputsChanged(dirty) && dirty) setScope(undefined);

  async function run(input?: NoteRequest) {
    if (!thread || pending.current || (input && blocked)) return;
    const controller = pending.current = new AbortController();
    setBusy(true);
    setError(undefined);
    const applying = input?.action === "approve" || input?.action === "approve_action";
    if (applying) onApplying(true);
    try {
      const result = input ? await api.send(input, controller.signal) : await api.read(note.id, controller.signal, thread.before);
      if (controller.signal.aborted) return;
      if (!input && result.revision === thread.revision) result.turns.push(...thread.turns);
      setThread(result);
      if (input?.action === "ask") { setQuestion(""); requestId.current = undefined; }
      if (result.linked) onLinked?.(result.linked);
      if (result.saved) {
        setScope(undefined);
        onApplied(result.bodyMd, result.updatedAt, result.saved.assistedLines);
      }
    } catch (reason) {
      const status = (reason as { status?: number }).status;
      if (!controller.signal.aborted) setError(status === 409 ? "changed" : status === 422 ? "duplicate" : "failed");
    } finally {
      if (applying) onApplying(false);
      if (pending.current === controller) { pending.current = undefined; setBusy(false); }
    }
  }

  function ask() {
    if (!thread || blocked || tooLong || !question.trim()) return;
    requestId.current ??= crypto.randomUUID();
    void run({ action: "ask", id: requestId.current, noteId: note.id, revision: thread.revision, locale,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, question: question.trim(), ...(scope && { selection: scope }) });
  }

  return <aside className="om-note-ai om-note-conversation" aria-label={t("chat", { name })}
    onKeyDown={event => { event.stopPropagation(); if (event.key === "Escape" && !busy) onClose(); }}>
    <div className="om-note-ai-heading">
      <h4><MessageCircle size={16} aria-hidden />{t("chat", { name })}</h4>
      <button type="button" className="om-notes-icon" aria-label={t("close")} onClick={onClose} disabled={busy}><X size={18} /></button>
    </div>
    {thread && <details className="om-note-follow">
      <summary>{t(thread.follow === "on" ? "following" : "followTitle")}</summary>
      <p className="quiet">{t(thread.follow === "unavailable" ? "enable" : thread.follow === "full" ? "full" : "consent")}</p>
      {thread.generation && thread.follow !== "full" && <button type="button" disabled={blocked}
        className="om-button om-button-secondary" onClick={() => void run({ action: "follow", noteId: note.id,
          revision: thread.revision, generation: thread.generation!, enabled: thread.follow !== "on" })}>
        {t(thread.follow === "on" ? "stop" : "follow")}
      </button>}
    </details>}
    <div ref={list} className="om-note-turns" aria-live="polite">
      {thread?.before && <button type="button" className="om-button om-button-secondary" disabled={busy}
        onClick={() => void run()}>{t("older")}</button>}
      {thread?.turns.length === 0 && <p className="quiet">{t("empty", { name })}</p>}
      {thread?.turns.map(turn => <section key={turn.id}>
        <p className="om-note-question" dir="auto">{turn.question}</p>
        <strong>{name}</strong>
        <p dir="auto">{turn.answer}</p>
        {turn.action && <NoteActionReview action={turn.action} disabled={blocked}
          onDismiss={() => void run({ action: "dismiss", id: turn.id, noteId: note.id, revision: thread.revision })}
          onApprove={draft => void run({ action: "approve_action", id: turn.id, noteId: note.id, revision: thread.revision, draft })} />}
        {turn.edit && <div className="om-note-change">
          {turn.edit.original && <><strong>{t("current")}</strong><p dir="auto">{turn.edit.original}</p></>}
          <strong>{t(turn.edit.original ? "replace" : "append")}</strong>
          <p dir="auto">{turn.edit.replacement}</p>
          <div className="om-note-ai-actions">
            {(["dismiss","approve"] as const).map(action =>
              <button type="button" key={action} className={action === "approve" ? "om-button om-button-primary" : "om-button om-button-secondary"}
                disabled={blocked} onClick={() => void run({ action, id: turn.id, noteId: note.id, revision: thread.revision })}>{t(action)}</button>)}
          </div>
        </div>}
        {turn.status !== "pending" && turn.status !== "answer" && <small className="quiet">{t(turn.status)}</small>}
      </section>)}
    </div>
    {busy && <span role="status">{t("working")}</span>}
    {(error || stale || dirty || tooLong) && <div role="alert" className="om-notes-error">
      {t(dirty ? "dirty" : stale ? "staleView" : error ?? "tooLong")}
      {error && !dirty && !stale && <button type="button" disabled={busy} className="om-button om-button-secondary"
        onClick={() => setRefresh(value => value + 1)}>{t("refresh")}</button>}
    </div>}
    {scope && <div className="om-note-scope">
      <span>{t("selected")}</span>
      <q dir="auto">{selected?.slice(0, 90)}</q>
      <button className="om-button om-button-secondary" type="button" disabled={busy}
        onClick={() => { setScope(undefined); requestId.current = undefined; }}>{t("whole")}</button>
    </div>}
    <form onSubmit={event => { event.preventDefault(); ask(); }}>
      <textarea ref={composer} rows={3} className="om-input" value={question} maxLength={2000} disabled={busy}
        aria-label={t("question", { name })} placeholder={t("question", { name })}
        onChange={event => { setQuestion(event.target.value); requestId.current = undefined; }}
        onKeyDown={event => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) { event.preventDefault(); ask(); }
        }} />
      <p className="quiet">{t(scope ? "selectionPrivacy" : "privacy")}</p>
      <button type="submit" className="om-button om-button-primary" disabled={blocked || tooLong || !question.trim()}>{t("send")}</button>
    </form>
  </aside>;
}

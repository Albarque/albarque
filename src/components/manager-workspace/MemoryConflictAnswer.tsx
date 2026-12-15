"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { MemoryMarkdown } from "./MemoryMarkdown";
import type { CanonicalMemoryEntry } from "@/lib/types";
import { ApiError } from "@/lib/api/client";
type Preview = { token: string; title: string; bodyMd: string };
export function MemoryConflictAnswer({ entry, busy, onSaved, onDiscard }: { entry: CanonicalMemoryEntry; busy: boolean; onSaved: () => Promise<void>; onDiscard: () => void }) {
  const { memory } = useProductTransport();
  const t = useTranslations("route.memory.conflictAnswer");
  const [answer, setAnswer] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [question, setQuestion] = useState("");
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const [later, setLater] = useState(false);
  const disabled = busy || working;
  async function generate() {
    setWorking(true); setError("");
    try {
      const result = await memory.suggestions.preview(entry.id, { answer, expectedRevision: entry.revision ?? 1 }, t("failed"));
      setPreview(result.preview); setQuestion(result.question ?? "");
    } catch (failure) { setError(failure instanceof Error ? failure.message : t("failed")); if (failure instanceof ApiError && failure.status === 409) await onSaved(); }
    finally { setWorking(false); }
  }
  async function save() {
    if (!preview) return;
    setWorking(true); setError("");
    try {
      await memory.suggestions.resolve(entry.id, { ...preview, expectedRevision: entry.revision ?? 1 }, t("failed"));
      await onSaved();
    } catch (failure) { setError(failure instanceof Error ? failure.message : t("failed")); if (failure instanceof ApiError && failure.status === 409) await onSaved(); }
    finally { setWorking(false); }
  }
  if (later) return <div><p>{t("deferred")}</p><button className="om-button om-button-secondary" onClick={() => setLater(false)}>{t("resume")}</button></div>;
  return <div className="om-memory-review-editor">
    <div className="om-memory-markdown"><MemoryMarkdown>{entry.bodyMd}</MemoryMarkdown></div>
    <label htmlFor={`memory-answer-${entry.id}`}>{t("label")}</label>
    <textarea id={`memory-answer-${entry.id}`} className="om-textarea om-memory-review-editor-input" rows={3} maxLength={2400} value={answer} disabled={disabled} placeholder={t("placeholder")} onChange={e => { setAnswer(e.target.value); setPreview(null); }} />
    {question ? <p role="status">{question}</p> : null}
    {preview ? <div>
      <label htmlFor={`memory-answer-title-${entry.id}`}>{t("title")}</label>
      <input id={`memory-answer-title-${entry.id}`} className="om-input" maxLength={120} value={preview.title} disabled={disabled} onChange={e => setPreview({ ...preview, title: e.target.value })} />
      <label htmlFor={`memory-answer-body-${entry.id}`}>{t("preview")}</label>
      <textarea id={`memory-answer-body-${entry.id}`} className="om-textarea om-memory-review-editor-input" rows={5} maxLength={1200} value={preview.bodyMd} disabled={disabled} onChange={e => setPreview({ ...preview, bodyMd: e.target.value })} />
    </div> : null}
    <div className="om-row-actions">
      {preview ? <button className="om-button om-button-primary" disabled={disabled || !preview.title.trim() || !preview.bodyMd.trim()} onClick={() => void save()}>{t("save")}</button> : <button className="om-button om-button-primary" disabled={disabled || !answer.trim()} onClick={() => void generate()}>{working ? t("working") : t("generate")}</button>}
      {preview ? <button className="om-button om-button-secondary" disabled={disabled} onClick={() => void generate()}>{t("regenerate")}</button> : null}
      <button className="om-button om-button-secondary" disabled={disabled} onClick={() => setLater(true)}>{t("later")}</button>
      <button className="om-button om-button-secondary" disabled={disabled} onClick={onDiscard}>{t("discard")}</button>
    </div>
    {error ? <p role="alert">{error}</p> : null}
  </div>;
}

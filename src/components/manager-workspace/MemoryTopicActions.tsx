"use client";
import { useState } from "react";
import { isHistorical, memoryKinds, memoryTimingFor, type MemoryKind } from "@/lib/memory-retention";
import { memoryRecallDate } from "@/lib/manual-memory-recall-ranking";
import { useTranslations } from "next-intl";
import type { CanonicalMemoryEntry } from "@/lib/types";
export function MemoryTopicActions({ entry, automatic, busy, onPatch }: { entry: CanonicalMemoryEntry; automatic: boolean; busy: boolean; onPatch: (id: string, patch: Record<string, unknown>, message: string) => Promise<void> }) {
  const t = useTranslations("route.memory.topicActions");
  const timing = memoryTimingFor(entry);
  const today = memoryRecallDate();
  const uncertain = entry.reconciliation?.retention?.reviewTiming;
  const due = entry.status !== "suggested" && timing.reviewOn && timing.reviewOn <= today;
  const [kind, setKind] = useState<MemoryKind>(timing.kind);
  const [expiry, setExpiry] = useState(timing.expiresOn ?? "");
  const [editing, setEditing] = useState(false);
  const [body, setBody] = useState(entry.bodyMd);
  const [error, setError] = useState("");
  async function apply(patch: Record<string, unknown>) {
    try { setError(""); await onPatch(entry.id, { ...patch, expectedRevision: entry.revision ?? 1 }, t("updated")); setEditing(false); }
    catch (failure) { setError(failure instanceof Error ? failure.message : t("failed")); }
  }
  return <div>
    {automatic ? <p>{t("automatic")}</p> : null}
    <p className="quiet">
      {t(timing.kind)}
      {timing.expiresOn && <> · {t("until", { date: timing.expiresOn })}</>}
      {uncertain && <> · {t("checkTiming")}</>}
      {!uncertain && timing.reviewOn && <> · {t("reviewOn", { date: timing.reviewOn })}</>}
      {!uncertain && isHistorical(timing, today) && <> · {t("historical")}</>}
    </p>
    {editing ? <div className="om-memory-review-editor">
      <label htmlFor={`memory-edit-${entry.id}`}>{t("editLabel")}</label>
      <textarea id={`memory-edit-${entry.id}`} className="om-textarea om-memory-review-editor-input" maxLength={1200} rows={4}
        value={body} disabled={busy} onChange={e => setBody(e.target.value)} />
      <label>{t("kindLabel")}
        <select className="om-input" disabled={busy} value={kind} onChange={event => setKind(event.target.value as MemoryKind)}>
          {memoryKinds.map(value => <option key={value} value={value}>{t(value)}</option>)}
        </select>
      </label>
      {kind === "temporary" && <label>{t("endDate")}
        <input className="om-input" type="date" value={expiry} disabled={busy} onChange={event => setExpiry(event.target.value)} />
      </label>}
      <div className="om-row-actions">
        <button className="om-button om-button-primary" disabled={busy || !body.trim() || (uncertain && kind === "temporary" && !expiry)}
          onClick={() => void apply({ bodyMd: body, retention: { kind, ...(kind === "temporary" && expiry ? { expiresOn: expiry } : {}) } })}>{t("save")}</button>
        <button className="om-button om-button-secondary" disabled={busy} onClick={() => setEditing(false)}>{t("cancel")}</button>
      </div>
    </div> : <div className="om-row-actions">
      {due && !uncertain && <button className="om-button om-button-primary" disabled={busy}
        onClick={() => void apply({ retention: { kind: timing.kind } })}>{t("confirm")}</button>}
      <button className="om-button om-button-secondary" disabled={busy}
        onClick={() => { setBody(entry.bodyMd); setKind(timing.kind); setExpiry(timing.expiresOn ?? ""); setEditing(true); }}>{t("edit")}</button>
      {due && <button className="om-button om-button-secondary" disabled={busy}
        onClick={() => void apply({ status: "archived" })}>{t("archive")}</button>}
      {automatic ? <button className="om-button om-button-secondary" disabled={busy} onClick={() => void apply({ status: "deleted" })}>{t("undo")}</button> : null}
    </div>}
    {error ? <p role="alert">{error}</p> : null}
  </div>;
}

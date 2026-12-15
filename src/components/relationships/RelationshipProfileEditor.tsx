"use client";
import { useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import { localizedCopy } from "@/lib/preferences";
import type { WorkspaceContact } from "@/lib/types";
import styles from "./relationship-profile.module.css";
export type RelationshipProfilePatch = Pick<WorkspaceContact, "label" | "localizedLabels" | "organization" | "phone" | "location" | "status" | "relationshipSummary">;
export function RelationshipProfileEditor({ contact, onSave, onCancel }: {
  contact: WorkspaceContact; onSave: (patch: RelationshipProfilePatch) => Promise<void>; onCancel: () => void;
}) {
  const locale = useLocale(), t = useTranslations("route.relationships.detail");
  const l = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  const [draft, setDraft] = useState<RelationshipProfilePatch>({ label: contact.label, localizedLabels: contact.localizedLabels ?? {}, organization: contact.organization ?? "", phone: contact.phone ?? "", location: contact.location ?? "", status: contact.status, relationshipSummary: contact.relationshipSummary ?? "" });
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const field = (key: "label" | "organization" | "phone" | "location", label: string, required = false) => <label><span>{label}</span><input className="om-input" required={required} maxLength={key === "phone" ? 80 : 240} value={draft[key] ?? ""} onChange={event => setDraft(current => ({ ...current, [key]: event.target.value }))} /></label>;
  async function save(event: FormEvent) {
    event.preventDefault(); if (busy || !draft.label.trim()) return;
    setBusy(true); setError("");
    try { await onSave({ ...draft, label: draft.label.trim(), relationshipSummary: draft.relationshipSummary?.trim() ?? "" }); }
    catch { setError(l("Could not save changes. Your edits are preserved. Try again.", "无法保存，编辑内容已保留，请重试。", "保存できませんでした。入力内容は保持されています。再試行してください。")); }
    finally { setBusy(false); }
  }
  return <form className={styles.editor} onSubmit={save} aria-label={l("Edit relationship", "编辑关系", "関係を編集")}>
    <fieldset disabled={busy}>
      <legend>{l("Edit relationship", "编辑关系", "関係を編集")}</legend>
      <div className={styles.fields}>
        {field("label", l("Name", "姓名", "名前"), true)}
        {[...new Set(["en", "ja", "zh-CN", ...Object.keys(draft.localizedLabels ?? {})])].map(language => <label key={language}><span>{({ en: l("English name", "英文姓名", "英語名"), ja: l("Japanese name", "日文姓名", "日本語名"), "zh-CN": l("Chinese name", "中文姓名", "中国語名") } as Record<string, string>)[language] ?? language}</span><input className="om-input" maxLength={240} value={draft.localizedLabels?.[language] ?? ""} onChange={event => setDraft(current => ({ ...current, localizedLabels: { ...current.localizedLabels, [language]: event.target.value } }))} /></label>)}
        {field("organization", l("Organization", "所属机构", "所属組織"))}
        {field("phone", l("Phone", "电话", "電話"))}
        {contact.entityType === "organization" && field("location", l("Location", "所在地", "所在地"))}
        <label><span>{l("Status", "状态", "状態")}</span><select className="om-input" value={draft.status} onChange={event => setDraft(current => ({ ...current, status: event.target.value as WorkspaceContact["status"] }))}>{(["lead", "active", "paused", "archived"] as const).map((value, index) => <option key={value} value={value}>{[l("Lead", "潜在联系", "見込み"), l("Active", "活跃", "有効"), l("Paused", "暂停", "一時停止"), l("Archived", "已归档", "アーカイブ済み")][index]}</option>)}</select></label>
      </div>
      <label htmlFor="relationship-context">{t("relationshipContext")}</label><textarea id="relationship-context" className="om-input" rows={4} maxLength={6000} value={draft.relationshipSummary} onChange={event => setDraft(current => ({ ...current, relationshipSummary: event.target.value }))} aria-describedby="relationship-context-help" />
      <p id="relationship-context-help" className="om-object-row-meta">{t("contextHelp")}</p>
      {contact.notes && contact.notes.trim() !== contact.relationshipSummary?.trim() && <details><summary>{l("Earlier saved notes", "此前保存的笔记", "以前の保存メモ")}</summary><p>{contact.notes}</p></details>}
      {error && <p role="alert">{error}</p>}
      <div className={styles.actions}><button type="submit" className="om-button om-button-primary" disabled={busy || !draft.label.trim()}>{busy ? l("Saving…", "保存中…", "保存中…") : l("Save relationship", "保存关系", "関係を保存")}</button><button type="button" className="om-button om-button-secondary" onClick={onCancel}>{t("cancel")}</button></div>
    </fieldset>
  </form>;
}

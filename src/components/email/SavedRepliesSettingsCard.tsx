"use client";
import { useState, type FormEvent } from "react";
import { invalidateClientResource, readClientResource, writeClientResource } from "@/lib/client-resource-cache";
import { ArrowDown, ArrowUp, Pencil, Plus, Save, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useSavedReplies } from "./saved-replies";
import { draftingLanguageChoices, languageLabel } from "@/components/settings/SettingsLanguageField";
import { SAVED_REPLY_BODY_MAX, SAVED_REPLY_LIMIT, SAVED_REPLY_NAME_MAX, SAVED_REPLY_NAME_TOKEN, savedRepliesForScope, type SavedReply, type SavedReplyInput } from "@/lib/email-saved-replies";
type Editing = { id: string | null; name: string; body: string; language: string };
type Status = { tone: "status" | "alert"; text: string } | null;
/**
 * Settings → Email → Drafting: the saved replies for the chosen scope (Shared, or one mailbox),
 * added, edited, reordered and deleted here. Composers offer shared replies plus their mailbox's own.
 */
type CardProps = { userId: string; accountId: string | null; accountEmail?: string };
export function SavedRepliesSettingsCard(props: CardProps) {
  return <ScopedSavedReplies key={JSON.stringify([props.userId, props.accountId])} {...props} />;
}

function ScopedSavedReplies({ userId, accountId, accountEmail }: CardProps) {
  const t = useTranslations("savedReplies.settings");
  const locale = useLocale();
  const saved = useSavedReplies(userId);
  // Keep unfinished text in the owner's in-memory cache only, separate from saved templates.
  const draftKey = "saved-reply-draft:" + (accountId ?? "shared");
  const [editing, showEditor] = useState(() => readClientResource<Editing>(userId, draftKey) ?? null);
  function setEditing(next: Editing | null) {
    if (next) writeClientResource(userId, draftKey, next);
    else invalidateClientResource(userId, draftKey);
    showEditor(next);
  }
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const scoped = savedRepliesForScope(saved.replies, accountId);
  const atLimit = saved.replies.length >= SAVED_REPLY_LIMIT;

  if (saved.loaded && !saved.enabled) return null;

  const failure = (result: { status: number; code?: string }) =>
    result.code === "limit" || (result.status === 409 && atLimit) ? t("limit", { limit: SAVED_REPLY_LIMIT }) : t("saveError");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    const input: SavedReplyInput = { name: editing.name.trim(), body: editing.body, accountId, language: editing.language || null };
    if (!input.name || !input.body.trim()) { setStatus({ tone: "alert", text: t("required") }); return; }
    const existing = editing.id ? scoped.find(reply => reply.id === editing.id) : undefined;
    if (editing.id && !existing) { setStatus({ tone: "alert", text: t("saveError") }); return; }
    setBusy(true);
    setStatus(null);
    const result = existing
      ? await saved.update(existing.id, { ...input, position: existing.position })
      : await saved.create({ ...input, position: scoped.length ? Math.min(1000, Math.max(...scoped.map(reply => reply.position)) + 1) : 0 });
    setBusy(false);
    if (result.ok) {
      // A remounted editor may already contain a newer draft when a slow save completes.
      if (readClientResource(userId, draftKey) === editing) invalidateClientResource(userId, draftKey);
      showEditor(null);
      setStatus({ tone: "status", text: t("saved", { name: input.name }) });
    } else setStatus({ tone: "alert", text: failure(result) });
  }

  async function remove(reply: SavedReply) {
    setBusy(true);
    setStatus(null);
    const result = await saved.remove(reply.id);
    setBusy(false);
    setConfirmDelete(null);
    setStatus(result.ok ? { tone: "status", text: t("deleted", { name: reply.name }) } : { tone: "alert", text: t("deleteError") });
  }

  /** Swaps a reply with its neighbour and saves both positions as their new list indexes. */
  async function move(index: number, offset: -1 | 1) {
    const next = [...scoped];
    const target = index + offset;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    setBusy(true);
    setStatus(null);
    let ok = true;
    for (const [position, reply] of next.entries()) {
      if (reply.position === position) continue;
      const result = await saved.update(reply.id, { name: reply.name, body: reply.body, accountId: reply.accountId, language: reply.language, position });
      if (!result.ok) { ok = false; break; }
    }
    setBusy(false);
    if (!ok) setStatus({ tone: "alert", text: t("saveError") });
  }

  return (
    <article className="om-card om-saved-replies-settings" style={{ marginBottom: "var(--space-3)" }} aria-labelledby="saved-replies-heading">
      <h3 className="om-section-title" id="saved-replies-heading">{t("title")}</h3>
      <p className="om-hint">{t("description")}</p>
      <p className="om-hint">{accountId ? t("scopeAccount", { email: accountEmail ?? "" }) : t("scopeShared")}</p>
      {status ? <p role={status.tone} className={`om-banner ${status.tone === "status" ? "om-banner-info" : "om-banner-warning"}`}>{status.text}</p> : null}
      {!saved.loaded && !saved.error ? <p role="status" className="om-hint">{t("loading")}</p> : null}
      {saved.error ? (
        <p role="alert" className="om-banner om-banner-warning">
          {t("loadError")} <button type="button" className="om-button om-button-link" onClick={() => void saved.reload()}>{t("retry")}</button>
        </p>
      ) : null}
      {saved.loaded && !scoped.length && !editing ? <p className="om-hint">{t("empty")}</p> : null}
      {scoped.length ? (
        <ul className="om-object-list" aria-label={t("listLabel")}>
          {scoped.map((reply, index) => (
            <li key={reply.id} className="om-card-soft">
              <div className="om-object-row-body">
                <div className="om-object-row-title">
                  {reply.name}
                  {reply.language ? <span className="om-badge om-badge-muted" style={{ marginInlineStart: "var(--space-2)" }}>{languageLabel(reply.language, locale)}</span> : null}
                </div>
                <div className="om-object-row-meta">{reply.body.length > 160 ? reply.body.slice(0, 160) + "…" : reply.body}</div>
              </div>
              {confirmDelete === reply.id ? (
                <div className="om-actions-row" role="group" aria-label={t("deleteConfirm", { name: reply.name })}>
                  <span>{t("deleteConfirm", { name: reply.name })}</span>
                  <button type="button" className="om-button om-button-secondary" disabled={busy} onClick={() => void remove(reply)}>{t("delete")}</button>
                  <button type="button" className="om-button om-button-quiet" disabled={busy} onClick={() => setConfirmDelete(null)}>{t("keep")}</button>
                </div>
              ) : (
                <div className="om-actions-row">
                  <button type="button" className="om-icon-button" aria-label={t("moveUp", { name: reply.name })} disabled={busy || index === 0} onClick={() => void move(index, -1)}><ArrowUp size={14} aria-hidden="true" /></button>
                  <button type="button" className="om-icon-button" aria-label={t("moveDown", { name: reply.name })} disabled={busy || index === scoped.length - 1} onClick={() => void move(index, 1)}><ArrowDown size={14} aria-hidden="true" /></button>
                  <button type="button" className="om-button om-button-secondary" aria-label={t("editNamed", { name: reply.name })} disabled={busy || Boolean(editing)}
                    onClick={() => { setStatus(null); setEditing({ id: reply.id, name: reply.name, body: reply.body, language: reply.language ?? "" }); }}>
                    <Pencil size={14} aria-hidden="true" />{t("edit")}
                  </button>
                  <button type="button" className="om-button om-button-quiet" aria-label={t("deleteNamed", { name: reply.name })} disabled={busy || Boolean(editing)} onClick={() => setConfirmDelete(reply.id)}>
                    <Trash2 size={14} aria-hidden="true" />{t("delete")}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {editing ? (
        <form className="om-saved-reply-form" aria-label={editing.id ? t("editTitle") : t("addTitle")} onSubmit={event => void submit(event)}>
          <label className="om-field">
            <span className="om-label">{t("nameLabel")}</span>
            <input className="om-input" value={editing.name} maxLength={SAVED_REPLY_NAME_MAX} required disabled={busy}
              onChange={event => setEditing({ ...editing, name: event.target.value })} />
          </label>
          <label className="om-field">
            <span className="om-label">{t("bodyLabel")}</span>
            <textarea className="om-textarea" rows={6} value={editing.body} maxLength={SAVED_REPLY_BODY_MAX} required disabled={busy}
              aria-describedby="saved-reply-body-hint" onChange={event => setEditing({ ...editing, body: event.target.value })} />
          </label>
          <p className="om-hint" id="saved-reply-body-hint">
            {t("bodyHint", { token: SAVED_REPLY_NAME_TOKEN, limit: SAVED_REPLY_BODY_MAX.toLocaleString(locale) })}
            {" "}{t("count", { count: editing.body.length.toLocaleString(locale), limit: SAVED_REPLY_BODY_MAX.toLocaleString(locale) })}
          </p>
          <label className="om-field">
            <span className="om-label">{t("languageLabel")}</span>
            <select className="om-input" value={editing.language} disabled={busy} onChange={event => setEditing({ ...editing, language: event.target.value })}>
              <option value="">{t("anyLanguage")}</option>
              {draftingLanguageChoices.map(language => <option key={language} value={language}>{languageLabel(language, locale)}</option>)}
              {editing.language && !draftingLanguageChoices.includes(editing.language) ? <option value={editing.language}>{languageLabel(editing.language, locale)}</option> : null}
            </select>
          </label>
          <div className="om-actions-row">
            <button type="submit" className="om-button om-button-primary" disabled={busy || !saved.loaded}><Save size={14} aria-hidden="true" />{t("save")}</button>
            <button type="button" className="om-button om-button-quiet" disabled={busy} onClick={() => setEditing(null)}>{t("cancel")}</button>
          </div>
        </form>
      ) : (
        <div className="om-actions-row">
          <button type="button" className="om-button om-button-secondary" disabled={busy || !saved.loaded || atLimit}
            onClick={() => { setStatus(null); setEditing({ id: null, name: "", body: "", language: "" }); }}>
            <Plus size={14} aria-hidden="true" />{t("add")}
          </button>
          <span className="om-hint">{t("total", { count: saved.replies.length, limit: SAVED_REPLY_LIMIT })}</span>
        </div>
      )}
    </article>
  );
}

"use client";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { MessageSquareText } from "lucide-react";
import { useTranslations } from "next-intl";
import { useProductTransport } from "@/lib/product-transport/context";
import { loadClientResource, readClientResource, writeClientResource } from "@/lib/client-resource-cache";
import { useAppNavigation } from "@/lib/client-navigation";
import { ActionMenu } from "@/components/manager-workspace/inbox/action-menu";
import { fillSavedReplyBody, insertSavedReplyText, savedRepliesForComposer, suggestedSavedReplyName, SAVED_REPLY_BODY_MAX, SAVED_REPLY_NAME_MAX, type SavedReply, type SavedReplyInput } from "@/lib/email-saved-replies";
const RESOURCE = "email-saved-replies";
const itemClass = "om-button om-button-secondary om-email-card-action";
type SavedRepliesState = { enabled: boolean; replies: SavedReply[] };
type MutationResult = { ok: true; reply?: SavedReply } | { ok: false; status: number; error?: string; code?: string };
/** The owner's saved replies, shared by every editor and the Settings card through the client cache. */
export function useSavedReplies(userId: string, options: { lazy?: boolean } = {}) {
  const { emailTools } = useProductTransport();
  const [state, setState] = useState<SavedRepliesState | undefined>(() => readClientResource<SavedRepliesState>(userId, RESOURCE));
  const [error, setError] = useState(false);
  const [requested, setRequested] = useState(!options.lazy);

  const load = useCallback((force = false) =>
      loadClientResource<SavedRepliesState>(userId, RESOURCE, async signal => {
        const outcome = await emailTools.savedReplies.list(signal);
        if (!outcome.ok) throw new Error(outcome.error ?? "Saved replies could not be loaded.");
        return { enabled: outcome.value.enabled !== false, replies: outcome.value.replies ?? [] };
      }, { force }).then(next => { setState(next); setError(false); }).catch(() => setError(true)),
    [emailTools, userId]);

  useEffect(() => { if (requested) void load(); }, [load, requested]);

  const commit = useCallback((change: (replies: SavedReply[]) => SavedReply[]) => {
    const current = readClientResource<SavedRepliesState>(userId, RESOURCE) ?? state ?? { enabled: true, replies: [] };
    setState(writeClientResource(userId, RESOURCE, { ...current, replies: change(current.replies) }));
  }, [state, userId]);

  const create = useCallback(async (input: SavedReplyInput): Promise<MutationResult> => {
    const outcome = await emailTools.savedReplies.create({ ...input, expectedOwnerId: userId });
    if (!outcome.ok || !outcome.value.reply) return outcome.ok ? { ok: false, status: 500 } : { ok: false, status: outcome.status, error: outcome.error, code: outcome.code };
    const reply = outcome.value.reply;
    commit(replies => [...replies, reply]);
    return { ok: true, reply };
  }, [commit, emailTools, userId]);

  const update = useCallback(async (id: string, input: SavedReplyInput): Promise<MutationResult> => {
    const outcome = await emailTools.savedReplies.update(id, { ...input, expectedOwnerId: userId });
    if (!outcome.ok || !outcome.value.reply) return outcome.ok ? { ok: false, status: 500 } : { ok: false, status: outcome.status, error: outcome.error, code: outcome.code };
    const reply = outcome.value.reply;
    commit(replies => replies.map(entry => entry.id === id ? reply : entry));
    return { ok: true, reply };
  }, [commit, emailTools, userId]);

  const remove = useCallback(async (id: string): Promise<MutationResult> => {
    const outcome = await emailTools.savedReplies.remove(id, userId);
    if (!outcome.ok && outcome.status !== 404) return { ok: false, status: outcome.status, error: outcome.error };
    commit(replies => replies.filter(entry => entry.id !== id));
    return { ok: true };
  }, [commit, emailTools, userId]);

  return {
    enabled: state?.enabled ?? true,
    loaded: state !== undefined,
    replies: state?.replies ?? [],
    error,
    request: () => setRequested(true),
    reload: () => { setError(false); return load(true); },
    create, update, remove,
  };
}
/**
 * Inserts text at the caret of a bare textarea. The composers now use EmailFormatEditor, which
 * inserts through its own replace helper, so this is for any plain textarea that still needs a menu.
 */
export function insertIntoTextarea(ref: RefObject<HTMLTextAreaElement | null>, value: string, setValue: (next: string) => void, inserted: string) {
  const element = ref.current;
  const result = insertSavedReplyText(value, element ? { start: element.selectionStart, end: element.selectionEnd } : null, inserted);
  setValue(result.text);
  requestAnimationFrame(() => {
    if (!element) return;
    element.focus();
    element.setSelectionRange(result.selection.start, result.selection.end);
  });
}
/**
 * The Saved replies menu in a composer toolbar: insert a reply at the caret, save the current text
 * as a new one, or open the Settings card. Replies load on first use, not when the composer opens.
 */
export function SavedRepliesMenu({ userId, accountId, language, recipientName, text, disabled = false, onInsert }: {
  userId: string;
  accountId?: string | null;
  language?: string | null;
  recipientName?: string | null;
  text: string;
  disabled?: boolean;
  onInsert: (text: string) => void;
}) {
  const t = useTranslations("savedReplies");
  const saved = useSavedReplies(userId, { lazy: true });
  const [saving, setSaving] = useState<"form" | "busy" | null>(null);
  const [name, setName] = useState("");
  const [status, setStatus] = useState<{ tone: "status" | "alert"; text: string } | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const requestLoad = saved.request;
  const navigateApp = useAppNavigation();

  useEffect(() => { if (saving === "form") nameInput.current?.focus(); }, [saving]);

  if (saved.loaded && !saved.enabled) return null;
  const offered = savedRepliesForComposer(saved.replies, { accountId, language });
  const announce = (tone: "status" | "alert", message: string) => setStatus({ tone, text: message });

  async function saveCurrent() {
    const trimmed = name.trim();
    if (!trimmed) return;
    setSaving("busy");
    const result = await saved.create({ name: trimmed.slice(0, SAVED_REPLY_NAME_MAX), body: text.slice(0, SAVED_REPLY_BODY_MAX), accountId: accountId ?? null, language: null });
    if (result.ok) {
      setSaving(null);
      announce("status", t("savedAs", { name: trimmed }));
    } else {
      setSaving("form");
      announce("alert", result.code === "limit" || result.status === 409 ? t("limit", { limit: 50 }) : t("saveError"));
    }
  }

  const items = [
    ...(!saved.loaded && !saved.error ? [{ key: "loading", className: itemClass, label: t("loading"), disabled: true, onSelect: () => undefined }] : []),
    ...(saved.error ? [{ key: "error", className: itemClass, label: t("loadError"), onSelect: () => void saved.reload() }] : []),
    ...(saved.loaded && !offered.length ? [{ key: "empty", className: itemClass, label: t("empty"), disabled: true, onSelect: () => undefined }] : []),
    ...offered.map(reply => ({
      key: reply.id,
      className: itemClass,
      label: reply.name,
      title: reply.body.slice(0, 200),
      ariaLabel: t("insertNamed", { name: reply.name }),
      onSelect: () => {
        onInsert(fillSavedReplyBody(reply.body, recipientName));
        setStatus(null);
      },
    })),
    {
      key: "save-current",
      className: itemClass,
      label: t("saveCurrent"),
      disabled: !text.trim() || text.length > SAVED_REPLY_BODY_MAX,
      title: text.length > SAVED_REPLY_BODY_MAX ? t("tooLong", { limit: SAVED_REPLY_BODY_MAX }) : undefined,
      onSelect: () => { setName(suggestedSavedReplyName(text)); setStatus(null); setSaving("form"); },
    },
    { key: "manage", className: itemClass, label: t("manage"), onSelect: () => navigateApp("/settings/email/drafting") },
  ];

  return (
    <span className="om-saved-replies" onPointerDownCapture={requestLoad} onKeyDownCapture={requestLoad} onFocusCapture={requestLoad}>
      <ActionMenu label={t("menu")} dialogLabel={t("menu")} closeLabel={t("close")} disabled={disabled}
        icon={<MessageSquareText size={15} aria-hidden="true" />} items={items} viewportAnchor="start" />
      {saving ? (
        <span className="om-draft-request om-saved-reply-save" role="group" aria-label={t("saveTitle")}>
          <input ref={nameInput} aria-label={t("nameLabel")} value={name} maxLength={SAVED_REPLY_NAME_MAX} disabled={saving === "busy"}
            onChange={event => setName(event.target.value)}
            onKeyDown={event => {
              if (event.key === "Enter") { event.preventDefault(); void saveCurrent(); }
              if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setSaving(null); }
            }} />
          <button type="button" className="om-button om-button-secondary" disabled={saving === "busy" || !name.trim()} onClick={() => void saveCurrent()}>
            {saving === "busy" ? t("saving") : t("save")}
          </button>
          <button type="button" className="om-button om-button-quiet" disabled={saving === "busy"} onClick={() => setSaving(null)}>{t("cancel")}</button>
        </span>
      ) : null}
      {status ? <span role={status.tone} className="om-hint">{status.text}</span> : null}
    </span>
  );
}

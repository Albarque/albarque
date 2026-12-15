"use client";
import { bodyOf } from "@/lib/api/outcome";
import { useProductTransport } from "@/lib/product-transport/context";
import type { RecentLabelPreview as RecentPreview } from "@/lib/email-tools-client";
import { CheckCircle2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import type { EmailLabelSummary } from "@/lib/types";
export function EmailLabelRecentReview({ label, postCreate = false, onPostCreateDismiss }: {
  label: EmailLabelSummary;
  postCreate?: boolean;
  onPostCreateDismiss?: () => void;
}) {
  const { emailTools } = useProductTransport();
  const t = useTranslations("route.email.recentReview");
  const locale = useLocale();
  const isZh = locale.toLowerCase().startsWith("zh");
  const [preview, setPreview] = useState<RecentPreview | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  async function review() {
    setBusy(true);
    setStatus("");
    try {
      const response = await emailTools.labels.previewRecent(label.id);
      const body = bodyOf(response);
      if (!response.ok || !body.preview) throw new Error(body.error ?? t("couldNotReview"));
      setPreview(body.preview);
      setSelected(body.preview.messages.map((message) => message.id));
      onPostCreateDismiss?.();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : t("couldNotReview"));
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!preview || selected.length === 0) return;
    setBusy(true);
    setStatus("");
    try {
      const response = await emailTools.labels.applyPreview(label.id, { messageIds: selected, definition: preview.definition });
      const body = bodyOf(response);
      if (!response.ok || !body.result || !Array.isArray(body.result.appliedMessageIds)) throw new Error(body.error ?? t("couldNotApply"));
      const appliedIds = new Set(body.result.appliedMessageIds);
      const remainingMessages = preview.messages.filter((message) => !appliedIds.has(message.id));
      setPreview((current) => current ? { ...current, matched: remainingMessages.length, messages: remainingMessages } : current);
      setSelected((current) => current.filter((messageId) => !appliedIds.has(messageId)));
      setStatus(`${t("applied")} ${body.result.applied} ${body.result.applied === 1 ? t("email") : t("emails")}. ${remainingMessages.length === 0 ? t("noRemaining") : ""}`.trim());
    } catch (error) {
      setStatus(error instanceof Error ? error.message : t("couldNotApply"));
    } finally {
      setBusy(false);
    }
  }

  if (!preview && postCreate) return <div className="om-category-post-create" role="status">
    <CheckCircle2 size={20} />
    <div><strong>{t("createdTitle")}</strong><p>{t("createdBody")}</p><p className="om-hint">{t("autoApplyHint")}</p></div>
    <div className="om-actions-row">
      <button type="button" className="om-button om-button-primary" disabled={busy} onClick={() => void review()}>{busy ? t("reviewing") : t("review")}</button>
      <button type="button" className="om-button om-button-secondary" disabled={busy} onClick={onPostCreateDismiss}>{t("notNow")}</button>
    </div>
    {status ? <p className="om-hint" role="alert">{status}</p> : null}
  </div>;

  if (!preview) return <div className="om-category-recent-review">
    <p className="om-hint">{t("autoApplyHint")}</p>
    <button type="button" className="om-button om-button-secondary" disabled={busy} onClick={() => void review()}>{busy ? t("reviewing") : t("review")}</button>
    {status ? <p className="om-hint" role="status">{status}</p> : null}
  </div>;

  const dateFormatter = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
  return <section className="om-rule-proposal" aria-label={t("review")}>
    <strong>{t("previewHeadline", { matched: preview.matched, scanned: preview.scanned })}</strong>
    <p className="om-hint">{t("autoApplyHint")}</p>
    <p className="om-hint">{t("selectionHint")}</p>
    {preview.messages.length > 0 ? <>
      <div className="om-actions-row">
        <button type="button" className="om-button om-button-secondary" onClick={() => setSelected(preview.messages.map((message) => message.id))}>{t("selectAll")}</button>
        <button type="button" className="om-button om-button-secondary" onClick={() => setSelected([])}>{t("clear")}</button>
      </div>
      <div className="om-category-preview-list">{preview.messages.map((message) => <label key={message.id} className="om-category-preview-row">
        <input type="checkbox" checked={selected.includes(message.id)} onChange={() => setSelected((current) => current.includes(message.id) ? current.filter((id) => id !== message.id) : [...current, message.id])} />
        <span><strong>{message.sender}</strong><small>{message.subject} · {dateFormatter.format(new Date(message.receivedAt))}</small></span>
      </label>)}</div>
      <button type="button" className="om-button om-button-primary" disabled={busy || selected.length === 0} onClick={() => void apply()}>{t("applyToButton", { count: selected.length })}</button>
    </> : <p className="om-category-empty">{t("noMatches")}</p>}
    {status ? <p className="om-hint" role="status">{status}</p> : null}
  </section>;
}

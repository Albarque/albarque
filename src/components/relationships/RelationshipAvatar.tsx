"use client";
import Image from "next/image";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useProductTransport } from "@/lib/product-transport/context";
import { useRef, useState } from "react";
import { ImageUp, RotateCcw, Type } from "lucide-react";
import { useTranslations } from "next-intl";
import type { WorkspaceContact } from "@/lib/types";
export function relationshipInitials(label: string) {
  const initials = label.trim().split(/\s+/).filter(Boolean).slice(0, 2).map(part => Array.from(part)[0]).join("").toUpperCase();
  return initials || "?";
}
export function RelationshipAvatar({
  contact,
  variant,
  editable = false,
  onChanged,
}: {
  contact: WorkspaceContact;
  variant: "card" | "profile";
  editable?: boolean;
  onChanged?: () => Promise<void> | void;
}) {
  const { relationships } = useProductTransport();
  const t = useTranslations("route.relationships.avatar");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [imageFailed, setImageFailed] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const mode = contact.avatarMode ?? "auto";
  const attemptAutomatic = editable && mode === "auto";
  const showImage = !imageFailed && (mode === "manual" ? Boolean(contact.hasManualAvatar) : mode === "auto" && (Boolean(contact.hasAutomaticAvatar) || attemptAutomatic));
  const className = variant === "profile" ? "om-relationship-profile-avatar" : "om-relationship-card-avatar";
  const src = `/api/relationships/${encodeURIComponent(contact.id)}/avatar?v=${encodeURIComponent(contact.avatarUpdatedAt ?? contact.updatedAt)}`;

  if (useInputsChanged(contact.id, contact.avatarUpdatedAt, contact.avatarMode)) { setImageFailed(false); }

  async function postAction(action: "automatic" | "initials") {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await relationships.avatar.choose(contact.id, action);
      const payload = (response.ok ? response.value : response.body) as { error?: string; available?: boolean };
      if (!response.ok) throw new Error(payload.error ?? t("saveError"));
      await onChanged?.();
      if (action === "automatic" && !payload.available) {
        setError(t("automaticUnavailable"));
        setImageFailed(true);
      } else {
        setOpen(false);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  async function upload(file: File | undefined) {
    if (!file || busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await relationships.avatar.upload(contact.id, file);
      const payload = (response.ok ? response.value : response.body) as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? t("uploadError"));
      setImageFailed(false);
      await onChanged?.();
      setOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  const visual = <>
    <span className="om-relationship-avatar-fallback" aria-hidden="true">{relationshipInitials(contact.label)}</span>
    {showImage ? <Image unoptimized width={96} height={96} src={src} alt="" onError={() => setImageFailed(true)} /> : null}
  </>;
  const trigger = editable ? <button type="button" className={`${className} is-editable`} aria-label={variant === "profile" ? t("changeProfilePhoto") : t("changePhoto")} aria-expanded={open} onClick={() => setOpen(value => !value)}>{visual}</button> : <span className={className} aria-hidden="true">{visual}</span>;

  if (!editable) return trigger;

  return <span className="om-relationship-avatar-control" onBlur={event => {
    if (!busy && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }} onKeyDown={event => {
    if (event.key === "Escape" && !busy) setOpen(false);
  }}>
    {trigger}
    {open ? <span className="om-relationship-avatar-menu" role="dialog" aria-label={t("menuLabel")}>
      <label className="om-relationship-avatar-upload">
        <ImageUp size={15} aria-hidden="true" />{t("uploadImage")}
        <input ref={inputRef} type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={event => void upload(event.target.files?.[0])} />
      </label>
      <button type="button" disabled={busy} onClick={() => void postAction("automatic")}><RotateCcw size={15} aria-hidden="true" />{t("useAutomatic")}</button>
      <button type="button" disabled={busy} onClick={() => void postAction("initials")}><Type size={15} aria-hidden="true" />{t("useInitials")}</button>
      {error ? <span role="alert" className="om-relationship-avatar-error">{error}</span> : null}
    </span> : null}
  </span>;
}

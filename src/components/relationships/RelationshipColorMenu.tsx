"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { MoreHorizontal } from "lucide-react";
import { RELATIONSHIP_COLOR_TOKENS, type RelationshipFrameToken, contactColorCss, frameCssVar, normalizeContactColor, relationshipColorTokenValue } from "./relationship-frame-color";
type RelationshipColorMenuProps = {
  contactId: string;
  contactName?: string;
  currentColor: string | null;
  defaultToken: RelationshipFrameToken;
  triggerVariant?: "swatch" | "more";
  onChange: (value: string | null) => Promise<void> | void;
};
export function RelationshipColorMenu({
  contactId,
  contactName,
  currentColor,
  defaultToken,
  triggerVariant = "swatch",
  onChange,
}: RelationshipColorMenuProps) {
  const t = useTranslations("route.relationships.color");
  const tCard = useTranslations("route.relationships.card");
  const tTokens = useTranslations("route.relationships.color.tokens");
  const [open, setOpen] = useState(false);
  const [hex, setHex] = useState(normalizeContactColor(currentColor) ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  if (useInputsChanged(currentColor)) { setHex(normalizeContactColor(currentColor) ?? ""); }

  useEffect(() => {
    if (!open) return undefined;
    function onDocumentClick(event: MouseEvent) {
      if (!wrapperRef.current) return;
      if (!wrapperRef.current.contains(event.target as Node)) setOpen(false);
    }
    function onDocumentKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    }
    document.addEventListener("mousedown", onDocumentClick);
    document.addEventListener("keydown", onDocumentKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocumentClick);
      document.removeEventListener("keydown", onDocumentKeyDown);
    };
  }, [open]);

  const override = contactColorCss(currentColor);

  async function apply(value: string | null) {
    if (value !== null && !relationshipColorTokenValue(value) && !normalizeContactColor(value)) {
      setError(t("invalidHex"));
      return;
    }
    setPending(true);
    setError(null);
    try {
      await onChange(value);
      setOpen(false);
    } catch {
      setError(t("saveFailed"));
    } finally {
      setPending(false);
    }
  }

  const triggerLabel = triggerVariant === "more"
    ? tCard("moreActionsFor", { contactName: contactName ?? contactId })
    : t("changeColorFor", { contactId });

  return (
    <div ref={wrapperRef} className="om-relationship-color-menu">
      <button
        ref={triggerRef}
        type="button"
        className={triggerVariant === "more" ? "om-icon-button om-relationship-card-more" : "om-relationship-color-swatch"}
        aria-label={triggerLabel}
        title={triggerLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        style={triggerVariant === "more" ? undefined : { background: override ?? frameCssVar(defaultToken) }}
        onClick={() => setOpen((value) => !value)}
        disabled={pending}
      >
        {triggerVariant === "more" ? <MoreHorizontal size={19} aria-hidden="true" /> : null}
      </button>
      {open ? (
        <div role="dialog" aria-label={t("dialogLabel")} className="om-relationship-color-popover">
          <div className="om-relationship-color-swatches">
            {RELATIONSHIP_COLOR_TOKENS.map((entry) => (
              <button
                key={entry.token}
                type="button"
                className="om-relationship-color-swatch om-relationship-color-swatch-button"
                style={{ background: entry.cssVar }}
                aria-label={t("useColor", { label: tTokens(entry.token) })}
                aria-pressed={relationshipColorTokenValue(currentColor) === `--${entry.token}`}
                onClick={() => void apply(`--${entry.token}`)}
                disabled={pending}
              />
            ))}
          </div>
          <label className="om-relationship-color-hex">
            <span>{t("customHexLabel")}</span>
            <input
              type="text"
              value={hex}
              placeholder="#aabbcc"
              onChange={(event) => setHex(event.target.value)}
              disabled={pending}
            />
            <button
              type="button"
              className="om-button om-button-secondary om-button-small"
              onClick={() => void apply(hex.trim() || null)}
              disabled={pending}
            >
              {t("apply")}
            </button>
          </label>
          <div className="om-relationship-color-actions">
            <button
              type="button"
              className="om-button om-button-secondary om-button-small"
              onClick={() => void apply(null)}
              disabled={pending || !override}
            >
              {t("reset")}
            </button>
          </div>
          {error ? <p role="alert" className="om-relationship-color-error">{error}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

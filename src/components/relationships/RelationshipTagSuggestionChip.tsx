"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { useState } from "react";
import { Check, X } from "lucide-react";
import { useTranslations } from "next-intl";
import type { RelationshipTagSuggestion } from "@/lib/types";
import { decideProposal } from "../today/proposal-decisions";
import { notifyRelationshipTagsChanged } from "./useRelationshipTags";
export function RelationshipTagSuggestionChip({
  suggestion,
  onResolved,
}: {
  suggestion: RelationshipTagSuggestion;
  onResolved?: () => Promise<void> | void;
}) {
  const { proposals } = useProductTransport();
  const t = useTranslations("route.relationships.tags");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function resolve(action: "approve_selected" | "reject_selected") {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      // A tag decision tells tag lists (and so review projections); it records no Today outcome
      // and does not reload the workspace.
      await decideProposal(proposals, {
        action,
        target: { id: suggestion.proposalId, updatedAt: suggestion.updatedAt },
        selectedMutationIds: [suggestion.id],
        mutationOnly: true,
        destination: "relationships",
      }, { onDecided: () => notifyRelationshipTagsChanged() });
      await onResolved?.();
      setOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="om-relationship-tag-suggestion-wrap">
      <span
        className={`om-relationship-tag-suggestion${open ? " is-open" : ""}`}
        onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget) && !busy) setOpen(false);
        }}
        onKeyDown={event => {
          if (event.key === "Escape" && !busy) setOpen(false);
        }}
      >
        {!open ? <button
          type="button"
          className="om-relationship-tag-suggestion-trigger"
          aria-label={t("reviewSuggestion", { tag: suggestion.tagLabel })}
          title={suggestion.evidence[0] ?? suggestion.reason}
          onClick={() => setOpen(true)}
        >{suggestion.tagLabel}</button> : <>
          <button type="button" disabled={busy} aria-label={t("confirmTag", { tag: suggestion.tagLabel })} onClick={() => void resolve("approve_selected")}><Check size={13} aria-hidden="true" /></button>
          <span>{suggestion.tagLabel}</span>
          <button type="button" disabled={busy} aria-label={t("dismissTag", { tag: suggestion.tagLabel })} onClick={() => void resolve("reject_selected")}><X size={13} aria-hidden="true" /></button>
        </>}
      </span>
      {error ? <span role="alert" className="om-relationship-tag-suggestion-error">{error}</span> : null}
    </span>
  );
}

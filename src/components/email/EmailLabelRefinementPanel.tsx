"use client";
import { bodyOf } from "@/lib/api/outcome";
import { useProductTransport } from "@/lib/product-transport/context";
import { Check, MessageSquareText, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import type { EmailLabelRefinementProposalResult, EmailLabelSummary } from "@/lib/types";
export function EmailLabelRefinementPanel({ label, sourceMessageId, triggerLabel, onApproved }: {
  label: EmailLabelSummary;
  sourceMessageId?: string;
  triggerLabel?: string;
  onApproved?: (proposal: EmailLabelRefinementProposalResult) => void;
}) {
  const { emailTools } = useProductTransport();
  const t = useTranslations("route.email.refinementPanel");
  const defaultTrigger = t("triggerLabel");
  const [open, setOpen] = useState(false);
  const [instruction, setInstruction] = useState("");
  const [proposal, setProposal] = useState<EmailLabelRefinementProposalResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let cancelled = false;
    void emailTools.labels.refinements.pending(label.id)
      .then((response) => {
        const body = bodyOf(response);
        if (!cancelled && response.ok && body.proposals?.[0]) setProposal(body.proposals[0]);
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [label.id, emailTools]);

  async function propose() {
    if (!instruction.trim()) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await emailTools.labels.refinements.propose(label.id, {
        instruction: instruction.trim(),
        ...(sourceMessageId ? { sourceMessageId } : {}),
        clientRequestId: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`
      });
      const body = bodyOf(response);
      if (!response.ok || !body.proposal) throw new Error(body.error ?? "Could not prepare this correction.");
      setProposal(body.proposal);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not prepare this correction.");
    } finally {
      setBusy(false);
    }
  }

  async function finalize(action: "approve" | "reject") {
    if (!proposal?.id) return;
    setBusy(true);
    setError("");
    try {
      const response = await emailTools.labels.refinements.decide(label.id, proposal.id, action);
      const body = bodyOf(response);
      if (!response.ok || !body.proposal) throw new Error(body.error ?? `Could not ${action} this correction.`);
      if (action === "approve") {
        onApproved?.(body.proposal);
        setNotice(t("approvedNotice"));
      }
      setProposal(null);
      setInstruction("");
      setOpen(false);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : `Could not ${action} this correction.`);
    } finally {
      setBusy(false);
    }
  }

  return <section className="om-label-refinement">
    <button type="button" className="om-button om-button-secondary" aria-expanded={open} onClick={() => setOpen((current) => !current)}>
      <MessageSquareText size={15} /> {triggerLabel ?? defaultTrigger}
    </button>
    {open ? <div className="om-label-refinement-composer">
      <label className="om-field">
        <span className="om-label">{t("composerLabel")}</span>
        <textarea className="om-input" rows={3} value={instruction} onChange={(event) => setInstruction(event.target.value)} placeholder={sourceMessageId ? t("composerPlaceholderSource") : t("composerPlaceholder")} />
      </label>
      <p className="om-hint">{t("composerHint")}</p>
      <button type="button" className="om-button om-button-primary" disabled={busy || !instruction.trim()} onClick={() => void propose()}>{busy ? t("preparingButton") : t("prepareButton")}</button>
      {error ? <div className="om-banner om-banner-warning" role="alert">{error}</div> : null}
    </div> : null}
    {proposal ? <RefinementProposal proposal={proposal} busy={busy} onApprove={() => void finalize("approve")} onReject={() => void finalize("reject")} /> : null}
    {notice ? <div className="om-banner om-banner-info" role="status">{notice}</div> : null}
  </section>;
}
function RefinementProposal({ proposal, busy, onApprove, onReject }: {
  proposal: EmailLabelRefinementProposalResult;
  busy: boolean;
  onApprove: () => void;
  onReject: () => void;
}) {
  const t = useTranslations("route.email.refinementPanel");
  const source = proposal.sourceMessageChange;
  return <section className="om-rule-proposal" aria-label={t("proposalAriaLabel")}>
    <strong>{t("proposalTitle")}</strong>
    {proposal.plainLanguageChanges.length > 0 ? <ul>{proposal.plainLanguageChanges.map((change) => <li key={change}>{change}</li>)}</ul> : null}
    {proposal.definitionPatch.definition || proposal.definitionPatch.counterexamples !== undefined ? <div>
      <span className="om-label">{t("definitionLabel")}</span>
      {proposal.definitionPatch.definition ? <p>{proposal.definitionPatch.definition}</p> : null}
      {proposal.definitionPatch.counterexamples !== undefined ? <p>{t("exclusionsLabel")} {proposal.definitionPatch.counterexamples || t("exclusionsNone")}</p> : null}
    </div> : null}
    {source.action !== "none" ? <p><span className="om-label">{t("sourceEmailLabel")}</span>{source.action === "add" ? t("sourceAdd") : t("sourceRemove")} {source.reason}</p> : null}
    {proposal.ruleChanges.length > 0 ? <div><span className="om-label">{t("rulesLabel")}</span><ul>{proposal.ruleChanges.map((change, index) => <li key={change.action === "disable" ? change.ruleId : `${change.condition.type}:${change.condition.value}:${index}`}>{change.summary}</li>)}</ul></div> : null}
    {proposal.preview ? <div>
      <span className="om-label">{t("expectedLabel")}</span>
      <p>{proposal.preview.changes.length === 1
        ? t("expectedCountOne", { count: proposal.preview.changes.length, scanned: proposal.preview.scanned })
        : t("expectedCountOther", { count: proposal.preview.changes.length, scanned: proposal.preview.scanned })}</p>
      {proposal.preview.changes.length > 0 ? <ul>{proposal.preview.changes.map((change) => <li key={change.messageId}>{change.after === "matched" ? t("addAction") : t("removeAction")}: {change.reason}</li>)}</ul> : null}
    </div> : null}
    {proposal.warnings.length > 0 ? <div className="om-banner om-banner-warning">{proposal.warnings.join(" ")}</div> : null}
    <p className="om-hint">{t("appliedHint")}</p>
    <div className="om-actions-row">
      <button type="button" className="om-button om-button-primary" disabled={busy} onClick={onApprove}><Check size={15} /> {t("approveButton")}</button>
      <button type="button" className="om-button om-button-secondary" disabled={busy} onClick={onReject}><X size={15} /> {t("rejectButton")}</button>
    </div>
  </section>;
}

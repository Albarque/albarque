"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import type { DiscoveryApproval, DiscoveryIdea, DiscoveryTicket } from "@/lib/discovery";
import type { ReviewPacketSummary } from "@/lib/types";
import { datedManagerTitle, managerNotesFolder } from "@/lib/manager-note-title";
import { ProposalReviewSheet } from "@/components/manager-workspace/ProposalReviewSheet";
export function DiscoveryNoteReview({ idea, ticket, busy, onCancel, onApprove }: {
  idea: DiscoveryIdea; ticket: DiscoveryTicket; busy: boolean;
  onCancel: () => void; onApprove: (draft: Pick<DiscoveryApproval, "title" | "bodyMd">, edited: boolean) => void;
}) {
  const t = useTranslations("todayDiscovery");
  const target = idea.target;
  const originalTitle = target?.title || (idea.citations[0]?.title || idea.proposal).replace(/\s+/g, " ").slice(0, 120);
  const originalBody = target?.addition ?? [
    "## " + t(idea.kind), idea.proposal, "## " + t("why"), idea.why,
    ...(idea.missing ? ["## " + t("missing"), idea.missing] : []),
  ].join("\n\n");
  const [title, setTitle] = useState(originalTitle);
  const [bodyMd, setBody] = useState(originalBody);
  const fullTitle = target?.title ?? datedManagerTitle(title.trim(), ticket.day);
  const packet: ReviewPacketSummary = {
    id: ticket.evidenceKey, status: "pending", updatedAt: new Date(ticket.expires - 300000).toISOString(),
    title: fullTitle, summary: idea.proposal, reason: idea.why, sourceCount: idea.citations.length,
    mutations: target ? [{ kind: "update_note", id: ticket.evidenceKey, title: fullTitle }] :
      [{ kind: "create_note", id: ticket.evidenceKey, title: fullTitle }],
    dependencies: [], selectedMutationIds: [ticket.evidenceKey], canApproveSelected: !!title.trim() && !!bodyMd.trim(),
  };
  return <div className="om-discovery-note">
    <ProposalReviewSheet packet={packet} embedded busy={busy} focusedConversationKey={null}
      onClose={onCancel} approveLabel={t(target ? "approveAppend" : "saveNote")} dismissLabel={t("cancelNote")}
      editingMutationId={null} editingTitle="" onOpenEmail={() => {}} onEditMutation={() => {}}
      onEditingTitleChange={() => {}} onRevise={() => {}}
      onPatch={action => {
        if (action === "reject") onCancel();
        if (action === "approve_selected" && packet.canApproveSelected && !busy) {
          onApprove({ title: title.trim(), bodyMd }, title.trim() !== originalTitle.trim() || bodyMd !== originalBody);
        }
      }}
      embeddedEditor={<div className="om-discovery-editor">
        {target ? <p>{t("appendWarning", { title: target.title })}</p> : <>
        <p>{t("copyWarning", { folder: managerNotesFolder })}</p>
        <label>{t("noteTitle")}
          <input className="om-input" maxLength={140} value={title} disabled={busy}
            onChange={event => setTitle(event.target.value)} />
        </label>
        </>}
        <label>{t(target ? "addition" : "noteBody")}
          <textarea className="om-input" rows={10} maxLength={8000} value={bodyMd} disabled={busy}
            onChange={event => setBody(event.target.value)} />
        </label>
        <details>
          <summary>{t("evidence")}</summary>
          {idea.citations.map((ref, i) => <blockquote key={i}><strong>#{ref.number} · {ref.title}</strong><p dir="auto">{ref.quote}</p></blockquote>)}
        </details>
      </div>}
    />
  </div>;
}

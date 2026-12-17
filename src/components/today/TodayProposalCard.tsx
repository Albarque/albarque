"use client";
import { useLocale } from "next-intl";
import type { ReactNode } from "react";
import { proposalSubject, type TodayProposalState, type TodayThreadProposal } from "@/lib/today-thread";
import { ProposalKindIcon, proposalKindLabel, proposalStateLabel } from "./today-proposal-labels";
export const proposalCardId = (id: string) => "today-proposal-" + id;
export function ProposalState({ state }: { state: TodayProposalState }) {
  return <span className="om-proposal-state" data-state={state}>{proposalStateLabel(state, useLocale())}</span>;
}
/**
 * One Proposal in a Today item's timeline. Every kind has the same frame, and
 * the card stays where it was made after it is decided. `children` is the
 * review itself, shown only while the Proposal is open.
 */
export function TodayProposalCard({ proposal, selected, onSelect, children }: {
  proposal: TodayThreadProposal; selected?: boolean; onSelect?: () => void; children?: ReactNode;
}) {
  const locale = useLocale();
  const open = proposal.state === "open";
  const title = proposalSubject(proposal.title);
  const format = (value?: string) => value && Number.isFinite(Date.parse(value))
    ? <time dateTime={value}>{new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value))}</time> : null;
  const decidedAt = format(proposal.resolvedAt);
  return <section id={proposalCardId(proposal.id)} className="om-proposal-card" tabIndex={-1}
    data-state={proposal.state} data-selected={selected || undefined} onFocusCapture={onSelect}
    aria-label={[proposalKindLabel(proposal.kind, locale), title, proposalStateLabel(proposal.state, locale)].join(", ")}>
    <header>
      <ProposalKindIcon kind={proposal.kind} />
      <strong>{proposalKindLabel(proposal.kind, locale)}</strong>
      {format(proposal.at)}
      <ProposalState state={proposal.state} />
    </header>
    {open ? children : <div className="om-proposal-card-decided">
      <h3>{title}</h3>
      {proposal.summary && proposal.summary !== title && <p>{proposal.summary}</p>}
      {decidedAt && <p>{proposalStateLabel(proposal.state, locale)} · {decidedAt}</p>}
    </div>}
  </section>;
}

"use client";
import { useLocale } from "next-intl";
import { localizedCopy } from "@/lib/preferences";
import { proposalSubject, type TodayThreadProposal } from "@/lib/today-thread";
import { ProposalState } from "./TodayProposalCard";
import { ProposalKindIcon } from "./today-proposal-labels";
/** Every Proposal in a Today item, so none is lost when its card scrolls out of view. */
export function TodayProposalList({ proposals, selectedId, onJump }: {
  proposals: TodayThreadProposal[]; selectedId?: string; onJump: (id: string) => void;
}) {
  const locale = useLocale();
  const heading = localizedCopy(locale, "Proposals", "建议", "提案");
  return <nav className="om-proposal-list" aria-label={heading}>
    <h3>{heading} <span>{proposals.length}</span></h3>
    <ul>
      {proposals.map(proposal => <li key={proposal.id}>
        <button type="button" aria-current={proposal.id === selectedId || undefined} onClick={() => onJump(proposal.id)}>
          <ProposalKindIcon kind={proposal.kind} size={15} />
          <span className="om-proposal-list-title">{proposalSubject(proposal.title)}</span>
          <ProposalState state={proposal.state} />
        </button>
      </li>)}
    </ul>
  </nav>;
}

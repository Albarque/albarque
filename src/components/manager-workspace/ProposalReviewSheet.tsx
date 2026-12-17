"use client";
import { LinkExisting } from "./LinkExisting";
import { SuggestionConflictReview } from "./SuggestionConflictReview";
import { SuggestionIdentityReview } from "./SuggestionIdentityReview";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { TodayEventProposal, type ProposalEdit } from "./TodayEventProposal";
import { CalendarPlus, ChevronDown, Mail, MoreHorizontal, X } from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useAssistantIdentity } from "../primitives/assistant-identity";
import { CalendarProposalColor } from "./CalendarProposalColor";
import { formatRelativeDate } from "@/components/manager-desk/helpers";
import { RelationshipSourceEvidence, relationshipPacketSources } from "./RelationshipSourceEvidence";
import { groupProposalEvidence, parseEmailEvidenceExcerpt } from "@/lib/proposal-evidence";
import { reviewHref } from "@/lib/contextual-review";
import { mutationActionLabel, mutationDisplay } from "@/lib/review-mutation-display";
import type { CalendarReviewEvent, ReviewNoteSnapshot, ReviewPacketSummary } from "@/lib/types";
import { diffLines, foldUnchanged } from "@/lib/line-diff";
type PacketAction =
  | "approve_selected"
  | "link_existing"
  | "reject"
  | "suppress_similar"
  | "update_selection"
  | "update_item"
  | "merge"
  | "keep_separate";
type PacketMutation = ReviewPacketSummary["mutations"][number];
const sectionOrderKeys = [
  "projects",
  "tasks",
  "opportunities",
  "relationships",
  "affiliations",
  "calendar",
  "notesKnowledge",
  "other",
] as const;
export function ProposalReviewSheet({
  packet,
  focusedConversationKey,
  queueActions,
  today = false,
  onCancelEdit,
  contextual = false,
  linkWorkspace, duplicateHint,
  embedded = false,
  embeddedEditor,
  fullEvidence = false,
  suspended = false,
  approveLabel,
  dismissLabel,
  approvalBlocked = false,
  contactCard,
  suppressing = false,
  busy,
  editingMutationId,
  editingTitle,
  onClose,
  onRefresh,
  onOpenEmail,
  onEditMutation,
  onEditingTitleChange,
  onPatch,
  onRevise,
}: {
  packet: ReviewPacketSummary;
  focusedConversationKey: string | null;
  queueActions?: React.ReactNode;
  today?: boolean;
  onCancelEdit?: () => void;
  contextual?: boolean;
  linkWorkspace?: import("@/lib/types").Workspace;
  duplicateHint?: string;
  embedded?: boolean;
  embeddedEditor?: ReactNode;
  fullEvidence?: boolean;
  suspended?: boolean;
  approveLabel?: string;
  dismissLabel?: string;
  approvalBlocked?: boolean;
  contactCard?: { hideApproval: boolean; render: (evidence: ReactNode) => ReactNode };
  suppressing?: boolean;
  busy: boolean;
  editingMutationId: string | null;
  editingTitle: string;
  onClose: () => void;
  onRefresh?: (proposalId?: string) => void | Promise<void>;
  onOpenEmail: (emailId: string) => void;
  onEditMutation: (mutationId: string, title: string) => void;
  onEditingTitleChange: (title: string) => void;
  onPatch: (
    action: PacketAction,
    selectedMutationIds?: string[],
    item?: ProposalEdit,
    proposalAction?: { linkId?: string; linkVersion?: string; linkMutationId?: string; matchId?: string; candidateProposalId?: string; acceptedDependencyProposalIds?: string[] },
  ) => void;
  onRevise: (feedback: string) => void;
}) {
  const sheetRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const [revisionFeedback, setRevisionFeedback] = useState("");

  useEffect(() => {
    if (suspended || embedded) return;
    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    closeButtonRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab" || !sheetRef.current) return;
      const focusable = Array.from(
        sheetRef.current.querySelectorAll<HTMLElement>(
          "button:not([disabled]), summary, [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])",
        ),
      ).filter(element => {
        const collapsed = element.closest("details:not([open])");
        return !collapsed || element.parentElement === collapsed && element.matches("summary");
      });
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      previousFocus?.focus();
    };
  }, [onClose, suspended, embedded]);

  const sources = embedded ? relationshipPacketSources(packet) : packet.proposalSources ?? [];
  const evidence = groupProposalEvidence(sources, packet.fieldEvidence ?? []);
  const requiredReviews = (packet.proposalDependencies ?? []).filter(d => d.relation === "requires" && d.status !== "approved");
  const source = packet.source?.email;
  const [showContactSelection] = useState(() => packet.mutations.length === 1 && packet.mutations[0].kind === "create_contact" && !packet.selectedMutationIds.includes(packet.mutations[0].id));
  const t = useTranslations("route.proposals");
  const locale=useLocale();
  const {name:managerName}=useAssistantIdentity(locale);
  const tActions = useTranslations("route.proposals.mutationActions");
  const tFallback = useTranslations("route.proposals.mutationFallbackTitles");
  const visibleMutationGroups = groupMutations(packet.mutations, (key) => t(`sections.${key}`));
  const emailSources = proposalEmailSources(packet);
  const fieldQuotes = groupFieldQuotesByEmail(evidence.fields, emailSources);
  const format = useFormatter();
  const calendarChange = packet.mutations.length === 1 && packet.mutations[0].kind === "update_calendar_item" &&
    !(packet.knowledgeSuggestions ?? []).some(item => item.status === "suggested") ? packet.mutations[0] : undefined;
  const actions = useTranslations("managerConversation.updates.actions");
  const single = today && embedded && !contactCard && !calendarChange && !packet.duplicateGroup && !embeddedEditor &&
    packet.mutations.length === 1 && !packet.knowledgeSuggestions?.some(entry => entry.status === "suggested")
    ? packet.mutations[0] : undefined;
  const Revision = today ? "details" : "section";
  const RevisionTitle = today ? "summary" : "div";
  const singleAction = single?.kind === "create_calendar_item" ? actions("add.calendar")
    : single?.kind === "create_task" ? actions("add.task")
    : single && tActions.has(single.kind) ? tActions(single.kind) : undefined;
  const Row = single ? "div" : "label";
  const event = single?.kind === "create_calendar_item" ? single.calendarItem : undefined;
  const sourceCount = packet.proposalSources ? evidence.sources.length : packet.sourceCount ?? 0;
  const hasEvidence = sourceCount || packet.reason || packet.summary || source?.overview || source?.id ||
    packet.source?.messageId || packet.fieldEvidence?.length || packet.confidence !== undefined;
  const conversationKeys = proposalConversationKeys(packet);
  // The server refuses a note edit whose note changed or went away; say so before the click.
  const staleNoteEdit = Boolean(packet.currentNotes) && packet.mutations.some(mutation => mutation.kind === "update_note" &&
    packet.selectedMutationIds.includes(mutation.id) && (packet.currentNotes!.find(note => note.id === mutation.noteId)?.changed ?? true));
  const focusedSources = focusedConversationKey
    ? emailSources.filter((item) => item.conversationKey === focusedConversationKey)
    : [];
  const otherConversationCount = focusedConversationKey
    ? Math.max(0, conversationKeys.length - 1)
    : 0;
  const tConfidence = useTranslations("route.proposals");
  const callT = (key: string, params?: Record<string, unknown>) => t(key as never, params as never);
  const contact = contactCard ? packet.mutations[0] : undefined;
  const contactContext = contact?.kind === "create_contact"
    ? contact.contact?.relationshipSummary
    : contact?.patch?.relationshipSummary ?? contact?.reconciliationCandidate?.relationshipSummary;
  const contactQuotes = [...new Set([
    contactContext, contact?.contactReconciliation?.reason, ...(contact?.evidence ?? []),
  ].filter((quote): quote is string => !!quote && quote !== packet.reason &&
    !(packet.fieldEvidence ?? []).some(item => item.excerpt === quote)))];
  const sourceEvidence = <>
          <section className="om-proposal-evidence">
            <div className="om-proposal-evidence-heading">
              {!single && <span>{t("title")}</span>}
              {packet.confidence !== undefined ? (
                <strong>
                  {tConfidence("confidenceLabel.confidenceLabel", { percent: Math.round(packet.confidence * 100) } as never)}
                </strong>
              ) : null}
            </div>
            <p>{packet.reason || source?.overview || packet.summary}</p>
            {source?.overview && packet.reason && source.overview !== packet.reason ? (
              <p className="quiet">{source.overview}</p>
            ) : null}
            {source?.id || packet.source?.messageId ? (
              <button
                type="button"
                className="om-button om-button-secondary"
                onClick={() =>
                  onOpenEmail(source?.id ?? packet.source?.messageId ?? "")
                }
              >
                <Mail size={14} />
                {t("openEmail")}
              </button>
            ) : null}
          </section>
          {focusedConversationKey ? (
            <section className="om-proposal-focus-summary" aria-label={t("focusedSourceConversation")}>
              <span>
                {t.rich("reviewingEvidence", {
                  subject: focusedSources[0]?.subject ?? t("focusedFallback"),
                  strong: (chunks) => <strong>{chunks}</strong>
                })}
              </span>
              <p className="quiet">
                {otherConversationCount === 1
                  ? t("supportedByOther", { count: otherConversationCount })
                  : t("supportedByOtherPlural", { count: otherConversationCount })}
              </p>
              {focusedSources[0] ? (
                <button type="button" className="om-button om-button-secondary" onClick={() => onOpenEmail(focusedSources[0].id)}>
                  <Mail size={14} />
                  {t("previewFocusedEmail")}
                </button>
              ) : null}
            </section>
          ) : null}
          {(packet.proposalSources ?? []).length > 0 ? (
            <section className="om-proposal-sheet-section" aria-label={t("sourcesTitle")}>
              <div className="om-review-section-title">{t("sourcesTitle")}</div>
              <ul className="om-review-why">
                {evidence.sources.map(({ source: item }) => {
                  const emailId = item.emailMessageId;
                  return (
                    <li key={item.id}>
                      {emailId ? (
                        <button type="button" className="om-button om-button-ghost" onClick={() => onOpenEmail(emailId)}>
                          <Mail size={13} />
                          {item.label}
                        </button>
                      ) : item.sourceKey?.startsWith("memory:") && item.sourceId ? (
                        <a href={`/knowledge?view=memory&memoryView=review&memoryEntry=${encodeURIComponent(item.sourceId)}`}>{item.label}</a>
                      ) : (
                        <span>{item.label}</span>
                      )}
                      {item.subject ? <span className="quiet"> · {item.subject}</span> : null}
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
          {(packet.fieldEvidence ?? []).length > 0 ? (
            <section className="om-proposal-sheet-section" aria-label={t("fieldEvidence")}>
              <div className="om-review-section-title">{t("fieldEvidence")}</div>
              <ul className="om-review-why om-field-evidence-list">
                {fieldQuotes.map(([key, { email, quotes }]) => {
                  if (!email) return <li key={key}><q>{[...quotes][0]}</q></li>;
                  const receivedAt = email.receivedAt ? new Date(email.receivedAt) : undefined;
                  return (
                    <li key={key}>
                      <button type="button" className="om-button om-button-secondary om-field-evidence-email" onClick={() => onOpenEmail(email.id)}>
                        <Mail size={14} aria-hidden="true" />
                        <span className="om-field-evidence-attribution">
                          <span>{email.sender || t("sourceEmail")}</span>
                          {receivedAt && Number.isFinite(receivedAt.getTime()) ? (
                            <time dateTime={email.receivedAt}>{format.dateTime(receivedAt, { dateStyle: "medium", timeStyle: "short" })}</time>
                          ) : null}
                        </span>
                      </button>
                      <ul className="om-field-evidence-quotes">
                        {[...quotes].map(quote => <li key={quote}><q>{quote}</q></li>)}
                      </ul>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
  </>;
  const relationshipEvidence = embedded ? (
    <RelationshipSourceEvidence
      sources={sources}
      fields={(packet.fieldEvidence ?? []).filter(item => !item.mutationId || packet.mutations.some(mutation => mutation.id === item.mutationId))}
      excerpts={packet.mutations.flatMap(mutation => mutation.evidence ?? [])}
      onOpenEmail={onOpenEmail}
    />
  ) : null;
  const suppressButton = packet.source?.type === "email" ? (
    <button type="button" className={"om-button " + (contactCard || calendarChange ? "om-button-quiet" : "om-button-secondary")}
      aria-label={t(suppressing ? "preventRepeatsPending" : "suppressSimilar")} disabled={busy} aria-busy={suppressing} onClick={() => onPatch("suppress_similar")}>
      <span role={suppressing ? "status" : undefined}>{t(suppressing ? "preventRepeatsPending" : "suppressSimilar")}</span>
    </button>
  ) : null;
  return (
    <div hidden={suspended} inert={suspended}>
      {!embedded ? <div className="om-sheet-overlay om-proposal-sheet-overlay" aria-hidden="true" onClick={onClose} /> : null}
      <aside
        ref={sheetRef}
        className={"om-sheet om-proposal-sheet om-proposal-review-sheet" + (contactCard ? " om-contact-suggestion-sheet" : "") + (embedded ? " om-embedded-review" : "")}
        data-today-review={today || undefined}
        data-single={single ? "true" : undefined}
        role={embedded ? undefined : "dialog"}
        aria-modal={embedded ? undefined : true}
        aria-labelledby={single ? undefined : `proposal-sheet-title-${packet.id}`}
        aria-label={single ? canonicalProposalTitle(packet, callT) : undefined}
      >
        {!single && <header className="om-sheet-header om-proposal-sheet-header">
          {contactCard ? (
            <h2 id={"proposal-sheet-title-" + packet.id}>{t("contactSuggestion")}</h2>
          ) : calendarChange ? <h2 id={`proposal-sheet-title-${packet.id}`}>{t("calendarChange.title")}</h2> : <div>
            <span className="om-proposal-board-kicker">
              {packet.mutations[0]
                ? mutationActionLabel(packet.mutations[0].kind, (k) => tActions(k as never))
                : t("proposalKicker")}
            </span>
            <h2 id={`proposal-sheet-title-${packet.id}`}>
              {canonicalProposalTitle(packet, callT)}
            </h2>
            {(!today || sourceCount > 0) && <p className="quiet">
              {t("integratedSources", { count: sourceCount })}
              {packet.proposalRevision ? ` · ${t("revision", { n: packet.proposalRevision })}` : ""}
            </p>}
          </div>}
          {!embedded ? <button
            ref={closeButtonRef}
            type="button"
            className="om-icon-button"
            aria-label={t("sheetCloseAria")}
            onClick={onClose}
          >
            <X size={16} />
          </button> : null}
        </header>}
        <div className="om-sheet-body om-proposal-sheet-body">
          {embedded && embeddedEditor ? embeddedEditor : packet.duplicateGroup ? <SuggestionIdentityReview group={packet.duplicateGroup} onRefresh={() => onRefresh?.(packet.id)} onOpenEmail={onOpenEmail} onDecided={id => onRefresh?.(id)}/> : <>
          {packet.identityConflicts?.length ? <SuggestionConflictReview proposalId={packet.id} updatedAt={packet.updatedAt} conflicts={packet.identityConflicts} onSaved={() => onRefresh?.(packet.id)}/> : null}

          {!contactCard ? queueActions : null}
          {calendarChange && (
            <CalendarChangeComparison
              current={packet.currentCalendarItems?.find(event => event.id === calendarChange.calendarItemId)}
              patch={calendarChange.patch}
              format={format}
              timeZone={packet.calendarTimeZone}
              t={callT}
            />
          )}
          {contactCard ? contactCard.render(
            <details className="contact-suggestion-evidence">
              <summary>
                <Mail size={16} aria-hidden="true" />
                <span>{t("sourceEvidence")}</span>
                {evidence.sources.length || packet.sourceCount ? (
                  <span className="quiet">{t("contactEvidenceCount", { count: evidence.sources.length || packet.sourceCount || 0 })}</span>
                ) : null}
                <ChevronDown size={16} className="contact-suggestion-chevron" aria-hidden="true" />
              </summary>
              <div className="contact-suggestion-evidence-body">
                {embedded && !fullEvidence ? relationshipEvidence : <>{sourceEvidence}
                  {contactQuotes.length > 0 ? <ul className="om-review-why">{contactQuotes.map(quote => <li key={quote}>{quote}</li>)}</ul> : null}
                </>}
              </div>
            </details>
          ) : calendarChange || single ? null : embedded && !fullEvidence ? relationshipEvidence : sourceEvidence}
          {contactCard ? queueActions : null}
          {(packet.proposalDependencies ?? []).length > 0 ? (
            <section className="om-proposal-sheet-section" aria-label={t("relatedProposals")}>
              <div className="om-review-section-title">{t("relatedProposals")}</div>
              {contextual && requiredReviews.length > 0 ? <p role="status">{t(requiredReviews.some(d => !d.status || ["rejected", "superseded"].includes(d.status)) ? "requiredProposalBlocked" : "reviewRequiredBeforeApproval")}</p> : null}
              <ul className="om-review-why">
                {(packet.proposalDependencies ?? []).map((item) => (
                  <li key={item.id}>
                    {item.relation === "requires" ? t("requires") : t("relatedTo")}{" "}
                    <strong>{item.title?.trim() || t("requiredProposalUnavailable")}</strong>
                    {item.status ? <span> · {t(`dependencyStatuses.${item.status}`)}</span> : null}
                    {contextual && item.relation === "requires" && ["pending", "partially_approved"].includes(item.status ?? "") ? <>{" · "}<a href={item.destination ? reviewHref(item.destination, item.dependsOnProposalId) : `/proposals?proposal=${encodeURIComponent(item.dependsOnProposalId)}`}>{t("reviewRequiredProposal")}</a></> : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {(packet.conflicts ?? []).length > 0 ? (
            <section className="om-proposal-sheet-section" aria-label={t("conflictingEvidence")}>
              <div className="om-review-section-title">{t("conflictingEvidence")}</div>
              <p className="om-review-why">{t("conflictingEvidenceHint")}</p>
              <ul className="om-review-why">
                {(packet.conflicts ?? []).map((item, index) => (
                  <li key={item.field + index}>
                    <strong>{t.has(`conflictFields.${item.field}`) ? t(`conflictFields.${item.field}`) : item.field}</strong>: “{displayEvidenceValue(item.existingValue, t("emptyValue"))}” {t("versus")} “{displayEvidenceValue(item.incomingValue, t("emptyValue"))}”
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {(packet.possibleDuplicates ?? []).filter((item) => item.status === "possible").length > 0 ? (
            <section className="om-proposal-sheet-section" aria-label={t("possibleDuplicates")}>
              <div className="om-review-section-title">{t("possibleDuplicates")}</div>
              {(packet.possibleDuplicates ?? [])
                .filter((item) => item.status === "possible")
                .map((item) => (
                  <div key={item.id} className="om-object-row">
                    <div className="om-object-row-body">
                      <div className="om-object-row-title">{item.candidateTitle ?? item.candidateProposalId}</div>
                      <p className="quiet">{item.reason}</p>
                      <div className="om-row-actions">
                        <button type="button" className="om-button om-button-primary" disabled={busy} onClick={() => onPatch("merge", undefined, undefined, { matchId: item.id, candidateProposalId: item.candidateProposalId })}>
                          {t("merge")}
                        </button>
                        <button type="button" className="om-button om-button-secondary" disabled={busy} onClick={() => onPatch("keep_separate", undefined, undefined, { matchId: item.id })}>
                          {t("keepSeparate")}
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
            </section>
          ) : null}
          {(packet.knowledgeSuggestions ?? []).filter(
            (entry) => entry.status === "suggested",
          ).length > 0 ? (
            <section
              className="om-proposal-sheet-section"
              aria-label={t("knowledgeTitle")}
            >
              <div className="om-review-section-title">{t("knowledgeTitle")}</div>
              <div className="om-object-list">
                {(packet.knowledgeSuggestions ?? [])
                  .filter((entry) => entry.status === "suggested")
                  .map((entry) => (
                    <div key={entry.id} className="om-object-row">
                      <div className="om-object-row-body">
                        <div className="om-object-row-kicker">
                          {t("saveKnowledge")}
                        </div>
                        <div className="om-object-row-title">
                          {entry.topicTitle ||
                            entry.sourceLabel ||
                            t("knowledgeDefaultTitle")}
                        </div>
                        <p className="quiet">{entry.bodyMd}</p>
                        {entry.reason ? (
                          <div className="om-object-row-meta">
                            {entry.reason}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  ))}
              </div>
            </section>
          ) : null}
          {calendarChange && <>
            <div className="om-calendar-change-controls">
              {!packet.selectedMutationIds.includes(calendarChange.id) && (
                <label><input type="checkbox" checked={false} disabled={busy} onChange={() => onPatch("update_selection", [calendarChange.id])} />{t("calendarChange.include")}</label>
              )}
              {editingMutationId === calendarChange.id ? (
                <form onSubmit={event => {
                  event.preventDefault();
                  onPatch("update_item", undefined, { mutationId: calendarChange.id, title: editingTitle.trim() });
                }}>
                  <input className="om-input" aria-label={t("calendarChange.eventTitle")} value={editingTitle} onChange={event => onEditingTitleChange(event.target.value)} />
                  <button className="om-button om-button-secondary" disabled={busy || !editingTitle.trim()}>{t("calendarChange.saveTitle")}</button>
                </form>
              ) : packet.status === "pending" || packet.status === "partially_approved" ? (
                <button type="button" className="om-button om-button-ghost" disabled={busy} onClick={() => onEditMutation(calendarChange.id, canonicalProposalTitle(packet, callT))}>{t("calendarChange.editTitle")}</button>
              ) : null}
            </div>
            {calendarChange.patch?.colorId && <CalendarProposalColor title={calendarChange.patch.title ?? canonicalProposalTitle(packet, callT)} colorId={calendarChange.patch.colorId} />}
            <CalendarChangeSources evidence={evidence} emails={emailSources.length || !packet.source?.messageId ? emailSources : [{ id: packet.source.messageId, subject: t("openEmail"), sender: "" }]} extraQuotes={calendarChange.evidence ?? []} onOpenEmail={onOpenEmail} t={callT} />
          </>}
          {single && event && <TodayEventProposal key={single.id} event={event} title={canonicalProposalTitle(packet, callT)}
            timeZone={packet.calendarTimeZone || Intl.DateTimeFormat().resolvedOptions().timeZone}
            busy={busy} editing={editingMutationId === single.id} onCancel={onCancelEdit}
            onEdit={() => onEditMutation(single.id, canonicalProposalTitle(packet, callT))}
            onSave={(title, schedule) => onPatch("update_item", undefined, { mutationId: single.id, title, schedule })} />}
          {single && event && packet.dependencies.filter(d => d.mutationId === single.id && (d.missingSelectedDependencyIds.length || single.dependsOnMutationIds?.length)).map(d =>
            <div className="quiet" key={d.mutationId}>{dependencyDescription(packet, d, callT)}
              {d.selected && d.missingSelectedDependencyIds.length > 0 && t("selectRelatedFirst")}
            </div>)}
          {!event && !calendarChange && visibleMutationGroups.filter(() => contactCard
            ? !contactCard.hideApproval && !packet.selectedMutationIds.includes(packet.mutations[0].id)
            // A single Today card has no header, so this row is its only title.
            : single || !(contextual && packet.mutations.length === 1 && packet.mutations[0].kind === "create_contact" && packet.selectedMutationIds.includes(packet.mutations[0].id) && !showContactSelection)
          ).map((group) => (
            <section
              key={group.label}
              className="om-proposal-sheet-section"
              aria-label={group.label}
            >
              {!single && <div className="om-review-section-title">{group.label}</div>}
              <div className="om-object-list">
                {group.items.map((mutation) => {
                  const shown = mutationDisplay(mutation, (k) => tActions(k as never), (k) => tFallback(k as never), (params) => tConfidence("confidenceLabel.confidenceLabel", params as never));
                  // A note edit is named by the note it changes.
                  const editedNote = mutation.kind === "update_note" ? packet.currentNotes?.find(note => note.id === mutation.noteId) : undefined;
                  const display = editedNote ? { ...shown, title: mutation.patch?.title ?? editedNote.title } : shown;
                  const dependency = packet.dependencies.find(
                    (item) => item.mutationId === mutation.id,
                  );
                  const blocked =
                    dependency &&
                    dependency.selected &&
                    dependency.missingSelectedDependencyIds.length > 0;
                  const dependencyText = dependency
                    ? dependencyDescription(packet, dependency, callT)
                    : "";
                  return (
                    <Row key={mutation.id} className="om-object-row">
                      {!single && <input aria-label={today ? display.title : undefined} disabled={busy}
                        checked={packet.selectedMutationIds.includes(
                          mutation.id,
                        )}
                        type="checkbox"
                        onChange={(event) => {
                          const selected = event.target.checked
                            ? [...packet.selectedMutationIds, mutation.id]
                            : packet.selectedMutationIds.filter(
                                (id) => id !== mutation.id,
                              );
                          onPatch("update_selection", selected);
                        }}
                      />}
                      <div className="om-object-row-body">
                        <div className="om-object-row-kicker">
                          {display.action}
                        </div>
                        {editingMutationId === mutation.id ? (
                          <span className="om-proposal-item-editor">
                            <input
                              aria-label={t("proposalTitleFieldAria", { title: display.title })}
                              className="om-input"
                              value={editingTitle}
                              onChange={(event) =>
                                onEditingTitleChange(event.target.value)
                              }
                            />
                            <button
                              type="button"
                              className="om-button om-button-secondary"
                              disabled={busy || !editingTitle.trim()}
                              onClick={() =>
                                onPatch("update_item", undefined, {
                                  mutationId: mutation.id,
                                  title: editingTitle,
                                })
                              }
                            >
                              {t("save")}
                            </button>
                            {today && <button type="button" className="om-button om-button-quiet" disabled={busy} onClick={onCancelEdit}>{actions("cancel")}</button>}
                          </span>
                        ) : (
                          <div className="om-object-row-title" role={single ? "heading" : undefined} aria-level={single ? 3 : undefined}>
                            {display.title}
                          </div>
                        )}
                        {display.summary ? (
                          <div className="om-object-row-meta">
                            {display.summary}
                          </div>
                        ) : null}
                        {proposalBrief(mutation, packet, callT, locale, format).length ? (
                          <dl className="om-proposal-item-brief">
                            {proposalBrief(mutation, packet, callT, locale, format).map((item) => (
                              <div key={item.label}>
                                <dt>{item.label}</dt>
                                <dd>{item.value}</dd>
                              </div>
                            ))}
                          </dl>
                        ) : null}
                        {dependencyText ? (
                          <div className="om-object-row-meta">
                            {dependencyText}
                          </div>
                        ) : null}
                        {blocked ? (
                          <div className="om-object-row-meta">
                            {t("selectRelatedFirst")}
                          </div>
                        ) : null}
                        {mutation.kind === "update_note" && mutation.noteId ? (
                          <NoteChangeComparison current={packet.currentNotes?.find(note => note.id === mutation.noteId)} patch={mutation.patch} t={callT} />
                        ) : null}
                        {mutation.kind === "create_calendar_item" && mutation.calendarItem ? (
                          <CalendarProposalColor title={editingMutationId === mutation.id ? editingTitle : mutation.calendarItem.title ?? display.title} colorId={mutation.calendarItem.colorId} />
                        ) : mutation.kind === "update_calendar_item" && mutation.patch?.title ? (
                          <CalendarProposalColor title={editingMutationId === mutation.id ? editingTitle : mutation.patch.title} colorId={mutation.patch.colorId} />
                        ) : null}
                        {mutation.reason || mutation.evidence?.length ? (
                          <details className="om-review-why">
                            <summary>{t("why")}</summary>
                            {mutation.reason ? <p>{mutation.reason}</p> : null}
                            {mutation.evidence?.length ? (
                              <ul>
                                {mutation.evidence.map((item) => (
                                  <li key={item}>{item}</li>
                                ))}
                              </ul>
                            ) : null}
                          </details>
                        ) : null}
                        {editingMutationId !== mutation.id && !(contextual && mutation.kind === "create_contact") ? (
                          <button
                            type="button"
                            className="om-button om-button-ghost"
                            onClick={() =>
                              onEditMutation(mutation.id, display.title)
                            }
                          >
                            {t("edit")}
                          </button>
                        ) : null}
                      </div>
                    </Row>
                  );
                })}
              </div>
            </section>
          ))}
          {single && !packet.selectedMutationIds.includes(single.id) && <label>
            <input type="checkbox" disabled={busy} checked={false} onChange={() => onPatch("update_selection", [single.id])} />
            {t("calendarChange.include")}
          </label>}
          {single && !!(hasEvidence || (event && (single.reason || single.evidence?.length || single.confidence !== undefined))) &&
            <details className="om-today-evidence">
              <summary>{t("sourceEvidence")}{sourceCount > 0 && " · " + sourceCount}</summary>
              {!!hasEvidence && sourceEvidence}
              {event && single.reason && single.reason !== packet.reason && <p>{single.reason}</p>}
              {event && single.evidence?.map((quote, index) => <blockquote key={index}>{quote}</blockquote>)}
              {event && single.confidence !== undefined && <p>{tConfidence("confidenceLabel.confidenceLabel", { percent: Math.round(single.confidence * 100) } as never)}</p>}
            </details>}
          </>}
        {linkWorkspace && <LinkExisting key={packet.id + packet.updatedAt + (duplicateHint ?? "")} packet={packet}
          workspace={linkWorkspace} hint={duplicateHint} busy={busy}
          confirm={link => onPatch("link_existing", undefined, undefined, link)} />}
        {!packet.duplicateGroup && packet.source?.type === "chat" ? (
          <Revision className="om-proposal-sheet-section om-proposal-revision-form"
            aria-label={t("requestRevision",{name:managerName})}
          >
            <RevisionTitle className="om-review-section-title">{t("requestRevision",{name:managerName})}</RevisionTitle>
            <textarea
              className="om-input"
              aria-label={t("revisionFeedbackAria")}
              value={revisionFeedback}
              onChange={(event) => setRevisionFeedback(event.target.value)}
              placeholder={t("revisionPlaceholder",{name:managerName})}
            />
            <div className="om-row-actions">
              <button
                type="button"
                className="om-button om-button-secondary"
                disabled={busy || !revisionFeedback.trim()}
                onClick={() => onRevise(revisionFeedback.trim())}
              >
                {t("askManagerToRevise",{name:managerName})}
              </button>
            </div>
          </Revision>
        ) : null}
        </div>
        <footer className={"om-sheet-footer om-proposal-sheet-footer" + (calendarChange ? " om-calendar-change-footer" : "")}>
          {contactCard || calendarChange || single ? (
            <div className="contact-suggestion-footer-start">
              {suppressButton ? (
                <details className="contact-suggestion-more">
                  <summary className="om-icon-button" aria-label={t(calendarChange || single ? "calendarChange.moreActions" : "contactMoreActions")}>
                    <MoreHorizontal size={18} aria-hidden="true" />
                  </summary>
                  <div>{suppressButton}</div>
                </details>
              ) : null}
            </div>
          ) : suppressButton}
          <button
            type="button"
            className="om-button om-button-secondary"
            disabled={busy}
            onClick={() => onPatch("reject")}
          >
            {dismissLabel ?? t("reject")}
          </button>
          {!contactCard?.hideApproval ? <button
            type="button"
            className="om-button om-button-primary"
            disabled={!!(today && editingMutationId && packet.mutations.some(item => item.id === editingMutationId)) || !!packet.duplicateGroup || !packet.canApproveSelected || busy || approvalBlocked || staleNoteEdit || (contextual && requiredReviews.length > 0)}
            onClick={() =>
              onPatch("approve_selected", undefined, undefined, {
                acceptedDependencyProposalIds: (contextual ? [] : packet.proposalDependencies ?? [])
                  .filter((item) => item.relation === "requires" && item.status !== "approved")
                  .map((item) => item.dependsOnProposalId),
              })
            }
          >
            {event && <CalendarPlus size={16} aria-hidden="true" />}
            {approveLabel ?? singleAction ?? t(calendarChange ? "calendarChange.approve" : "approveSelected")}
          </button> : null}
        </footer>
      </aside>
    </div>
  );
}
type ReviewTranslation = (key: string, params?: Record<string, unknown>) => string;
/** What a suggested note edit changes: title, folder and a line view of the text. */
function NoteChangeComparison({current, patch, t}: {
  current?: ReviewNoteSnapshot;
  patch?: PacketMutation["patch"];
  t: ReviewTranslation;
}) {
  if (!current) return <p className="om-object-row-meta" role="note">{t("noteChange.unavailable")}</p>;
  const notePatch = (patch ?? {}) as { title?: string; folderPath?: string; bodyMd?: string };
  const fields = [
    notePatch.title !== undefined && notePatch.title !== current.title ? { label: t("noteChange.fieldTitle"), before: current.title, after: notePatch.title } : null,
    notePatch.folderPath !== undefined && notePatch.folderPath !== current.folderPath ? { label: t("noteChange.fieldFolder"), before: current.folderPath, after: notePatch.folderPath } : null,
  ].filter((field): field is { label: string; before: string; after: string } => field !== null);
  const blocks = notePatch.bodyMd !== undefined && notePatch.bodyMd !== current.bodyMd ? foldUnchanged(diffLines(current.bodyMd, notePatch.bodyMd)) : [];
  return (
    <div className="om-note-change" aria-label={t("noteChange.title")}>
      {current.changed ? <p role="alert">{t("noteChange.changed")}</p> : null}
      {fields.length ? (
        <dl className="om-proposal-item-brief">
          {fields.map((field) => (
            <div key={field.label}>
              <dt>{field.label}</dt>
              <dd><del>{field.before}</del> → <ins>{field.after}</ins></dd>
            </div>
          ))}
        </dl>
      ) : null}
      <div className="om-review-section-title">{t("noteChange.fieldText")}</div>
      {blocks.length ? (
        <pre className="om-note-diff">
          {blocks.map((block, index) => block.kind === "skipped"
            ? <span key={index} className="om-note-diff-skipped">{t("noteChange.unchangedLines", { count: block.count })}{"\n"}</span>
            : block.kind === "added"
              ? <ins key={index} aria-label={t("noteChange.added")}>{"+ " + block.text + "\n"}</ins>
              : block.kind === "removed"
                ? <del key={index} aria-label={t("noteChange.removed")}>{"− " + block.text + "\n"}</del>
                : <span key={index}>{"  " + block.text + "\n"}</span>)}
        </pre>
      ) : <p className="om-object-row-meta">{t("noteChange.noTextChange")}</p>}
    </div>
  );
}
type CalendarReviewValues = Omit<Partial<CalendarReviewEvent>, "location"> & { location?: string | null };
function CalendarChangeComparison({current, patch, format, timeZone, t}: {
  current?: CalendarReviewEvent;
  patch?: PacketMutation["patch"];
  format: ReturnType<typeof useFormatter>;
  timeZone?: string;
  t: ReviewTranslation;
}) {
  const after: CalendarReviewValues = {
    title: patch?.title ?? current?.title,
    startsAt: patch?.startsAt ?? current?.startsAt,
    endsAt: patch?.endsAt ?? current?.endsAt,
    allDay: patch?.allDay ?? current?.allDay,
    location: patch?.location === undefined ? current?.location : patch.location,
  };
  const renderEvent = (event: CalendarReviewValues) => {
    const start = event.startsAt ? new Date(event.startsAt) : undefined;
    const end = event.endsAt ? new Date(event.endsAt) : undefined;
    const options = event.allDay
      ? { timeZone: "UTC", dateStyle: "medium" } as const
      : { timeZone: timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone, dateStyle: "medium", timeStyle: "short" } as const;
    let schedule = t("calendarChange.timeUnavailable");
    if (start && Number.isFinite(start.getTime())) {
      schedule = end && Number.isFinite(end.getTime()) && end > start
        ? format.dateTimeRange(start, end, options) : format.dateTime(start, options);
      if (event.allDay) schedule = t("calendarChange.allDay", { date: schedule });
    }
    return <>
      {event.title && <p className="om-calendar-change-name">{event.title}</p>}
      <p>{schedule}</p>
      {(event.location !== undefined || current) && <p className="quiet">{event.location || t("calendarChange.noLocation")}</p>}
    </>;
  };
  return <dl className="om-calendar-change-comparison">
    <div>
      <dt>{t("calendarChange.current")}</dt>
      <dd>{current ? renderEvent(current) : <p>{t("calendarChange.currentUnavailable")}</p>}</dd>
    </div>
    <div>
      <dt>{t("calendarChange.proposed")}</dt>
      <dd>{renderEvent(after)}</dd>
    </div>
  </dl>;
}
function CalendarChangeSources({evidence, emails, extraQuotes, onOpenEmail, t}: {
  evidence: ReturnType<typeof groupProposalEvidence>;
  emails: ProposalEmailSourceItem[];
  extraQuotes: string[];
  onOpenEmail: (id: string) => void;
  t: ReviewTranslation;
}) {
  const sources = new Map(emails.map(email => [email.id, email]));
  for (const { evidence: { quotedEmail } } of evidence.fields) {
    if (quotedEmail && !sources.has(quotedEmail.id)) sources.set(quotedEmail.id, { ...quotedEmail, subject: quotedEmail.sender });
  }
  const quoteGroups = new Map<string | undefined, Set<string>>();
  const seen = new Set<string>();
  function addQuote(excerpt: string, emailId?: string) {
    const reference = parseEmailEvidenceExcerpt(excerpt);
    const quote = (reference?.quote ?? excerpt).trim();
    const id = reference?.messageId ?? emailId;
    if (!quote || seen.has(quote) || emails.some(email => quote.replace(/^Subject:\s*/i, "") === email.subject)) return;
    seen.add(quote);
    const key = id && sources.has(id) ? id : undefined;
    const group = quoteGroups.get(key) ?? new Set<string>();
    group.add(quote);
    quoteGroups.set(key, group);
  }
  for (const {evidence: item, sources} of evidence.fields) {
    addQuote(item.excerpt, item.quotedEmail?.id ?? sources.find(source => source.emailMessageId)?.emailMessageId);
  }
  for (const quote of extraQuotes) addQuote(quote, emails.length === 1 ? emails[0].id : undefined);
  const otherSources = evidence.sources.map(item => item.source).filter(source => !source.emailMessageId);
  if (!emails.length && !otherSources.length && !quoteGroups.size) return null;
  return <section className="om-calendar-change-sources" aria-label={t("calendarChange.source")}>
    {[...sources.values()].map(email => <div className="om-calendar-change-email" key={email.id}>
      <button type="button" className="om-button om-button-ghost" onClick={() => onOpenEmail(email.id)}>
        <Mail size={15} aria-hidden="true" />{email.subject}
      </button>
      {email.sender && email.sender !== email.subject && <small className="quiet">{email.sender.replace(/\s*<[^>]+>$/, "")}</small>}
    </div>)}
    {otherSources.map(source => source.sourceKey.startsWith("memory:") && source.sourceId
      ? <a key={source.id} href={`/knowledge?view=memory&memoryView=review&memoryEntry=${encodeURIComponent(source.sourceId)}`}>{source.label}</a>
      : <p key={source.id}>{source.label}</p>)}
    {quoteGroups.size > 0 && <details>
      <summary>{t("calendarChange.excerpts")}</summary>
      {[...quoteGroups.entries()].map(([id, quotes]) => <div key={id ?? "unattributed"}>
        {sources.size > 1 && id && <strong>{sources.get(id)?.subject}</strong>}
        <ul>{[...quotes].map(quote => <li key={quote}><q>{quote}</q></li>)}</ul>
      </div>)}
    </details>}
  </section>;
}
function sectionRank(label: SectionKey) {
  const index = sectionOrderKeys.indexOf(label);
  return index === -1 ? sectionOrderKeys.length : index;
}
type ProposalEmailSourceItem = {
  id: string;
  conversationKey?: string;
  sender: string;
  subject: string;
  receivedAt?: string;
};
function canonicalProposalSection(packet: ReviewPacketSummary): SectionKey {
  if ((packet.knowledgeSuggestions ?? []).some((entry) => entry.status === "suggested")) {
    return "notesKnowledge";
  }
  return mutationGroupKey(packet.primaryKind ?? packet.mutations[0]?.kind ?? "");
}
function canonicalProposalTitle(packet: ReviewPacketSummary, t: (key: string, params?: Record<string, unknown>) => string) {
  const mutation = packet.mutations[0];
  if (mutation) {
    const tActions = t;
    const tFallback = t;
    const tConfidence = (params: { percent: number }) => t("confidenceLabel", params as never);
    const display = mutationDisplay(mutation, (k) => tActions(`mutationActions.${k}` as never), (k) => tFallback(`mutationFallbackTitles.${k}` as never), tConfidence);
    return display.title;
  }
  const knowledge = (packet.knowledgeSuggestions ?? []).find(
    (entry) => entry.status === "suggested",
  );
  return knowledge
    ? t("saveKnowledgeLabel", { title: knowledge.topicTitle ?? knowledge.sourceLabel ?? packet.title })
    : packet.title;
}
function groupFieldQuotesByEmail(
  fields: ReturnType<typeof groupProposalEvidence>["fields"],
  emails: ProposalEmailSourceItem[],
) {
  type Email = Pick<ProposalEmailSourceItem, "id" | "sender" | "receivedAt">;
  const emailsById = new Map(emails.map(email => [email.id, email]));
  const groups = new Map<string, { email?: Email; quotes: Set<string> }>();
  for (const { evidence, sources } of fields) {
    const reference = parseEmailEvidenceExcerpt(evidence.excerpt);
    const quote = (reference?.quote ?? evidence.excerpt).trim();
    if (!quote) continue;
    const attributedEmails = reference
      ? [evidence.quotedEmail?.id === reference.messageId ? evidence.quotedEmail : emailsById.get(reference.messageId)]
      : sources.flatMap(source => source.type === "email" && source.emailMessageId
          ? [emailsById.get(source.emailMessageId)] : []).filter(email => email !== undefined);
    for (const email of attributedEmails.length ? attributedEmails : [undefined]) {
      const key = email ? "email:" + email.id : "quote:" + quote;
      const group = groups.get(key);
      if (group) group.quotes.add(quote);
      else groups.set(key, { email, quotes: new Set([quote]) });
    }
  }
  return [...groups];
}
function proposalEmailSources(packet: ReviewPacketSummary): ProposalEmailSourceItem[] {
  const sources = new Map<string, ProposalEmailSourceItem>();
  for (const source of packet.proposalSources ?? []) {
    if (source.type !== "email" || !source.emailMessageId) continue;
    sources.set(source.emailMessageId, {
      id: source.emailMessageId,
      conversationKey: source.conversationKey,
      sender: source.senderIdentity ?? source.label,
      subject: source.subject ?? packet.title,
      receivedAt: source.receivedAt,
    });
  }
  for (const source of packet.sources ?? []) {
    sources.set(source.id, {
      id: source.id,
      conversationKey: packet.conversationKey ?? `message:${source.id}`,
      sender: source.sender,
      subject: source.subject,
      receivedAt: source.receivedAt,
    });
  }
  const primary = packet.source?.email;
  if (primary?.id && !sources.has(primary.id)) {
    sources.set(primary.id, {
      id: primary.id,
      conversationKey: packet.conversationKey ?? `message:${primary.id}`,
      sender: primary.sender,
      subject: primary.subject,
      receivedAt: primary.receivedAt,
    });
  }
  return [...sources.values()];
}
function proposalConversationKeys(packet: ReviewPacketSummary) {
  return [...new Set(
    proposalEmailSources(packet)
      .map((source) => source.conversationKey)
      .filter((value): value is string => Boolean(value)),
  )];
}
function displayEvidenceValue(value: unknown, emptyLabel: string) {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return emptyLabel;
  return JSON.stringify(value);
}
type SectionKey = (typeof sectionOrderKeys)[number];
function mutationGroupKey(kind: string): SectionKey {
  if (kind.includes("contact")) return "relationships";
  if (kind.includes("affiliation")) return "affiliations";
  if (kind.includes("opportunity")) return "opportunities";
  if (kind.includes("task")) return "tasks";
  if (kind.includes("calendar")) return "calendar";
  if (kind.includes("plan")) return "projects";
  if (kind.includes("note") || kind.includes("folder") || kind.includes("memory") || kind.includes("knowledge")) return "notesKnowledge";
  return "other";
}
function groupMutations(items: PacketMutation[], tSections: (key: string) => string) {
  const groups = new Map<SectionKey, PacketMutation[]>();
  for (const item of items) {
    const key = mutationGroupKey(item.kind);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return Array.from(groups, ([key, groupedItems]) => ({
    key,
    label: tSections(key),
    items: groupedItems,
  })).sort((left, right) => sectionRank(left.key) - sectionRank(right.key));
}
function proposalBrief(
  mutation: PacketMutation,
  packet: ReviewPacketSummary,
  t: (key: string, params?: Record<string, unknown>) => string,
  locale: string,
  format: ReturnType<typeof useFormatter>,
) {
  const tActions = (key: string) => t(`mutationActions.${key}`);
  const tFallback = (key: string) => t(`mutationFallbackTitles.${key}`);
  const tConfidence = (params: { percent: number }) => t("confidenceLabel", params);
  const projectTitle = mutation.task?.projectId?.startsWith("mutation:")
    ? mutationDisplay(
        packet.mutations.find(
          (item) =>
            item.id === mutation.task?.projectId?.slice("mutation:".length),
        ) ?? mutation,
        tActions,
        tFallback,
        tConfidence,
      ).title
    : mutation.task?.projectId;
  if (mutation.kind === "create_calendar_item" && mutation.calendarItem) {
    const calendarItem = mutation.calendarItem;
    const start = calendarItem.startsAt ? new Date(calendarItem.startsAt) : undefined;
    const end = calendarItem.endsAt ? new Date(calendarItem.endsAt) : undefined;
    const hasTimedRange = !calendarItem.allDay && start && end && end > start;
    const when = hasTimedRange
      ? format.dateTimeRange(start, end, {
          dateStyle: "medium",
          timeStyle: "short",
          timeZone: packet.calendarTimeZone || Intl.DateTimeFormat().resolvedOptions().timeZone,
        })
      : calendarItem.startsAt
      ? (calendarItem.allDay ? new Intl.DateTimeFormat(locale,{month:"short",day:"numeric",timeZone:"UTC"}).format(new Date(calendarItem.startsAt.slice(0,10)+"T12:00:00Z")) : formatRelativeDate(calendarItem.startsAt)) +
        (calendarItem.allDay ? t("allDaySuffix") : "")
      : "";
    return [
      [t("briefWhen"), when],
      [t("briefLocation"), calendarItem.location],
      [t("briefType"), calendarItem.kind],
    ]
      .filter((item): item is [string, string] => Boolean(item[1]))
      .map(([label, value]) => ({ label, value }));
  }
  if (mutation.kind === "create_contact" && mutation.contact) {
    const contact = mutation.contact;
    return [
      [t("briefRelationship"), contact.relationshipSummary],
      [t("briefOrganization"), contact.organization],
      [t("briefEmail"), contact.email],
      [t("briefType"), contact.entityType],
    ]
      .filter((item): item is [string, string] => Boolean(item[1]))
      .map(([label, value]) => ({ label, value }));
  }
  if (mutation.kind.includes("plan") && mutation.plan)
    return [
      [t("briefOutcome"), mutation.plan.outcome],
      [t("briefSummary"), mutation.plan.summary],
      [t("briefTargetDate"), mutation.plan.targetAt],
      [t("briefLinkedOpportunity"), mutation.plan.opportunityId],
    ]
      .filter((item): item is [string, string] => Boolean(item[1]))
      .map(([label, value]) => ({ label, value }));
  if (mutation.kind.includes("task") && mutation.task)
    return [
      [t("briefPriority"), mutation.task.priority],
      [t("briefDueDate"), mutation.task.dueAt],
      [t("briefProject"), projectTitle],
      [t("briefRelationship"), mutation.task.contactId],
      [t("briefOpportunity"), mutation.task.opportunityId],
      [t("briefBlocker"), mutation.task.blockedReason],
    ]
      .filter((item): item is [string, string] => Boolean(item[1]))
      .map(([label, value]) => ({ label, value }));
  return [];
}
function dependencyDescription(
  packet: ReviewPacketSummary,
  dependency: ReviewPacketSummary["dependencies"][number],
  t: (key: string, params?: Record<string, unknown>) => string,
) {
  const tActions = (key: string) => t(`mutationActions.${key}`);
  const tFallback = (key: string) => t(`mutationFallbackTitles.${key}`);
  const tConfidence = (params: { percent: number }) => t("confidenceLabel", params);
  const mutation = packet.mutations.find(
    (item) => item.id === dependency.mutationId,
  );
  const ids =
    mutation?.dependsOnMutationIds ?? dependency.missingSelectedDependencyIds;
  const labels = ids
    .map((id) => packet.mutations.find((item) => item.id === id))
    .filter((item): item is PacketMutation => Boolean(item))
    .map((item) => mutationDisplay(item, tActions, tFallback, tConfidence).title);
  if (!labels.length) return "";
  return dependency.missingSelectedDependencyIds.length
    ? t("needsFirstSelected", { titles: labels.join(", ") })
    : t("uses", { titles: labels.join(", ") });
}

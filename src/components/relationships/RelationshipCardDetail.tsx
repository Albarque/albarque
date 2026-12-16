"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useProductTransport } from "@/lib/product-transport/context";
import { useLayoutEffect, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { contextualReviewChangedEvent } from "@/lib/contextual-review-events";
import { startBackoffPolling } from "@/lib/visible-polling";
import { ArrowLeft, Building2, CalendarDays, ChevronDown, Mail, Pencil } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { contactNames } from "@/lib/contact-names";
import { navigateClient } from "@/lib/client-navigation";
import { relationshipFollowUpDate } from "@/lib/relationship-follow-ups";
import type { RelationshipTag, RelationshipTagSuggestion, WorkspaceContact } from "@/lib/types";
import { RelationshipAvatar } from "./RelationshipAvatar";
import { RelationshipTagEditor } from "./RelationshipTagEditor";
import { RelationshipTagSuggestionChip } from "./RelationshipTagSuggestionChip";
import { RelationshipColorMenu } from "./RelationshipColorMenu";
import { ContactUpdateHistory } from "./ContactUpdateHistory";
import { ContactEmailEditor } from "./ContactEmailEditor";
import { RelationshipInteractions } from "./RelationshipInteractions";
import styles from "./relationship-profile.module.css";
import { RelationshipProfileEditor, type RelationshipProfilePatch } from "./RelationshipProfileEditor";
import { RelationshipChat } from "@/components/today/TodayChat";
import { ContactName } from "./ContactName";
import { getPrimaryCurrentAffiliation } from "./relationship-card-model";
import { entityTypeDefaultFrameToken, resolveRelationshipFrameColor } from "./relationship-frame-color";
import type { RelationshipDetailResponse } from "@/lib/relationships-client";
export type RelationshipCardDetailProps = {
  contactId: string;
  contacts: WorkspaceContact[];
  onPatchColor: (contactId: string, color: string | null) => Promise<void>;
  onPatchFollowUp: (contactId: string, followUpDate: string | null) => Promise<void>;
  relationshipTags?: RelationshipTag[];
  tagSuggestions?: RelationshipTagSuggestion[];
  onTagsChanged?: () => Promise<void> | void;
  onAvatarChanged?: () => Promise<void> | void;
  onSave: (contactId: string, patch: RelationshipProfilePatch) => Promise<void>;
  chatOwner?: string;
};
export function RelationshipCardDetail({ contactId, contacts, onPatchColor, onPatchFollowUp, relationshipTags = [], tagSuggestions = [], onTagsChanged, onAvatarChanged, onSave, chatOwner }: RelationshipCardDetailProps) {
  const { relationships } = useProductTransport();
  const t = useTranslations("route.relationships.detail");
  const tCard = useTranslations("route.relationships.card");
  const tTags = useTranslations("route.relationships.tags");
  const locale = useLocale();
  const dateFormatter = useMemo(
    () => new Intl.DateTimeFormat(locale, { dateStyle: "medium" }),
    [locale]
  );
  const [data, setData] = useState<RelationshipDetailResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [hideDerivedEdges, setHideDerivedEdges] = useState(false);
  const [followUpOpen, setFollowUpOpen] = useState(false);
  const [followUpDate, setFollowUpDate] = useState("");
  const [followUpBusy, setFollowUpBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [showTagEditor, setShowTagEditor] = useState(false);

  const followUpOpenRef = useRef(false);
  useLayoutEffect(() => { followUpOpenRef.current = followUpOpen; });
  const requestDetail = useCallback((background: boolean, signal?: AbortSignal) =>
    relationships.detail(contactId).then(response => {
      if (signal?.aborted) return;
      const payload = (response.ok ? response.value : response.body) as RelationshipDetailResponse & { error?: string };
      if (!response.ok) throw new Error(payload.error ?? t("loadError"));
      setData(payload);
      // A background refresh never replaces a follow-up date being edited.
      if (!background || !followUpOpenRef.current) setFollowUpDate(relationshipFollowUpDate(payload.relationship.nextFollowUpAt) ?? "");
    }).catch(err => {
      if (!background && !signal?.aborted) setError(err instanceof Error ? err.message : String(err));
    }).finally(() => {
      if (!background && !signal?.aborted) setLoading(false);
    }), [contactId, t, relationships]);
  const load = useCallback((background = false) => {
    if (!background) { setLoading(true); setError(null); }
    return requestDetail(background);
  }, [requestDetail]);
  if (useInputsChanged(requestDetail)) { setLoading(true); setError(null); }
  useEffect(() => {
    const controller = new AbortController();
    void requestDetail(false, controller.signal);
    return () => controller.abort();
  }, [requestDetail]);

  // Keep the timeline current: refresh every minute while visible and on return to the tab.
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === "visible") void load(true); };
    const stopPolling = startBackoffPolling(60_000, refresh);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener(contextualReviewChangedEvent, refresh);
    return () => {
      stopPolling();
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener(contextualReviewChangedEvent, refresh);
    };
  }, [load]);

  if (loading && !data) return <p role="status" className="om-object-row-meta">{t("loading")}</p>;
  if (error && !data) return <p role="alert" className="om-relationship-card-error">{error}</p>;
  if (!data) return null;

  const {
    relationship,
    detail,
    members = [],
    relatedContacts = [],
    relatedProjects = [],
    parentOrganization,
    childOrganizations = [],
  } = data;
  const { cssColor } = resolveRelationshipFrameColor(relationship);
  const isOrganization = relationship.entityType === "organization";
  const primaryName = contactNames(relationship, locale).primary;
  const contactEmail = relationship.primaryEmailNormalized ?? relationship.email;
  const contactById = new Map(contacts.map((contact) => [contact.id, contact]));
  const affiliationOrgs = (relationship.affiliations ?? [])
    .map((affiliation) => ({ affiliation, organization: contactById.get(affiliation.organizationId) }))
    .filter((entry) => entry.organization);
  const primaryAffiliation = getPrimaryCurrentAffiliation(relationship, contacts);
  const organizationName = primaryAffiliation?.organization.label ?? relationship.organization;
  const organizationRole = primaryAffiliation?.affiliation.title;
  const followUp = relationshipFollowUpDate(relationship.nextFollowUpAt);
  const visibleRelated = hideDerivedEdges ? [] : relatedContacts;
  const hasAside = relatedProjects.length > 0 || relatedContacts.length > 0;
  const assignedTags = relationshipTags.filter(tag => tag.contactIds.includes(relationship.id));
  const pendingTags = tagSuggestions.filter(suggestion => suggestion.contactId === relationship.id);

  function openComposer() {
    if (!contactEmail) return;
    const params = new URLSearchParams({ mailbox: "compose", to: contactEmail, name: primaryName });
    navigateClient(`/inbox?${params}`);
  }

  function openFollowUpEditor() {
    setError(null);
    setFollowUpDate(followUp ?? "");
    setFollowUpOpen(true);
  }

  async function saveFollowUp(event: FormEvent) {
    event.preventDefault();
    if (!followUpDate || followUpBusy) return;
    setFollowUpBusy(true);
    setError(null);
    try {
      await onPatchFollowUp(relationship.id, followUpDate);
      setFollowUpOpen(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setFollowUpBusy(false);
    }
  }

  async function clearFollowUp() {
    if (followUpBusy) return;
    setFollowUpBusy(true);
    setError(null);
    try {
      await onPatchFollowUp(relationship.id, null);
      setFollowUpDate("");
      setFollowUpOpen(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setFollowUpBusy(false);
    }
  }

  return (
    <div className={`om-main-scroll om-relationship-detail${isOrganization ? "" : " om-person-detail"}`}>
      <header className="om-relationship-profile-top" style={{ "--relationship-color": cssColor } as CSSProperties}>
        <button type="button" className="om-text-button om-relationship-detail-back" onClick={() => navigateClient("/relationships")}>
          <ArrowLeft size={16} aria-hidden="true" />
          {t("backToList")}
        </button>
        <div className={`om-relationship-profile-heading ${styles.heading}`}>
          {isOrganization ? <span className="om-relationship-profile-avatar" aria-hidden="true"><Building2 size={21} aria-hidden="true" /></span> : <RelationshipAvatar contact={relationship} variant="profile" editable onChanged={async () => {
            await load();
            await onAvatarChanged?.();
          }} />}
          <div className="om-relationship-profile-name">
            <h2 className="om-relationship-detail-title"><ContactName contact={relationship} locale={locale} /></h2>
            {!isOrganization && relationship.status !== "active" ? <p className="om-relationship-card-meta">{relationship.status}</p> : null}
          </div>
          <div className={`om-relationship-profile-heading-actions ${styles.headingActions}`}>
          {chatOwner ? <RelationshipChat owner={chatOwner} relationship={{ id: relationship.id, name: primaryName }} onUpdated={() => void load()} /> : null}
            <RelationshipColorMenu
              contactId={relationship.id}
              contactName={primaryName}
              currentColor={relationship.color ?? null}
              defaultToken={entityTypeDefaultFrameToken(relationship.entityType)}
              onChange={async (value) => { await onPatchColor(relationship.id, value); await load(); }}
            />
            <button type="button" className="om-button om-button-quiet" disabled={editing} aria-expanded={editing} onClick={() => setEditing(true)}>
              <Pencil size={15} aria-hidden="true" />{t("edit")}
            </button>
          </div>
        </div>

        {editing ? <RelationshipProfileEditor key={contactId} contact={relationship} onCancel={() => setEditing(false)} onSave={async patch => {
          await onSave(relationship.id, patch);
          setData(current => current ? { ...current, relationship: { ...current.relationship, ...patch } } : current);
          setEditing(false);
        }} /> : <>
        <dl className="om-relationship-profile-details">
          {isOrganization ? (
            <>
              {relationship.location ? <div><dt>{tCard("location")}</dt><dd>{relationship.location}</dd></div> : null}
              {relationship.email ? <div><dt>{tCard("email")}</dt><dd><a href={`mailto:${relationship.email}`}>{relationship.email}</a></dd></div> : null}
              {relationship.phone ? <div><dt>{tCard("phone")}</dt><dd>{relationship.phone}</dd></div> : null}
            </>
          ) : (
            <>
              {organizationName || organizationRole ? <div className="om-relationship-profile-organization-detail"><dt>{t("organizationRole")}</dt><dd>
                {organizationRole ? <span>{organizationRole}</span> : null}
                {primaryAffiliation ? <button type="button" className="om-text-button" onClick={() => navigateClient(`/relationships/${primaryAffiliation.organization.id}`)}><ContactName contact={primaryAffiliation.organization} locale={locale} /></button> : organizationName ? <span>{organizationName}</span> : null}
              </dd></div> : null}
              {contactEmail ? <div><dt>{tCard("email")}</dt><dd><a href={`mailto:${contactEmail}`}>{contactEmail}</a></dd></div> : null}
              {relationship.phone ? <div><dt>{tCard("phone")}</dt><dd>{relationship.phone}</dd></div> : null}
            </>
          )}
        </dl>

        {!isOrganization ? <details className="om-relationship-email-management">
          <summary>{t("manageEmails")}<ChevronDown size={15} aria-hidden="true" /></summary>
          <ContactEmailEditor contact={relationship} onSaved={load} />
        </details> : null}

        {relationship.relationshipSummary ? <p className="om-relationship-profile-context"><span>{t("relationshipContext")}</span>{relationship.relationshipSummary}</p> : null}


        {!isOrganization && (affiliationOrgs.length > 1 || affiliationOrgs.some(entry => entry.affiliation.status === "former")) ? <details className="om-relationship-role-history">
          <summary>{t("roleHistory")}<ChevronDown size={15} aria-hidden="true" /></summary>
          <ul>
            {affiliationOrgs.map(({ affiliation, organization }) => <li key={affiliation.id}>
              <button type="button" className="om-text-button" onClick={() => navigateClient(`/relationships/${organization!.id}`)}><ContactName contact={organization!} locale={locale} /></button>
              <span>{[affiliation.title, affiliation.department, affiliation.status === "former" ? t("affiliations.former") : t("affiliations.current")].filter(Boolean).join(" · ")}</span>
            </li>)}
          </ul>
        </details> : null}

        {!isOrganization ? <div className="om-relationship-profile-tags">
          <span className="om-relationship-profile-tags-label">{tTags("label")}</span>
          <div className="om-relationship-profile-tag-list">
            {assignedTags.map(tag => <span className="om-relationship-tag" key={tag.id}>{tag.label}</span>)}
            {pendingTags.map(suggestion => <RelationshipTagSuggestionChip key={suggestion.id} suggestion={suggestion} onResolved={onTagsChanged} />)}
            <button type="button" className="om-button om-button-quiet om-button-small" aria-expanded={showTagEditor} onClick={() => setShowTagEditor(value => !value)}>{tTags("manage")}</button>
          </div>
          {showTagEditor ? <RelationshipTagEditor contactId={relationship.id} tags={relationshipTags} assignedTagIds={assignedTags.map(tag => tag.id)} onChanged={onTagsChanged} /> : null}
        </div> : null}

        </>}
        <div className="om-relationship-profile-actions">
          {contactEmail ? <button type="button" className="om-button om-button-primary" onClick={openComposer}><Mail size={15} aria-hidden="true" />{t("writeEmail")}</button> : null}
          <button type="button" className="om-button om-button-secondary" onClick={openFollowUpEditor}><CalendarDays size={15} aria-hidden="true" />{t("scheduleFollowUp")}</button>
        </div>

        {followUpOpen ? <form className={`om-relationship-follow-up-form ${styles.followUp}`} onSubmit={saveFollowUp}>
          <p className="om-object-row-meta">{t("followUpHelp", { contactName: primaryName })}</p>
          <label><span>{t("followUpDate")}</span><input className="om-input" type="date" required value={followUpDate} disabled={followUpBusy} onChange={(event) => setFollowUpDate(event.target.value)} /></label>
          <div className="om-relationship-follow-up-form-actions">
            <button type="submit" className="om-button om-button-primary" disabled={followUpBusy || !followUpDate}>{t("saveFollowUp")}</button>
            <button type="button" className="om-button om-button-secondary" disabled={followUpBusy} onClick={() => setFollowUpOpen(false)}>{t("cancel")}</button>
            {followUp ? <button type="button" className="om-button om-button-quiet" disabled={followUpBusy} onClick={() => void clearFollowUp()}>{t("removeFollowUp")}</button> : null}
          </div>
        </form> : null}
        {error ? <p role="alert" className="om-relationship-card-error">{error}</p> : null}
      </header>

      <div className={`om-relationship-profile-content${hasAside ? "" : " without-aside"}`}>
        <div className="om-relationship-profile-main">
          {followUp ? <section className="om-relationship-next-follow-up" aria-label={t("nextFollowUp")}>
            <div><span>{t("nextFollowUp")}</span><strong>{t("followUpWith", { contactName: primaryName })}</strong><small>{dateFormatter.format(new Date(`${followUp}T12:00:00Z`))} · {t("calendarAndToday")}</small></div>
            <div><button type="button" className="om-button om-button-secondary om-button-small" onClick={openFollowUpEditor}>{t("reschedule")}</button><button type="button" className="om-button om-button-quiet om-button-small" onClick={() => navigateClient(`/calendar?date=${followUp}`)}>{t("openCalendar")}</button></div>
          </section> : null}

          {isOrganization && (parentOrganization || childOrganizations.length > 0) ? <section className="om-relationship-profile-section" aria-label={t("organizationHierarchy")}>
            {parentOrganization ? <p>{t("parentOrganization")}: <button type="button" className="om-text-button" onClick={() => navigateClient(`/relationships/${parentOrganization.id}`)}><ContactName contact={parentOrganization} locale={locale} /></button></p> : null}
            {childOrganizations.length > 0 ? <><h3>{t("childOrganizations")}</h3><ul className="om-relationship-detail-list">{childOrganizations.map(child => <li key={child.id}><button type="button" className="om-text-button" onClick={() => navigateClient(`/relationships/${child.id}`)}><ContactName contact={child} locale={locale} /></button></li>)}</ul></> : null}
          </section> : null}

          {isOrganization ? <section className="om-relationship-profile-section" aria-label={t("affiliations.aria")}>
            <div className="om-relationship-section-title"><h3>{t("affiliations.titlePeople")}</h3></div>
            {members.length > 0 ? <ul className="om-relationship-detail-list">{members.map(member => <li key={member.id}><button type="button" className="om-text-button" onClick={() => navigateClient(`/relationships/${member.id}`)}><ContactName contact={member} locale={locale} /></button></li>)}</ul> : <p className="om-object-row-meta">{t("affiliations.noPeople")}</p>}
          </section> : null}

          <RelationshipInteractions emails={detail.sourceEmails ?? []} />

          {isOrganization ? <details className="om-relationship-update-history">
            <summary>{t("updateHistory")}<ChevronDown size={15} aria-hidden="true" /></summary>
            <ContactUpdateHistory contactId={contactId} onChanged={() => void load()} />
          </details> : null}
        </div>

        {hasAside ? <aside className="om-relationship-profile-aside">
          {relatedProjects.length > 0 ? <section className="om-relationship-profile-section" aria-label={t("relatedProjects")}>
            <div className="om-relationship-section-title"><h3>{t("relatedProjects")}</h3></div>
            {relatedProjects.map(project => <button type="button" className="om-relationship-related-project" key={project.id} onClick={() => navigateClient(`/projects?project=${encodeURIComponent(project.id)}`)}>
              <strong>{project.title}</strong><span>{t("sharedEmails", { count: project.sharedEmailCount })}</span>
            </button>)}
          </section> : null}

          {relatedContacts.length > 0 ? <section className="om-relationship-profile-section" aria-label={t("related.aria")}>
            <div className="om-relationship-section-title om-relationship-detail-related-header"><h3>{t("related.title")}</h3><label className="om-relationship-detail-toggle"><input type="checkbox" checked={hideDerivedEdges} onChange={(event) => setHideDerivedEdges(event.target.checked)} />{t("related.hideDerived")}</label></div>
            {visibleRelated.length > 0 ? <ul className="om-relationship-detail-list">{visibleRelated.map(related => <li key={related.contactId}><button type="button" className="om-text-button" onClick={() => navigateClient(`/relationships/${related.contactId}`)}>{related.contactLabel}</button><span className="om-object-row-meta">{t("related.sharedConversations", { count: related.sharedConversations })}</span></li>)}</ul> : <p className="om-object-row-meta">{t("related.hidden")}</p>}
          </section> : null}
        </aside> : null}
      </div>
    </div>
  );
}

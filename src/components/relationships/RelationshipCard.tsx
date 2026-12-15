"use client";
import type { CSSProperties } from "react";
import { useLocale, useTranslations } from "next-intl";
import { contactNames } from "@/lib/contact-names";
import { isRelationshipFollowUpDue, relationshipFollowUpDate } from "@/lib/relationship-follow-ups";
import type { RelationshipActivity, RelationshipTag, RelationshipTagSuggestion, WorkspaceContact } from "@/lib/types";
import { RelationshipAvatar } from "./RelationshipAvatar";
import { RelationshipTagSuggestionChip } from "./RelationshipTagSuggestionChip";
import { ContactName } from "./ContactName";
import { RelationshipColorMenu } from "./RelationshipColorMenu";
import { getRelationshipCardPresentation } from "./relationship-card-model";
import { contactColorCss, entityTypeDefaultFrameToken, resolveRelationshipFrameColor } from "./relationship-frame-color";
export type RelationshipCardProps = {
  contact: WorkspaceContact;
  allContacts?: WorkspaceContact[];
  activity?: RelationshipActivity[];
  tags?: RelationshipTag[];
  tagSuggestions?: RelationshipTagSuggestion[];
  onTagSuggestionResolved?: () => Promise<void> | void;
  onOpen: (contactId: string) => void;
  onPatchColor: (contactId: string, color: string | null) => Promise<void> | void;
};
export function RelationshipCard({ contact, allContacts, activity = [], tags = [], tagSuggestions = [], onTagSuggestionResolved, onOpen, onPatchColor }: RelationshipCardProps) {
  const t = useTranslations("route.relationships");
  const tStatus = useTranslations("forms.statusValues");
  const locale = useLocale();
  const { cssColor } = resolveRelationshipFrameColor(contact);
  const defaultToken = entityTypeDefaultFrameToken(contact.entityType);
  const override = contactColorCss(contact.color);
  const presentation = getRelationshipCardPresentation(contact, allContacts ?? [contact]);
  const isOrganization = contact.entityType === "organization";
  const primaryName = contactNames(contact, locale).primary;
  const latest = activity[0];
  const followUpDate = relationshipFollowUpDate(contact.nextFollowUpAt);
  const dateFormatter = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" });
  const formatDate = (value: string) => {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? dateFormatter.format(date) : null;
  };
  const followUpLabel = followUpDate ? formatDate(`${followUpDate}T12:00:00Z`) : null;
  const identityDetail = isOrganization
    ? contact.location || contact.email || contact.phone
    : [presentation.title, presentation.organizationName || contact.email].filter(Boolean).join(" · ");

  async function patchColor(value: string | null) {
    await onPatchColor(contact.id, value);
  }

  return (
    <article
      className="om-relationship-card"
      style={{ "--relationship-color": cssColor } as CSSProperties}
      aria-label={primaryName}
    >
      <button
        type="button"
        className="om-relationship-card-body"
        onClick={() => onOpen(contact.id)}
        aria-label={t("card.openFor", { contactName: primaryName })}
      >
        <span className="om-relationship-card-identity">
          <RelationshipAvatar contact={contact} variant="card" />
          <span className="om-relationship-card-identity-copy">
            <span className="om-relationship-card-label">
              <ContactName contact={contact} locale={locale} />
              {contact.status !== "active" ? <span className="om-relationship-card-status">{tStatus(contact.status)}</span> : null}
            </span>
            {identityDetail ? <span className="om-relationship-card-organization" title={identityDetail}>{identityDetail}</span> : null}
          </span>
        </span>
        {isOrganization ? (
          <span className="om-relationship-card-activity">
            {presentation.members.length > 0 ? (
              <>
                <span>{presentation.members.slice(0, 2).map(member => contactNames(member.contact, locale).primary).join(", ")}</span>
                <small>{t("directory.peopleCount", { count: presentation.members.length })}</small>
              </>
            ) : <span className="om-relationship-card-empty">{t("directory.noPeople")}</span>}
          </span>
        ) : (
          <span className="om-relationship-card-activity">
            {latest ? (
              <>
                <span title={latest.summary}>{latest.summary}</span>
                {formatDate(latest.occurredAt) ? <small>{formatDate(latest.occurredAt)} · {t("directory.email")}</small> : null}
              </>
            ) : <span className="om-relationship-card-empty">{t("directory.noInteractions")}</span>}
          </span>
        )}
        {/* Plain status, not link-styled: the whole row opens the person, where reminders are set. */}
        <span className={`om-relationship-card-follow-up${followUpDate && isRelationshipFollowUpDue(followUpDate) ? " is-due" : ""}`}>
          {followUpLabel ? (
            <>
              <span>{t("directory.followUpLabel")}</span>
              <small>{followUpLabel}</small>
            </>
          ) : <small>{t("directory.scheduleFollowUp")}</small>}
        </span>
      </button>
      {tags.length > 0 || tagSuggestions.length > 0 ? <div className="om-relationship-card-tag-row">
        {tags.slice(0, 2).map(tag => <span className="om-relationship-tag" key={tag.id}>{tag.label}</span>)}
        {tags.length > 2 ? <span className="om-relationship-tag-overflow">+{tags.length - 2}</span> : null}
        {tagSuggestions.slice(0, 2).map(suggestion => <RelationshipTagSuggestionChip key={suggestion.id} suggestion={suggestion} onResolved={onTagSuggestionResolved} />)}
      </div> : null}
      <div className="om-relationship-card-actions">
        <RelationshipColorMenu
          contactId={contact.id}
          contactName={primaryName}
          currentColor={contact.color ?? null}
          defaultToken={defaultToken}
          triggerVariant="more"
          onChange={(value) => value === null && !override ? Promise.resolve() : patchColor(value)}
        />
      </div>
    </article>
  );
}

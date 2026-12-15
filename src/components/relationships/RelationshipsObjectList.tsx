"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { contextualReviewChangedEvent } from "@/lib/contextual-review-events";
import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { normalizeLocalizedLabels } from "@/lib/contact-names";
import { relationshipFollowUpDate } from "@/lib/relationship-follow-ups";
import type { RelationshipActivity, RelationshipTag, RelationshipTagSuggestion, WorkspaceContact } from "@/lib/types";
import { SavedRelationshipGrid } from "./SavedRelationshipGrid";
import { RelationshipPeopleSuggestions } from "./RelationshipPeopleSuggestions";
import { getRelationshipCardPresentation } from "./relationship-card-model";
export type RelationshipsObjectListProps = {
  contacts: WorkspaceContact[];
  allContacts?: WorkspaceContact[];
  emptyTitle: string;
  emptyDescription: string;
  onOpen: (id: string) => void;
  onPatchColor: (id: string, color: string | null) => Promise<void>;
  query?: string;
  tags?: RelationshipTag[];
  tagSuggestions?: RelationshipTagSuggestion[];
  selectedTagId?: string;
  onClearTag?: () => void;
  onTagSuggestionResolved?: () => Promise<void> | void;
  /** Offers the people the owner writes to; called with the Relationships an add saved. */
  onPeopleAdded?: (contacts: WorkspaceContact[]) => void;
  /** Called with the Relationships an undone add removed. */
  onPeopleRemoved?: (contactIds: string[]) => void;
};
export function RelationshipsObjectList({
  contacts,
  allContacts,
  emptyTitle,
  emptyDescription,
  onOpen,
  onPatchColor,
  query = "",
  tags = [],
  tagSuggestions = [],
  selectedTagId,
  onClearTag,
  onTagSuggestionResolved,
  onPeopleAdded,
  onPeopleRemoved,
}: RelationshipsObjectListProps) {
  const { relationships } = useProductTransport();
  const locale = useLocale();
  const t = useTranslations("route.relationships.directory");
  const tTags = useTranslations("route.relationships.tags");
  const [activityByContact, setActivityByContact] = useState<Record<string, RelationshipActivity[]>>({});
  const hasPeople = contacts.some(contact => contact.entityType !== "organization");
  useEffect(() => {
    if (!hasPeople) return;
    let active = true;
    let version = 0;
    async function loadActivity() {
      const request = ++version;
      try {
        const result = (await relationships.activity()) as { activityByContact: Record<string, RelationshipActivity[]> };
        if (active && request === version) setActivityByContact(result.activityByContact ?? {});
      } catch {
        // The directory remains available if linked activity cannot be loaded.
      }
    }
    void loadActivity();
    window.addEventListener(contextualReviewChangedEvent, loadActivity);
    return () => {
      active = false;
      window.removeEventListener(contextualReviewChangedEvent, loadActivity);
    };
  }, [hasPeople, relationships]);

  const key = query.normalize("NFKC").toLowerCase().trim();
  const searchableContacts = allContacts ?? contacts;
  const selectedTag = tags.find(tag => tag.id === selectedTagId);
  const tagFilteredContacts = selectedTag ? contacts.filter(contact => selectedTag.contactIds.includes(contact.id)) : contacts;
  const filtered = (key
    ? tagFilteredContacts.filter((contact) => {
        const presentation = getRelationshipCardPresentation(contact, searchableContacts);
        return [
          contact.label,
          ...Object.values(normalizeLocalizedLabels(contact.localizedLabels)),
          contact.email,
          contact.organization,
          contact.relationshipToUser,
          contact.phone,
          contact.location,
          presentation.title,
          presentation.organizationName,
        ]
          .filter(Boolean)
          .some((value) => value!.normalize("NFKC").toLowerCase().includes(key));
      })
    : [...tagFilteredContacts]
  ).sort((a, b) => {
    const aFollowUp = relationshipFollowUpDate(a.nextFollowUpAt);
    const bFollowUp = relationshipFollowUpDate(b.nextFollowUpAt);
    if (Boolean(aFollowUp) !== Boolean(bFollowUp)) return aFollowUp ? -1 : 1;
    if (aFollowUp && bFollowUp && aFollowUp !== bFollowUp) return aFollowUp.localeCompare(bFollowUp);
    const aActivity = activityByContact[a.id]?.[0]?.occurredAt ?? "";
    const bActivity = activityByContact[b.id]?.[0]?.occurredAt ?? "";
    return bActivity.localeCompare(aActivity) || a.label.localeCompare(b.label, locale);
  });

  return (
    <>
      {selectedTag ? <div className="om-relationship-tag-context">
        <div><strong>{selectedTag.label}</strong><span>{tTags("peopleCount", { count: filtered.length })}</span></div>
        {onClearTag ? <button type="button" className="om-button om-button-quiet om-button-small" onClick={onClearTag}>{tTags("clearFilter")}</button> : null}
      </div> : null}
      {onPeopleAdded ? <RelationshipPeopleSuggestions hidden={Boolean(key || selectedTag)} onAdded={onPeopleAdded} onRemoved={ids => onPeopleRemoved?.(ids)} /> : null}
      <SavedRelationshipGrid
        contacts={filtered}
        activityByContact={activityByContact}
        allContacts={searchableContacts}
        tags={tags}
        tagSuggestions={tagSuggestions}
        onTagSuggestionResolved={onTagSuggestionResolved}
        emptyTitle={key ? t("noMatches") : selectedTag ? tTags("emptyTag", { tag: selectedTag.label }) : emptyTitle}
        emptyDescription={key || selectedTag ? "" : emptyDescription}
        onOpen={onOpen}
        onPatchColor={onPatchColor}
      />
    </>
  );
}

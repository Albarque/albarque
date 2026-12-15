"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { RelationshipActivity, RelationshipTag, RelationshipTagSuggestion, WorkspaceContact } from "@/lib/types";
import { RelationshipCard } from "./RelationshipCard";
export type SavedRelationshipGridProps = {
  contacts: WorkspaceContact[];
  allContacts?: WorkspaceContact[];
  activityByContact?: Record<string, RelationshipActivity[]>;
  tags?: RelationshipTag[];
  tagSuggestions?: RelationshipTagSuggestion[];
  onTagSuggestionResolved?: () => Promise<void> | void;
  emptyTitle: string;
  emptyDescription: string;
  onOpen: (contactId: string) => void;
  onPatchColor: (contactId: string, color: string | null) => Promise<void> | void;
};
export function SavedRelationshipGrid({
  contacts,
  allContacts,
  activityByContact,
  tags = [],
  tagSuggestions = [],
  onTagSuggestionResolved,
  emptyTitle,
  emptyDescription,
  onOpen,
  onPatchColor,
}: SavedRelationshipGridProps) {
  const t = useTranslations("route.relationships.directory");
  if (contacts.length === 0) {
    return (
      <div className="om-relationship-grid-empty">
        <h3>{emptyTitle}</h3>
        <p>{emptyDescription}</p>
      </div>
    );
  }
  const organizationsOnly = contacts.every(contact => contact.entityType === "organization");
  return (
    <>
      <div className="om-relationship-directory">
        <div className="om-relationship-directory-head" aria-hidden="true">
          <span>{organizationsOnly ? t("organization") : t("person")}</span>
          <span>{organizationsOnly ? t("people") : t("latestInteraction")}</span>
          <span>{t("followUp")}</span>
          <span />
        </div>
        <div className="om-relationship-grid">
          {contacts.map((contact) => (
            <RelationshipCard
              key={contact.id}
              contact={contact}
              allContacts={allContacts}
              activity={activityByContact?.[contact.id]}
              tags={tags.filter(tag => tag.contactIds.includes(contact.id))}
              tagSuggestions={tagSuggestions.filter(suggestion => suggestion.contactId === contact.id)}
              onTagSuggestionResolved={onTagSuggestionResolved}
              onOpen={onOpen}
              onPatchColor={onPatchColor}
            />
          ))}
        </div>
      </div>
      <div className="om-relationship-directory-foot">
        <span>{t("ordering")}</span>
        <Link href="/calendar">{t("openCalendar")}</Link>
      </div>
    </>
  );
}

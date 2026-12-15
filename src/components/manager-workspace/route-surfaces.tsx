"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { SuggestionsPanel } from "./SuggestionsPanel";
import { WorkspaceTabs } from "@/components/primitives/WorkspaceTabs";
import { KnowledgeFiles } from "./KnowledgeFiles";
import { KnowledgeLibrary } from "./KnowledgeLibrary";
import { CreationStudio } from "./Creations";
import { withNoteLibrary } from "@/lib/knowledge-library";
import { NotesWorkspace } from "./NotesWorkspace";
import { CalendarRouteSurface } from "./CalendarRouteSurface";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams as useNextSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { FileText, Flag, Plus, Search, X } from "lucide-react";
import { visibleUserNotes } from "@/components/manager-desk/helpers";
import { isRelationshipFollowUpDue, relationshipFollowUpStorageValue } from "@/lib/relationship-follow-ups";
import { WorkspacePageHeader } from "./page-header";
import { EmptyState } from "@/components/primitives/EmptyState";
import { StatusBadge } from "@/components/primitives/StatusBadge";
import { RelationshipCardDetail } from "@/components/relationships/RelationshipCardDetail";
import dynamic from "next/dynamic";
import { PrimarySurfaceLoading } from "./PrimarySurfaceLoading";
import { RelationshipsObjectList } from "@/components/relationships/RelationshipsObjectList";
import { useRelationshipTags } from "@/components/relationships/useRelationshipTags";
import { navigateClient, useClientPathname, useClientSearchParams } from "@/lib/client-navigation";
import { UnifiedMemoryPanel } from "./UnifiedMemoryPanel";
import { mutationDisplay } from "@/lib/review-mutation-display";
import type { RelationshipTag, RelationshipTagSuggestion, WorkspaceObjectSourceRef, ReviewPacketSummary } from "@/lib/types";
export type { ReviewPacketSummary };
import { useManagerWorkspace } from "./ManagerWorkspaceProvider";
import { type InboxQuery } from "./inbox-cache";
function isCompactInboxViewport() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(max-width: 900px)").matches
  );
}
type ObjectSurface =
  "people" | "calendar";
type KnowledgeView = "library" | "creations" | "notes" | "files" | "memory";
type InlineEmailPanel = "manual_reply" | "auto_draft" | "forward";
type CompactInboxAction = "reply" | "forward" | "move" | "more";
type InboxBulkSelection =
  | { mode: "ids"; ids: Set<string> }
  | { mode: "query"; excludedIds: Set<string> };
function cloneInboxBulkSelection(
  selection: InboxBulkSelection,
): InboxBulkSelection {
  return selection.mode === "query"
    ? { mode: "query", excludedIds: new Set(selection.excludedIds) }
    : { mode: "ids", ids: new Set(selection.ids) };
}
function inboxQueryHasCountFilters(query: InboxQuery) {
  return (
    query.category.length > 0 ||
    query.flag !== "all" ||
    query.flagged ||
    query.priority !== "all" ||
    Boolean(query.q)
  );
}
type ManagedEmailLinksSummary = {
  links: WorkspaceObjectSourceRef[];
  packets: ReviewPacketSummary[];
};
export { ChatRouteSurface } from "./ChatRouteSurface";
export { InboxRouteSurface, countForLabel, EmailThreadTimeline } from "./InboxRouteSurface";
export { LegacyReviewRedirect as ReviewRouteSurface } from "./LegacyReviewRedirect";
const RelationshipGraphView = dynamic(() => import("@/components/relationships/RelationshipGraphView").then(module => module.RelationshipGraphView), { loading: PrimarySurfaceLoading });
export function NotesRouteSurface({ requestedNoteId, embedded = false, toolbarEnd, showManagerNoteRecovery = true }: {
  requestedNoteId?: string | null;
  embedded?: boolean;
  toolbarEnd?: ReactNode;
  showManagerNoteRecovery?: boolean;
} = {}) {
  const manager = useManagerWorkspace();
  const notes = visibleUserNotes(manager.workspace.notes).filter(note => note.trustState !== "archived");
  return <>
    {!embedded && <WorkspacePageHeader eyebrow="Notebook" title={`${notes.length} visible note${notes.length === 1 ? "" : "s"}`} />}
    <div className={embedded ? "om-embedded-content" : "om-main-scroll"}>
      <NotesWorkspace {...{requestedNoteId}} notes={notes} toolbarEnd={toolbarEnd} showManagerNoteRecovery={showManagerNoteRecovery} />
    </div>
  </>;
}
export function MemoryRouteSurface() {
  const router = useRouter();

  useEffect(() => {
    router.replace("/knowledge?view=memory");
  }, [router]);

  return null;
}
export function RelationshipsRouteSurface() {
  const { relationships } = useProductTransport();
  const { workspaceOps } = useProductTransport();
  const manager = useManagerWorkspace();
  const t = useTranslations("route.relationships");
  const [query, setQuery] = useState("");
  const [followUpOnly, setFollowUpOnly] = useState(false);
  const [selectedTagId, setSelectedTagId] = useState("");
  const [formExpanded, setFormExpanded] = useState(false);
  const relationshipTags = useRelationshipTags(manager.userId);
  const searchParams = useClientSearchParams(useNextSearchParams());
  const frameworkPathname = usePathname();
  const pathname = useClientPathname(frameworkPathname);
  const detailMatch = pathname?.match(/^\/relationships\/([^/?#]+)/);
  const detailContactId = detailMatch?.[1] ?? null;
  const activeView =
    searchParams.get("view") === "organizations" ? "organizations" : "people";
  const graphMode = searchParams.get("view") === "graph";
  const people = manager.workspace.contacts.filter(
    (contact) => contact.status !== "archived" && (contact.entityType ?? "person") === "person",
  );
  const organizations = manager.workspace.contacts.filter(
    (contact) => contact.status !== "archived" && contact.entityType === "organization",
  );

  const patchRelationshipColor = useCallback(
    async (contactId: string, color: string | null) => {
      await relationships.patchColor(contactId, color);
      manager.updateWorkspaceState((current) => ({
        ...current,
        contacts: current.contacts.map((contact) =>
          contact.id === contactId
            ? { ...contact, color: color ?? undefined }
            : contact,
        ),
      }));
    },
    [manager, relationships],
  );
  const patchRelationshipFollowUp = useCallback(
    async (contactId: string, followUpDate: string | null) => {
      await relationships.patchFollowUp(contactId, followUpDate);
      const nextFollowUpAt = followUpDate ? relationshipFollowUpStorageValue(followUpDate) : undefined;
      manager.updateWorkspaceState((current) => ({
        ...current,
        contacts: current.contacts.map((contact) =>
          contact.id === contactId ? { ...contact, nextFollowUpAt } : contact,
        ),
      }));
    },
    [manager, relationships],
  );

  function showRelationshipsView(view: "people" | "organizations" | "graph") {
    setQuery("");
    setFollowUpOnly(false);
    setSelectedTagId("");
    setFormExpanded(false);
    manager.cancelContactEdit();
    const params = new URLSearchParams(searchParams.toString());
    if (view === "people") params.delete("view");
    else params.set("view", view);
    const query = params.toString();
    navigateClient(query ? `/relationships?${query}` : "/relationships", {
      replace: true,
    });
  }

  if (detailContactId) {
    return <RelationshipCardDetail
      key={detailContactId}
      contactId={detailContactId}
      contacts={manager.workspace.contacts}
      onPatchColor={patchRelationshipColor}
      onPatchFollowUp={patchRelationshipFollowUp}
      relationshipTags={relationshipTags.tags}
      tagSuggestions={relationshipTags.suggestions}
      onTagsChanged={relationshipTags.reload}
      onAvatarChanged={async () => {
        const payload = await workspaceOps.workspace.get<typeof manager.workspace>();
        if (payload.workspace) manager.updateWorkspaceState(() => payload.workspace!);
      }}
      chatOwner={manager.userId}
      onSave={async (id, patch) => {
        await manager.persistWorkspaceMutation({ action: "apply", mutation: { kind: "update_contact", contactId: id, patch } });
      }}
    />;
  }

  return (
    <>
      <WorkspacePageHeader
        eyebrow={t("eyebrow")}
        title={t("summary", { people: people.length, organizations: organizations.length })}
        tabs={<WorkspaceTabs label={t("views")} value={graphMode ? "graph" : activeView}
          items={[
            { value: "people", label: t("tabs.people"), count: people.length },
            { value: "organizations", label: t("tabs.organizations"), count: organizations.length },
            { value: "graph", label: t("tabs.graph") },
          ]}
          onChange={showRelationshipsView} />}
        actions={<>
          <SuggestionsPanel destination="relationships" />
          {!graphMode && !formExpanded && !manager.editingContactId ? (
            <button type="button" className="om-button om-button-primary" onClick={() => {
              manager.setContactForm((current) => ({
                ...current,
                entityType: activeView === "people" ? "person" : "organization",
              }));
              setFormExpanded(true);
            }}>
              <Plus size={16} aria-hidden="true" />
              {activeView === "people" ? t("addPerson") : t("addOrganization")}
            </button>
          ) : null}
        </>}
      />
      <div className="om-main-scroll om-relationships-scroll">
        {!graphMode ? <div className="om-relationships-controls">
          <>
            <label className="om-relationship-search">
              <span className="om-sr-only">{activeView === "people" ? t("searchPeople") : t("searchOrganizations")}</span>
              <Search size={16} aria-hidden="true" />
              <input
                type="search"
                className="om-input"
                value={query}
                placeholder={activeView === "people" ? t("searchPeoplePlaceholder") : t("searchOrganizationsPlaceholder")}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            <button type="button" className="om-button om-button-secondary om-relationship-follow-up-filter" aria-pressed={followUpOnly} onClick={() => setFollowUpOnly(value => !value)}>
              <Flag size={15} aria-hidden="true" />{t("followUpDue")}
            </button>
            {activeView === "people" && relationshipTags.tags.length > 0 ? <label className="om-relationship-tag-filter">
              <span className="om-sr-only">{t("tags.filter")}</span>
              <select className="om-select" aria-label={t("tags.filter")} value={selectedTagId} onChange={event => setSelectedTagId(event.target.value)}>
                <option value="">{t("tags.allRelationships")}</option>
                {relationshipTags.tags.map(tag => <option key={tag.id} value={tag.id}>{tag.label} ({tag.contactIds.length})</option>)}
              </select>
            </label> : null}
          </>
        </div> : null}
        {graphMode ? (
          <RelationshipGraphView />
        ) : (
          <ObjectRouteSurface
            embedded
            surface="people"
            relationshipEntityType={
              activeView === "people" ? "person" : "organization"
            }
            relationshipQuery={query}
            relationshipFollowUpOnly={followUpOnly}
            relationshipTags={relationshipTags.tags}
            relationshipTagSuggestions={relationshipTags.suggestions}
            relationshipSelectedTagId={selectedTagId}
            onRelationshipTagClear={() => setSelectedTagId("")}
            onRelationshipTagsChanged={relationshipTags.reload}
            formExpanded={formExpanded}
            onFormExpandedChange={setFormExpanded}
            formButtonHidden
          />
        )}
      </div>
    </>
  );
}
export function KnowledgeRouteSurface({ showManagerNoteRecovery = true }: { showManagerNoteRecovery?: boolean } = {}) {
  const t = useTranslations("route");
  const library = useTranslations("knowledgeLibrary");
  const manager = useManagerWorkspace();
  const pathname = usePathname();
  const searchParams = useClientSearchParams(useNextSearchParams());
  const activeView = normalizeKnowledgeView(searchParams);
  const creation = searchParams.get("creation");
  const ct = useTranslations("creations");
  const dirty = useRef(false);
  const trackDraft = useCallback((value: boolean) => { dirty.current = value; }, []);
  const edition = Number(searchParams.get("edition")) || undefined;

  function showKnowledgeView(view: KnowledgeView) {
    if (view === activeView && !creation) return;
    if (dirty.current && !window.confirm(ct("discard"))) return;
    const params = new URLSearchParams(searchParams.toString());
    params.set("view", view);
    for (const key of ["creation", "edition", "note", "file", "memoryView", "memoryEntry"]) params.delete(key);
    navigateClient(`${pathname}?${params.toString()}`, { replace: true });
  }

  return (
    <>
      <WorkspacePageHeader
        eyebrow={t("knowledge.eyebrow")}
        tabs={<WorkspaceTabs label={library("views")} value={activeView}
          items={[
            { value: "library", label: library("title") },
            { value: "creations", label: library("creations") },
            { value: "notes", label: t("notes.title") },
            { value: "files", label: t("knowledge.files.title") },
            { value: "memory", label: t("memory.title") },
          ]}
          onChange={showKnowledgeView} />}
      />
      <div className="om-main-scroll om-knowledge-scroll">
        {activeView === "creations" && creation ? (
          <CreationStudio key={manager.userId + creation + "/" + edition} id={creation} edition={edition} onDirtyChange={trackDraft}
            managerName={manager.assistantName} navigate={(id, rev) => navigateClient(pathname + "?view=creations" +
              (id ? "&creation=" + encodeURIComponent(id) : "") + (rev ? "&edition=" + rev : ""), { replace: true })} />
        ) : activeView === "library" || activeView === "creations" ? (
          <KnowledgeLibrary key={manager.userId + activeView} creationsOnly={activeView === "creations"} notes={manager.workspace.notes} managerName={manager.assistantName}
            onNoteChange={(id, result) => manager.updateWorkspaceState(current => ({
              ...current, notes: current.notes.map(note => note.id === id ? withNoteLibrary(note, result) : note),
            }))} />
        ) : activeView === "notes" ? (
          <NotesRouteSurface requestedNoteId={searchParams.get("note")} embedded showManagerNoteRecovery={showManagerNoteRecovery} toolbarEnd={<SuggestionsPanel destination="knowledge" />} />
        ) : (
          activeView === "files" ? <KnowledgeFiles key={manager.userId}/> : <UnifiedMemoryPanel userId={manager.userId} headerActions={<SuggestionsPanel destination="knowledge" />} />
        )}
      </div>
    </>
  );
}
export function ObjectRouteSurface({
  surface,
  relationshipEntityType,
  embedded = false,
  relationshipQuery,
  relationshipFollowUpOnly = false,
  relationshipTags = [],
  relationshipTagSuggestions = [],
  relationshipSelectedTagId = "",
  onRelationshipTagClear,
  onRelationshipTagsChanged,
  formExpanded,
  onFormExpandedChange,
  formButtonHidden = false,
}: {
  surface: ObjectSurface;
  relationshipEntityType?: "person" | "organization";
  embedded?: boolean;
  relationshipQuery?: string;
  relationshipFollowUpOnly?: boolean;
  relationshipTags?: RelationshipTag[];
  relationshipTagSuggestions?: RelationshipTagSuggestion[];
  relationshipSelectedTagId?: string;
  onRelationshipTagClear?: () => void;
  onRelationshipTagsChanged?: () => Promise<void>;
  formExpanded?: boolean;
  onFormExpandedChange?: (expanded: boolean) => void;
  formButtonHidden?: boolean;
}) {
  const { relationships } = useProductTransport();
  const t = useTranslations("route");
  const nameLocale = useLocale();
  const tStatusValues = useTranslations("forms.statusValues");
  const manager = useManagerWorkspace();
  const [archivedRelationship, setArchivedRelationship] = useState<(typeof manager.workspace.contacts)[number]>();
  const objectDetailProps = {
    embedded,
    formCollapsedByDefault: embedded && !(surface === "people" && manager.editingContactId),
    formButtonLabel: nameLocale.startsWith("zh") ? ({people:"添加联系人",calendar:"添加日程"}[surface]) : ({people:"Add relationship",calendar:"Add event"}[surface]),
    formExpanded,
    onFormExpandedChange,
    formButtonHidden,
  };
  const statusLabels = (options: string[]) =>
    Object.fromEntries(
      options.map((option) => [option, tStatusValues(option)]),
    );

  if (surface === "people") {
    const filteredContacts = manager.workspace.contacts.filter(
      (contact) => contact.status !== "archived" &&
        (contact.entityType ?? "person") === (relationshipEntityType ?? "person") &&
        (!relationshipFollowUpOnly || isRelationshipFollowUpDue(contact.nextFollowUpAt)) &&
        (!relationshipSelectedTagId || relationshipTags.some(tag => tag.id === relationshipSelectedTagId && tag.contactIds.includes(contact.id))),
    );
    const peopleCounts = filteredContacts.length;
    return (
      <ObjectShell
        {...objectDetailProps}
        eyebrow={t("relationships.eyebrow")}
        title={`${peopleCounts} ${relationshipEntityType === "organization" ? "organization" : "relationship"}${peopleCounts === 1 ? "" : "s"}`}
        headerActions={archivedRelationship ? <button type="button" className="om-button om-button-secondary" onClick={async () => {
          try { await manager.persistWorkspaceMutation({ action: "apply", mutation: { kind: "update_contact", contactId: archivedRelationship.id, patch: { status: archivedRelationship.status } } }); setArchivedRelationship(undefined); }
          catch (error) { manager.setAgentStatus(error instanceof Error ? error.message : String(error)); }
        }}>{(nameLocale === "ja" ? "アーカイブを元に戻す" : nameLocale === "zh-CN" ? "撤销归档" : "Undo archive")}</button> : undefined}
        emptyTitle={t(relationshipEntityType === "organization" ? "relationships.directory.emptyOrganizationsTitle" : "relationships.directory.emptyPeopleTitle")}
        emptyDescription={t(relationshipEntityType === "organization" ? "relationships.directory.emptyOrganizationsDescription" : "relationships.directory.emptyPeopleDescription")}
        formCollapsedByDefault={!manager.editingContactId}
        formButtonLabel={
          relationshipEntityType === "organization"
            ? "Add organization"
            : "Add relationship"
        }
        formTitle={manager.editingContactId
          ? t("relationships.form.editRelationship")
          : relationshipEntityType === "organization"
            ? t("relationships.form.addOrganization")
            : t("relationships.form.addPerson")}
        onFormCancel={() => {
          manager.cancelContactEdit();
          onFormExpandedChange?.(false);
        }}
        key={manager.editingContactId ? "editing" : "list"}
        rows={[]}
        customList={
          <RelationshipsObjectList
            contacts={filteredContacts}
            allContacts={manager.workspace.contacts}
            query={relationshipQuery}
            tags={relationshipTags}
            tagSuggestions={relationshipTagSuggestions}
            selectedTagId={relationshipSelectedTagId}
            onClearTag={onRelationshipTagClear}
            onTagSuggestionResolved={onRelationshipTagsChanged}
            emptyTitle={t(relationshipEntityType === "organization" ? "relationships.directory.emptyOrganizationsTitle" : "relationships.directory.emptyPeopleTitle")}
            emptyDescription={t(relationshipEntityType === "organization" ? "relationships.directory.emptyOrganizationsDescription" : "relationships.directory.emptyPeopleDescription")}
            onOpen={(id) => {
              navigateClient(`/relationships/${id}`);
            }}
            onPatchColor={async (contactId, color) => {
              await relationships.patchColor(contactId, color);
              manager.updateWorkspaceState((current) => ({
                ...current,
                contacts: current.contacts.map((contact) =>
                  contact.id === contactId
                    ? { ...contact, color: color ?? undefined }
                    : contact,
                ),
              }));
            }}
            onPeopleAdded={relationshipEntityType === "organization" ? undefined : (saved) => {
              manager.updateWorkspaceState((current) => {
                const known = new Set(current.contacts.map((contact) => contact.id));
                return { ...current, contacts: [...saved.filter((contact) => !known.has(contact.id)), ...current.contacts] };
              });
            }}
            onPeopleRemoved={(contactIds) => {
              const removed = new Set(contactIds);
              manager.updateWorkspaceState((current) => ({ ...current, contacts: current.contacts.filter((contact) => !removed.has(contact.id)) }));
            }}
          />
        }
        onEdit={(id) => {
          const item = manager.workspace.contacts.find(
            (contact) => contact.id === id,
          );
          if (item) manager.editContact(item);
        }}
        form={
          <ObjectForm onSubmit={manager.createContact}>
            <ObjectField
              label={t("relationships.form.name")}
              value={manager.contactForm.label}
              onChange={(value) =>
                manager.setContactForm((current) => ({
                  ...current,
                  label: value,
                }))
              }
            />
            {[...new Set(["en","ja","zh-CN",...Object.keys(manager.contactForm.localizedLabels??{})])].map(language=><ObjectField key={language} label={({en:nameLocale.startsWith("zh")?"英文姓名":"English name",ja:nameLocale.startsWith("zh")?"日文姓名":"Japanese name","zh-CN":nameLocale.startsWith("zh")?"中文姓名":"Chinese name"} as Record<string,string>)[language]??language} value={manager.contactForm.localizedLabels?.[language]??""} onChange={value=>manager.setContactForm(current=>({...current,localizedLabels:{...current.localizedLabels,[language]:value}}))}/>)}
            <ObjectSelect
              label="Type"
              value={manager.contactForm.entityType ?? "person"}
              onChange={(value) =>
                manager.setContactForm((current) => ({
                  ...current,
                  entityType: value as "person" | "organization",
                }))
              }
              options={["person", "organization"]}
              labels={{ person: "Person", organization: "Organization" }}
            />
            <ObjectField
              label="Email"
              type="email"
              value={manager.contactForm.email}
              onChange={(value) =>
                manager.setContactForm((current) => ({
                  ...current,
                  email: value,
                }))
              }
            />
            <ObjectField
              label={t("relationships.form.phone")}
              type="tel"
              maxLength={80}
              value={manager.contactForm.phone}
              onChange={(value) =>
                manager.setContactForm((current) => ({
                  ...current,
                  phone: value,
                }))
              }
            />
            {manager.contactForm.entityType === "organization" ? (
              <ObjectField
                label={t("relationships.form.location")}
                maxLength={240}
                value={manager.contactForm.location}
                onChange={(value) =>
                  manager.setContactForm((current) => ({
                    ...current,
                    location: value,
                  }))
                }
              />
            ) : (
              <ObjectField
                label={t("relationships.form.organization")}
                value={manager.contactForm.organization}
                onChange={(value) =>
                  manager.setContactForm((current) => ({
                    ...current,
                    organization: value,
                  }))
                }
              />
            )}
            <ObjectSelect
              label="Status"
              value={manager.contactForm.status}
              onChange={(value) =>
                manager.setContactForm((current) => ({
                  ...current,
                  status: value,
                }))
              }
              options={["lead", "active", "paused", "archived"]}
              labels={statusLabels(["lead", "active", "paused", "archived"])}
            />
            <ObjectField
              label="Notes"
              value={manager.contactForm.notes}
              onChange={(value) =>
                manager.setContactForm((current) => ({
                  ...current,
                  notes: value,
                }))
              }
            />
            <button className="om-button om-button-primary" type="submit">
              {manager.editingContactId
                ? "Save relationship"
                : "Add relationship"}
            </button>
            {manager.editingContactId ? <button type="button" className="om-button om-button-secondary" onClick={async () => {
              const contact = manager.workspace.contacts.find(item => item.id === manager.editingContactId);
              if (!contact) return;
              try { await manager.persistWorkspaceMutation({ action: "apply", mutation: { kind: "update_contact", contactId: contact.id, patch: { status: "archived" } } }); setArchivedRelationship(contact); manager.cancelContactEdit(); onFormExpandedChange?.(false); }
              catch (error) { manager.setAgentStatus(error instanceof Error ? error.message : String(error)); }
            }}>{(nameLocale === "ja" ? "アーカイブ関係" : nameLocale === "zh-CN" ? "归档关系" : "Archive relationship")}</button> : null}
          </ObjectForm>
        }
      />
    );
  }

  if (surface === "calendar") return <CalendarRouteSurface />;

  return null;
}
function ObjectShell({
  embedded = false,
  emptyDescription,
  emptyTitle,
  eyebrow,
  form,
  formCollapsedByDefault,
  formButtonLabel,
  formTitle,
  onFormCancel,
  formExpanded: controlledFormExpanded,
  onFormExpandedChange,
  formButtonHidden = false,
  headerActions,
  onEdit,
  rows,
  customList,
  title,
}: {
  embedded?: boolean;
  emptyDescription: string;
  emptyTitle: string;
  eyebrow: string;
  form: React.ReactNode;
  formCollapsedByDefault?: boolean;
  formButtonLabel?: string;
  formTitle?: string;
  onFormCancel?: () => void;
  formExpanded?: boolean;
  onFormExpandedChange?: (expanded: boolean) => void;
  formButtonHidden?: boolean;
  headerActions?: React.ReactNode;
  onEdit: (id: string) => void;
  rows: {
    id: string;
    title: string;
    meta: string;
    status: string;
    details?: string[];
    action?: React.ReactNode;
  }[];
  customList?: React.ReactNode;
  title: string;
}) {
  const [internalFormExpanded, setInternalFormExpanded] = useState(!formCollapsedByDefault);
  const formExpanded = controlledFormExpanded ?? internalFormExpanded;
  const setFormExpanded = (expanded: boolean) => {
    setInternalFormExpanded(expanded);
    onFormExpandedChange?.(expanded);
  };
  const hasList = customList !== undefined || rows.length > 0;
  const showForm = !formCollapsedByDefault || formExpanded;
  return (
    <>
      {!embedded && <WorkspacePageHeader
        eyebrow={eyebrow}
        title={title}
        actions={headerActions}
      />}
      {embedded && headerActions ? <div className="om-actions-row">{headerActions}</div> : null}
      <div className={embedded ? "om-embedded-content" : "om-main-scroll"}>
        <div className="om-object-layout" data-form-open={showForm}>
          <section
            className={showForm ? "om-card" : "om-object-create"}
            aria-label={`${eyebrow} form`}
            hidden={!showForm && formButtonHidden}
          >
            {showForm ? (
              <>
                {formTitle || onFormCancel ? (
                  <div className="om-object-form-header">
                    {formTitle ? <h2>{formTitle}</h2> : null}
                    <button
                      type="button"
                      className="om-button om-button-quiet om-button-small"
                      onClick={() => {
                        setFormExpanded(false);
                        onFormCancel?.();
                      }}
                    >
                      <X size={16} aria-hidden="true" />
                      Cancel
                    </button>
                  </div>
                ) : formCollapsedByDefault ? (
                  <button
                    type="button"
                    className="om-text-button"
                    onClick={() => setFormExpanded(false)}
                  >
                    Cancel
                  </button>
                ) : null}
                {form}
              </>
            ) : (
              <button
                type="button"
                className="om-button om-button-secondary"
                onClick={() => setFormExpanded(true)}
              >
                {formButtonLabel ?? `Add ${eyebrow.toLowerCase()}`}
              </button>
            )}
          </section>
          <section aria-label={`${eyebrow} list`}>
            {customList ? (
              customList
            ) : hasList ? (
              <div className="om-object-list">
                {rows.map((row) => (
                  <article
                    key={row.id}
                    className="om-object-row"
                  >
                    <button
                      type="button"
                      className="om-object-row-body"
                      onClick={() => onEdit(row.id)}
                    >
                      <div className="om-object-row-title">{row.title}</div>
                      <div className="om-object-row-meta">{row.meta}</div>
                      {row.details?.slice(0, 3).map((detail) => (
                        <div key={detail} className="om-object-row-meta">
                          {detail}
                        </div>
                      ))}
                    </button>
                    <div className="om-row-actions">
                      <StatusBadge status={row.status} />
                      {row.action}
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <EmptyState
                icon={<FileText size={22} />}
                title={emptyTitle}
                description={emptyDescription}
              />
            )}
          </section>
        </div>
      </div>
    </>
  );
}
function ObjectForm({
  children,
  onSubmit,
}: {
  children: React.ReactNode;
  onSubmit: () => void;
}) {
  return (
    <form
      className="om-object-form"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {children}
    </form>
  );
}
function ObjectField({
  label,
  onChange,
  value,
  type = "text",
  maxLength,
}: {
  label: string;
  onChange: (value: string) => void;
  value: string;
  type?: "text" | "email" | "tel";
  maxLength?: number;
}) {
  return (
    <label className="om-field">
      <span className="om-label">{label}</span>
      <input
        className="om-input"
        type={type}
        value={value}
        maxLength={maxLength}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}
function ObjectSelect({
  label,
  labels,
  onChange,
  options,
  value,
}: {
  label: string;
  labels?: Record<string, string>;
  onChange: (value: string) => void;
  options: string[];
  value: string;
}) {
  return (
    <label className="om-field">
      <span className="om-label">{label}</span>
      <select
        className="om-select"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map((option) => (
          <option key={option} value={option}>
            {labels?.[option] ?? option}
          </option>
        ))}
      </select>
    </label>
  );
}
function normalizeKnowledgeView(params: URLSearchParams): KnowledgeView {
  const view = params.get("view");
  if (view === "memory" || view === "files" || view === "notes" || view === "library" || view === "creations") return view;
  if (params.has("note")) return "notes";
  if (params.has("file")) return "files";
  if (params.has("memoryEntry") || params.has("memoryView")) return "memory";
  return "library";
}
function reviewDependencyText(
  packet: ReviewPacketSummary,
  dependency: ReviewPacketSummary["dependencies"][number],
) {
  const mutation = packet.mutations.find(
    (item) => item.id === dependency.mutationId,
  );
  const dependencyIds =
    mutation?.dependsOnMutationIds ?? dependency.missingSelectedDependencyIds;
  if (dependencyIds.length === 0) return "";
  const labels = dependencyIds
    .map((id) => packet.mutations.find((item) => item.id === id))
    .filter((item): item is ReviewPacketSummary["mutations"][number] => Boolean(item))
    .map((item) => mutationDisplay(item).title);
  if (labels.length === 0) return "";
  return dependency.missingSelectedDependencyIds.length > 0
    ? `Needs ${labels.join(", ")} selected first.`
    : `Uses ${labels.join(", ")}.`;
}
function compactStrings(values: Array<string | undefined | null | false>) {
  return values.filter(
    (value): value is string =>
      typeof value === "string" && value.trim().length > 0,
  );
}

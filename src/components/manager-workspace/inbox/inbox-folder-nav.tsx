"use client";
import { useEffect, useId, useMemo, useState, type DragEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { Check, ChevronDown, Eye, EyeOff, MailMinus, Minus, Pin, PinOff, Plus, RotateCcw, Settings2, Target, Undo2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type { EmailLabelWithCounts, InboxViewCounts, MailStatus } from "@/lib/types";
import { MAX_INBOX_CATEGORIES, visibleMailStatuses } from "@/lib/inbox-query";
import { cycleInboxChip, recentPicksBeforeClick, setCategoryHidden, setLeftOutOfInbox, setPicksBeforeClick, setSortingHidden, sortingKey } from "@/lib/inbox-view-selection";
import { useHiddenSorting, useInboxLeftOut, useInboxOnlyView } from "@/lib/use-inbox-view-selection";
import { setSidebarSectionOpen, useSidebarSectionOpen } from "@/components/chrome/sidebar-inbox-slot";
import { NotesMenu, type NotesMenuAnchor, type NotesMenuItem } from "../NotesMenu";
/** The drag data type an Inbox row carries: a JSON array of message ids. */
export const INBOX_MESSAGE_DRAG_TYPE = "application/x-albarque-message-ids";
/** Categories shown before "Show all" when none are pinned. */
const UNPINNED_PREVIEW = 6;
/** From this many categories on, the list offers a filter box. */
const FILTER_THRESHOLD = 10;
/**
 * What a click on a sidebar entry selects. A plain click shows only that entry, or clears it when it
 * is already the only one. Ctrl or ⌘-click keeps the include, exclude, clear cycle of the filter chips.
 */
export function nextFolderSelection(selections: string[], value: string, combine: boolean) {
  if (combine) return cycleInboxChip(selections, value);
  return selections.length === 1 && selections[0] === value ? [] : [value];
}
/**
 * What the box beside a sidebar entry does: adds the entry to the selection, or takes it out when
 * it is already in. An entry that was filtered out is added instead.
 */
export function toggleFolderInclusion(selections: string[], value: string) {
  if (selections.includes(value)) return selections.filter(entry => entry !== value);
  return [...selections.filter(entry => entry !== "!" + value), value];
}
/** Filters an entry out of the selection, or stops filtering it out. */
export function toggleFolderExclusion(selections: string[], value: string) {
  if (selections.includes("!" + value)) return selections.filter(entry => entry !== "!" + value);
  return [...selections.filter(entry => entry !== value), "!" + value];
}
/** Reads the message ids an Inbox row drag carries, or none for any other drag. */
export function draggedMessageIds(transfer: Pick<DataTransfer, "getData" | "types"> | null) {
  if (!transfer || !Array.from(transfer.types ?? []).includes(INBOX_MESSAGE_DRAG_TYPE)) return [];
  try {
    const value = JSON.parse(transfer.getData(INBOX_MESSAGE_DRAG_TYPE)) as unknown;
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string" && id.length > 0) : [];
  } catch {
    return [];
  }
}
type FolderKind = "status" | "category";
type FolderMenu = { anchor: NotesMenuAnchor; kind: FolderKind; value: string; name: string };
/** Whether a key press belongs to something else on the page (typing, a dialog, a menu). */
function keyTakenElsewhere(event: KeyboardEvent) {
  if (event.defaultPrevented) return true;
  const target = event.target instanceof HTMLElement ? event.target : null;
  if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return true;
  // Only an overlay on screen counts: some closed dialogs stay mounted, hidden.
  return Array.from(document.querySelectorAll<HTMLElement>("[role=dialog], [role=alertdialog], [role=menu], dialog[open]"))
    .some(element => element.getClientRects().length > 0);
}
export type InboxPicks = { statuses: string[]; categories: string[] };
export function InboxFolderNav({ statuses, categories, labels, counts, openCounts, onStatuses, onCategories, onIntent, onManage, onCreate, onPin, pendingPinIds, onDropMessages, onlyCategory = null, onOnly, onBack }: {
  statuses: string[];
  categories: string[];
  labels: EmailLabelWithCounts[];
  counts: InboxViewCounts | null;
  openCounts?: InboxViewCounts | null;
  onStatuses: (next: string[]) => void;
  onCategories: (next: string[]) => void;
  onIntent: (statuses: string[], categories: string[]) => void;
  onManage: (button: HTMLButtonElement) => void;
  onCreate: (button: HTMLButtonElement) => void;
  /** Pinning and dropping mail on a category are offered only on the Inbox page. */
  onPin?: (label: EmailLabelWithCounts) => void;
  pendingPinIds?: Set<string>;
  onDropMessages?: (label: EmailLabelWithCounts, messageIds: string[]) => void;
  /** The category shown by itself ("only this"), while Back can restore the picks before it. */
  onlyCategory?: string | null;
  /**
   * Shows one category by itself; `before` is what was picked until then. `doubleClick` says it came
   * from a double-click, whose first click already changed the picks.
   */
  onOnly?: (category: string, before: InboxPicks, doubleClick?: boolean) => void;
  /** Leaves "only this" and restores the picks from before it. */
  onBack?: () => void;
}) {
  const locale = useLocale();
  const copy = useTranslations("inboxFilters");
  const statusCopy = useTranslations("inbox.classification.workflows");
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState("");
  // A category a click just unpicked keeps its row while the pointer stays on it, so the second click of
  // a double-click (however slow the system's double-click time) still lands. 5 s is Windows' longest.
  const [lingering, setLingering] = useState<string | null>(null);
  useEffect(() => {
    if (!lingering) return;
    const timer = window.setTimeout(() => setLingering(null), 5000);
    return () => window.clearTimeout(timer);
  }, [lingering]);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [menu, setMenu] = useState<FolderMenu | null>(null);
  const [showHidden, setShowHidden] = useState<Record<FolderKind, boolean>>({ status: false, category: false });
  const idPrefix = useId();
  const statusOpen = useSidebarSectionOpen("mailStatus");
  const categoriesOpen = useSidebarSectionOpen("categories");
  const hidden = useHiddenSorting();
  const leftOut = useInboxLeftOut();
  const canGoBack = Boolean(onlyCategory && onBack);
  const onlyView = useInboxOnlyView();
  const onlyBefore = onlyCategory && onlyView ? onlyView.before.categories : [];

  useEffect(() => {
    if (!canGoBack) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || keyTakenElsewhere(event)) return;
      event.preventDefault();
      onBack?.();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [canGoBack, onBack]);

  const chosen = (selections: string[], value: string) => selections.includes(value) || selections.includes("!" + value);
  // A hidden status stays listed while it is picked, so the selection is never invisible. A hidden
  // category always sits in the Hidden group, so picking it moves nothing.
  const isHidden = (kind: FolderKind, value: string) => kind === "category" ? leftOut.has(sortingKey(kind, value))
    : hidden.has(sortingKey(kind, value)) && !chosen(statuses, value);
  const shownStatuses = visibleMailStatuses.filter(status => !isHidden("status", status));
  const hiddenStatuses = visibleMailStatuses.filter(status => isHidden("status", status));
  const customLabels = useMemo(() => labels.filter(label => label.kind === "custom"), [labels]);
  const listedLabels = customLabels.filter(label => !isHidden("category", label.slug));
  const hiddenLabels = customLabels.filter(label => isHidden("category", label.slug));
  const filtering = query.trim().length > 0;
  const needle = query.trim().toLocaleLowerCase(locale);
  const shown = (() => {
    if (needle) return listedLabels.filter(label => label.name.toLocaleLowerCase(locale).includes(needle));
    const pinned = listedLabels.filter(label => label.isPinned);
    // While one category is shown by itself, the ones picked before it keep their rows, so nothing moves.
    const always = listedLabels.filter(label => label.isPinned || chosen(categories, label.slug) || chosen(onlyBefore, label.slug) || label.slug === lingering);
    if (expanded) return [...pinned, ...listedLabels.filter(label => !label.isPinned)];
    // A picked category stays where it was in the list, so picking one moves nothing.
    const preview = new Set(pinned.length > 0 ? always : [...always, ...listedLabels.filter(label => !always.includes(label)).slice(0, Math.max(0, UNPINNED_PREVIEW - always.length))]);
    return [...pinned, ...listedLabels.filter(label => !label.isPinned && preview.has(label))];
  })();
  const hiddenCount = listedLabels.length - shown.length;
  // Leaving every status out of the Inbox would empty it, so the last one can't be.
  const statusesInInbox = visibleMailStatuses.filter(status => !leftOut.has(sortingKey("status", status)));

  const formatCount = (count: number | undefined) => count === undefined ? "" : count > 999 ? "999+" : count.toLocaleString(locale);
  const isCombine = (event: ReactMouseEvent) => event.metaKey || event.ctrlKey;
  const selectionsFor = (kind: FolderKind) => kind === "status" ? statuses : categories;
  const applyFor = (kind: FolderKind) => kind === "status" ? onStatuses : onCategories;
  const categoryAtLimit = (value: string) => !chosen(categories, value) && categories.length >= MAX_INBOX_CATEGORIES;

  function openMenu(event: ReactMouseEvent<HTMLElement>, kind: FolderKind, value: string, name: string) {
    event.preventDefault();
    const trigger = event.currentTarget.querySelector<HTMLElement>(".om-inbox-folder") ?? event.currentTarget;
    // A keyboard menu key opens at the entry rather than at the corner of the window.
    const rect = trigger.getBoundingClientRect();
    const fromKeyboard = event.clientX === 0 && event.clientY === 0;
    setMenu({ anchor: { x: fromKeyboard ? rect.left + 24 : event.clientX, y: fromKeyboard ? rect.bottom : event.clientY, trigger }, kind, value, name });
  }

  function menuGroups({ kind, value }: FolderMenu): NotesMenuItem[][] {
    const selections = selectionsFor(kind);
    const apply = applyFor(kind);
    const key = sortingKey(kind, value);
    const atLimit = kind === "category" && categoryAtLimit(value);
    const included = selections.includes(value);
    const excluded = selections.includes("!" + value);
    const isLeftOut = leftOut.has(key);
    const showOnly = () => kind === "category" && onOnly ? onOnly(value, { statuses, categories }) : apply([value]);
    const first: NotesMenuItem[] = [
      { label: copy("showOnly"), icon: <Target aria-hidden="true" />, run: showOnly },
      { label: copy(included ? "removeFromFilter" : "addToFilter"), icon: <Plus aria-hidden="true" />, disabled: atLimit, run: () => apply(toggleFolderInclusion(selections, value)) },
      { label: copy(excluded ? "stopFilteringOut" : "filterOut"), icon: <Minus aria-hidden="true" />, disabled: atLimit, run: () => apply(toggleFolderExclusion(selections, value)) },
    ];
    if (kind === "category") return [first, [
      { label: copy(isLeftOut ? "showCategoryAgain" : "hideCategory"), icon: isLeftOut ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />,
        run: () => hideCategory(value, !isLeftOut) },
    ]];
    return [first, [
      { label: copy(isLeftOut ? "showInInbox" : "leaveOutOfInbox"), icon: <MailMinus aria-hidden="true" />,
        disabled: !isLeftOut && kind === "status" && statusesInInbox.length <= 1, run: () => setLeftOutOfInbox(key, !isLeftOut) },
      { label: copy("hideFromSidebar"), icon: <EyeOff aria-hidden="true" />, run: () => {
        setSortingHidden(key, true);
        // Hiding a picked entry takes it out of the selection too.
        if (included || excluded) apply(selections.filter(entry => entry !== value && entry !== "!" + value));
      } },
    ]];
  }

  function hideCategory(value: string, hide: boolean) {
    setCategoryHidden(value, hide);
    // Hiding a category that is filtered out already leaves it out; the filter token is no longer needed.
    if (hide && categories.includes("!" + value)) onCategories(categories.filter(entry => entry !== "!" + value));
  }

  function entry(kind: FolderKind, value: string, label: string, count: number | undefined, select: (event: ReactMouseEvent) => void, prefetch: () => void, extra?: { unread?: number; drop?: EmailLabelWithCounts; atLimit?: boolean; tone?: string; trailing?: ReactNode }) {
    const selections = selectionsFor(kind);
    const included = selections.includes(value);
    const excluded = selections.includes("!" + value);
    // A hidden category carries no mark of its own: the Hidden group says it.
    const isLeftOut = leftOut.has(sortingKey(kind, value)) && kind === "status";
    const isOnly = kind === "category" && onlyCategory === value && included;
    const drop = onDropMessages ? extra?.drop : undefined;
    const only = kind === "category" && onOnly;
    return <div key={value} className={"om-inbox-folder-row om-inbox-sorting-row" + (included ? " is-checked" : "") + (isOnly ? " is-only" : "")} onContextMenu={event => openMenu(event, kind, value, label)}
      onPointerLeave={lingering === value ? () => setLingering(null) : undefined}>
      <button type="button"
      className={"om-inbox-folder" + (included ? " is-included" : "") + (excluded ? " is-excluded" : "") + (drop && dropTarget === drop.id ? " is-drop-target" : "")}
      aria-label={label}
      aria-describedby={count === undefined && !isLeftOut ? undefined : `${idPrefix}-${value}-count`}
      aria-pressed={included ? true : excluded ? "mixed" : false}
      aria-haspopup="menu"
      disabled={extra?.atLimit}
      title={copy(only ? "categoryHint" : "folderHint")}
      onClick={event => {
        // The second click of a double-click is the double-click's; the first already picked the entry.
        if (only && event.detail > 1) return;
        if (only) {
          setPicksBeforeClick({ statuses, categories });
          if (included || excluded) setLingering(value);
        }
        select(event);
      }}
      onDoubleClick={only ? () => {
        if (onlyCategory === value && onBack) onBack();
        // The picks from before the double-click's first click, which already changed them.
        else onOnly?.(value, recentPicksBeforeClick() ?? { statuses, categories }, true);
      } : undefined}
      onPointerEnter={prefetch}
      onFocus={prefetch}
      onDragOver={drop ? (event: DragEvent) => {
        if (!Array.from(event.dataTransfer.types).includes(INBOX_MESSAGE_DRAG_TYPE)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        setDropTarget(drop.id);
      } : undefined}
      onDragLeave={drop ? () => setDropTarget(current => current === drop.id ? null : current) : undefined}
      onDrop={drop ? (event: DragEvent) => {
        const ids = draggedMessageIds(event.dataTransfer);
        setDropTarget(null);
        if (!ids.length) return;
        event.preventDefault();
        onDropMessages?.(drop, ids);
      } : undefined}>
      <span className="om-inbox-folder-marker" aria-hidden="true">{excluded ? "−" : ""}</span>
      {/* Albarque's own sorting carries a coloured mark; the mailbox's places carry grey icons. */}
      <span className="om-inbox-folder-mark" data-tone={extra?.tone ?? "category"} aria-hidden="true" />
      <span className="om-inbox-folder-name">{label}</span>
      {isLeftOut ? <span className="om-inbox-folder-left-out" title={copy("leftOutOfInbox")} aria-hidden="true"><MailMinus size={12} /></span> : null}
      {extra?.unread ? <span className="om-inbox-folder-dot" aria-hidden="true" /> : null}
      <span id={`${idPrefix}-${value}-count`} className="om-inbox-folder-count">
        {formatCount(count)}{isLeftOut ? <span className="om-sr-only">{` · ${copy("leftOutOfInbox")}`}</span> : null}
      </span>
    </button>
      {/* The box adds the entry to what is shown, beside what is already picked. */}
      <button type="button" role="checkbox" className="om-inbox-folder-check" aria-checked={included}
        aria-label={copy(included ? "removeNameFromFilter" : "addNameToFilter", { name: label })}
        title={copy(included ? "removeNameFromFilter" : "addNameToFilter", { name: label })}
        disabled={extra?.atLimit}
        onClick={() => applyFor(kind)(toggleFolderInclusion(selections, value))}>
        {included ? <Check size={11} strokeWidth={3} aria-hidden="true" /> : null}
      </button>
      {extra?.trailing}
    </div>;
  }

  function back() {
    // In the place of Show all, so nothing beside it moves.
    return <button type="button" className="om-icon-button om-inbox-folder-action om-inbox-folder-back" aria-label={copy("backToFilters")} title={copy("backToFiltersHint")}
      onClick={onBack}>
      <Undo2 size={13} aria-hidden="true" />
    </button>;
  }

  function reset(selected: string[], clear: () => void, name: string) {
    // Always in place, so the buttons beside it never move; it shows only while something is picked.
    return <button type="button" className="om-icon-button om-inbox-folder-action" aria-label={`${copy("resetFilter")}: ${name}`} title={copy("resetFilter")}
      hidden={!selected.length} data-reserve="true" onClick={clear}>
      <RotateCcw size={13} aria-hidden="true" />
    </button>;
  }

  function toggle(section: string, open: boolean, id: string, name: string) {
    return <button type="button" className="om-inbox-folder-toggle" aria-expanded={open} aria-controls={`${idPrefix}-${section}`}
      onClick={() => setSidebarSectionOpen(section, !open)}>
      <ChevronDown size={13} aria-hidden="true" className="om-inbox-folder-chevron" />
      <span id={id}>{name}</span>
    </button>;
  }

  function hiddenList(kind: FolderKind, entries: { value: string; name: string }[]) {
    if (!entries.length) return null;
    const open = showHidden[kind];
    return <>
      <button type="button" className="om-inbox-folder-more" aria-expanded={open} aria-controls={`${idPrefix}-hidden-${kind}`}
        onClick={() => setShowHidden(current => ({ ...current, [kind]: !current[kind] }))}>
        {copy("hiddenFolders", { count: entries.length })}
      </button>
      <div id={`${idPrefix}-hidden-${kind}`} className="om-inbox-folder-list om-inbox-sorting-hidden" hidden={!open}>
        {entries.map(({ value, name }) => <div key={value} className="om-inbox-folder-row">
          <p className="om-inbox-folder om-provider-folder-parent">
            <span className="om-inbox-folder-marker" aria-hidden="true" />
            <span className="om-inbox-folder-icon" aria-hidden="true" />
            <span className="om-inbox-folder-name">{name}</span>
          </p>
          <button type="button" className="om-icon-button om-inbox-folder-pin is-pinned"
            aria-label={copy("showFolder", { name })} title={copy("showFolder", { name })}
            onClick={() => setSortingHidden(sortingKey(kind, value), false)}>
            <Eye size={13} aria-hidden="true" />
          </button>
        </div>)}
      </div>
    </>;
  }

  function categoryEntry(label: EmailLabelWithCounts, trailing: ReactNode) {
    return entry("category", label.slug, label.name, Math.max(0, label.counts.unread),
      event => onCategories(nextFolderSelection(categories, label.slug, isCombine(event))),
      () => onIntent(statuses, nextFolderSelection(categories, label.slug, false)),
      { drop: label, atLimit: categoryAtLimit(label.slug), trailing });
  }

  /** Hidden categories: listed whole at the end, so they can still be opened, and shown again. */
  function hiddenCategoryList() {
    if (!hiddenLabels.length) return null;
    // A picked hidden category keeps the group open, so what is shown is never out of sight.
    const open = showHidden.category || hiddenLabels.some(label => chosen(categories, label.slug) || label.slug === onlyCategory || label.slug === lingering);
    return <>
      <button type="button" className="om-inbox-folder-more" aria-expanded={open} aria-controls={`${idPrefix}-hidden-category`}
        title={copy("hiddenCategoriesHint")}
        onClick={() => setShowHidden(current => ({ ...current, category: !current.category }))}>
        {copy("hiddenFolders", { count: hiddenLabels.length })}
      </button>
      <div id={`${idPrefix}-hidden-category`} className="om-inbox-folder-list om-inbox-sorting-hidden om-inbox-hidden-categories" hidden={!open}>
        {hiddenLabels.map(label => categoryEntry(label,
          <button type="button" className="om-icon-button om-inbox-folder-pin"
            aria-label={copy("showCategoryInInbox", { name: label.name })} title={copy("showCategoryInInbox", { name: label.name })}
            onClick={() => hideCategory(label.slug, false)}>
            <Eye size={13} aria-hidden="true" />
          </button>))}
      </div>
    </>;
  }

  return <div className="om-inbox-folders">
    <div role="group" aria-labelledby="om-inbox-folders-status" className="om-inbox-folder-group" data-open={statusOpen}>
      <div className="om-inbox-folder-heading">
        {toggle("mailStatus", statusOpen, "om-inbox-folders-status", copy("mailStatus"))}
        {reset(statuses, () => onStatuses([]), copy("mailStatus"))}
      </div>
      <div id={`${idPrefix}-mailStatus`} className="om-inbox-folder-list" hidden={!statusOpen}>
      {shownStatuses.map(status => {
        const openNeedsAction = status === "suggestions" && openCounts && counts;
        const count = openNeedsAction ? openCounts.suggestions : status === "fyi" && counts ? counts.fyi + counts.waiting : counts?.[status as MailStatus];
        return entry("status", status, statusCopy(status), count,
          event => onStatuses(nextFolderSelection(statuses, status, isCombine(event))),
          () => onIntent(nextFolderSelection(statuses, status, false), categories),
          { unread: openNeedsAction ? counts.suggestions : undefined, tone: status });
      })}
      {hiddenList("status", hiddenStatuses.map(status => ({ value: status, name: statusCopy(status) })))}
      </div>
    </div>
    <div role="group" aria-labelledby="om-inbox-folders-categories" className="om-inbox-folder-group" data-open={categoriesOpen}>
      <div className="om-inbox-folder-heading">
        {toggle("categories", categoriesOpen, "om-inbox-folders-categories", copy("categories"))}
        {canGoBack ? back() : reset(categories, () => onCategories([]), copy("categories"))}
        <button type="button" className="om-icon-button om-inbox-folder-action" aria-label={copy("newCategory")} title={copy("newCategory")} onClick={event => onCreate(event.currentTarget)}>
          <Plus size={14} aria-hidden="true" />
        </button>
        <button type="button" className="om-icon-button om-inbox-folder-action" aria-label={copy("manage")} title={copy("manage")} onClick={event => onManage(event.currentTarget)}>
          <Settings2 size={14} aria-hidden="true" />
        </button>
      </div>
      <div id={`${idPrefix}-categories`} className="om-inbox-folder-list" hidden={!categoriesOpen}>
      {listedLabels.length >= FILTER_THRESHOLD ? <input type="search" className="om-input om-inbox-folder-filter" value={query} placeholder={copy("filterCategories")} aria-label={copy("filterCategories")} onChange={event => setQuery(event.target.value)} /> : null}
      {customLabels.length === 0 ? <p className="om-inbox-folder-empty">{copy("noCategoriesYet")}</p> : null}
      {filtering && shown.length === 0 ? <p className="om-inbox-folder-empty">{copy("noMatchingCategories")}</p> : null}
      {shown.map(label => categoryEntry(label, onPin ? <button type="button" className={"om-icon-button om-inbox-folder-pin" + (label.isPinned ? " is-pinned" : "")}
            aria-label={copy("pinCategory", { category: label.name })} aria-pressed={label.isPinned}
            disabled={pendingPinIds?.has(label.id)} onClick={() => onPin(label)}>
            {label.isPinned ? <Pin size={13} aria-hidden="true" /> : <PinOff size={13} aria-hidden="true" />}
          </button> : null))}
      {!filtering && (hiddenCount > 0 || expanded) && listedLabels.length > 0 ? <button type="button" className="om-inbox-folder-more" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
        {expanded ? copy("showFewerCategories") : copy("showAllCategories", { count: listedLabels.length })}
      </button> : null}
      {hiddenCategoryList()}
      </div>
    </div>
    {menu ? <NotesMenu anchor={menu.anchor} label={menu.name} groups={menuGroups(menu)} close={() => setMenu(null)} /> : null}
  </div>;
}

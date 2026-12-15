"use client";
import { useId, useState, type DragEvent, type ReactNode } from "react";
import { ChevronDown, Eye, EyeOff, Folder, RotateCcw, Tag, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { ALL_FOLDERS_HIDDEN, setFolderHidden, setSidebarSectionOpen, useHiddenFolders, useSidebarSectionOpen } from "@/components/chrome/sidebar-inbox-slot";
import { ConfirmDialog } from "@/components/primitives/ConfirmDialog";
import { deleteMailFolder, folderPath, folderSource, useMailFolders, type MailFolderSummary } from "@/lib/mail-folders-client";
import { draggedMessageIds, INBOX_MESSAGE_DRAG_TYPE } from "./inbox-folder-nav";
type TreeRow = { key: string; depth: number; label: string; folder?: MailFolderSummary };
/**
 * One account's folders as a tree: each folder under its parent, indented by depth. A parent the
 * mailbox can't open (an IMAP \Noselect folder, or a Gmail label path with no label of its own)
 * still shows, as a plain heading.
 */
export function folderTreeRows(folders: MailFolderSummary[]): TreeRow[] {
  const byPath = new Map(folders.map(folder => [folderPath(folder), folder]));
  const rows: TreeRow[] = [];
  const shown = new Set<string>();
  for (const path of [...byPath.keys()].sort((a, b) => a.localeCompare(b))) {
    const parts = path.split("/").filter(Boolean);
    for (let depth = 0; depth < parts.length; depth++) {
      const prefix = parts.slice(0, depth + 1).join("/");
      if (shown.has(prefix)) continue;
      shown.add(prefix);
      const folder = byPath.get(prefix) ?? (depth === parts.length - 1 ? byPath.get(path) : undefined);
      rows.push({ key: folder?.id ?? `path:${prefix}`, depth, label: parts[depth]!, folder });
    }
  }
  return rows;
}
/**
 * Whether a folder is hidden from the sidebar: hidden itself, or inside a hidden folder of the
 * same account.
 */
export function isFolderHidden(folder: MailFolderSummary, folders: MailFolderSummary[], hidden: ReadonlySet<string>) {
  if (hidden.has(folder.id)) return true;
  const path = folderPath(folder);
  return folders.some(other => hidden.has(other.id) && other.accountId === folder.accountId && path.startsWith(`${folderPath(other)}/`));
}
type FolderAccount = { id: string; email: string; source: ReturnType<typeof folderSource> };
const SOURCE_KEYS = { gmail: "Gmail", outlook: "Outlook", other: "Other" } as const;
/**
 * The mailbox's own folders (IMAP, Outlook) and Gmail labels in the sidebar, one list per account
 * named by where they live ("Gmail labels", "Outlook folders"), apart from Albarque's categories.
 * Picking one lists the mail filed there, whatever its mail status. Dropping Inbox rows on one moves
 * them there. Each can be hidden here, or deleted in the mailbox itself after a warning.
 * Hidden while no connected account has any.
 */
export function ProviderFolderNav({ activeFolderId, onPick, onDropMessages }: {
  activeFolderId: string | null;
  onPick: (folderId: string | null) => void;
  onDropMessages?: (folder: MailFolderSummary, messageIds: string[]) => void;
}) {
  const copy = useTranslations("inboxFilters");
  const allFolders = useMailFolders();
  const hidden = useHiddenFolders();
  const allHidden = hidden.has(ALL_FOLDERS_HIDDEN);
  const [showHidden, setShowHidden] = useState(false);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<MailFolderSummary | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const idPrefix = useId();
  if (!allFolders.length) return null;
  // The open folder stays listed even when hidden, so the selection is never invisible.
  const folders = allFolders.filter(folder => folder.id === activeFolderId || (!allHidden && !isFolderHidden(folder, allFolders, hidden)));
  const hiddenFolders = allHidden ? [] : allFolders.filter(folder => hidden.has(folder.id));
  const accounts: FolderAccount[] = [];
  for (const folder of allFolders) {
    if (!accounts.some(account => account.id === folder.accountId))
      accounts.push({ id: folder.accountId, email: folder.accountEmail, source: folderSource(folder) });
  }

  function closeDelete() {
    if (deleteBusy) return;
    setDeleting(null);
    setDeleteError(null);
  }

  async function confirmDelete(folder: MailFolderSummary) {
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      const outcome = await deleteMailFolder(folder.id);
      if (!outcome.ok) {
        setDeleteError(outcome.error ?? copy("deleteFolderFailed"));
        return;
      }
      if (hidden.has(folder.id)) setFolderHidden(folder.id, false);
      if (folder.id === activeFolderId) onPick(null);
      setDeleting(null);
    } catch {
      setDeleteError(copy("deleteFolderFailed"));
    } finally {
      setDeleteBusy(false);
    }
  }

  function entry(row: TreeRow) {
    const folder = row.folder;
    // The marker carries the indent, so the row keeps the sidebar's own padding.
    const indent = row.depth ? { marginInlineStart: `${row.depth * 12}px` } : undefined;
    if (!folder) return <p key={row.key} className="om-inbox-folder om-provider-folder-parent">
      <span className="om-inbox-folder-marker" aria-hidden="true" style={indent} />
      <span className="om-inbox-folder-icon" aria-hidden="true"><Folder size={13} /></span>
      <span className="om-inbox-folder-name">{row.label}</span>
    </p>;
    const active = folder.id === activeFolderId;
    const name = folderPath(folder);
    return <div key={folder.id} className="om-inbox-folder-row">
    <button type="button"
      className={"om-inbox-folder" + (active ? " is-included" : "") + (dropTarget === folder.id ? " is-drop-target" : "")}
      aria-pressed={active}
      aria-label={folder.unread ? copy("providerFolderUnread", { name, count: folder.unread }) : name}
      title={onDropMessages ? copy("providerFolderHint") : undefined}
      onClick={() => onPick(active ? null : folder.id)}
      onDragOver={onDropMessages ? (event: DragEvent) => {
        if (!Array.from(event.dataTransfer.types).includes(INBOX_MESSAGE_DRAG_TYPE)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setDropTarget(folder.id);
      } : undefined}
      onDragLeave={onDropMessages ? () => setDropTarget(current => current === folder.id ? null : current) : undefined}
      onDrop={onDropMessages ? (event: DragEvent) => {
        const ids = draggedMessageIds(event.dataTransfer);
        setDropTarget(null);
        if (!ids.length) return;
        event.preventDefault();
        onDropMessages(folder, ids);
      } : undefined}>
      <span className="om-inbox-folder-marker" aria-hidden="true" style={indent}>{active ? "•" : ""}</span>
      <span className="om-inbox-folder-icon" aria-hidden="true">{folderSource(folder) === "gmail" ? <Tag size={13} /> : <Folder size={13} />}</span>
      <span className="om-inbox-folder-name">{row.label}</span>
      {folder.unread ? <span className="om-inbox-folder-count" aria-hidden="true">{folder.unread}</span> : null}
    </button>
    <span className="om-provider-folder-actions">
      <button type="button" className="om-icon-button om-inbox-folder-pin"
        aria-label={copy("hideFolder", { name })} title={copy("hideFolder", { name })}
        onClick={() => setFolderHidden(folder.id, true)}>
        <EyeOff size={13} aria-hidden="true" />
      </button>
      <button type="button" className="om-icon-button om-inbox-folder-pin"
        aria-label={copy("deleteFolder", { name })} title={copy("deleteFolder", { name })}
        onClick={() => { setDeleteError(null); setDeleting(folder); }}>
        <Trash2 size={13} aria-hidden="true" />
      </button>
    </span>
    </div>;
  }

  const deletingSource = deleting ? SOURCE_KEYS[folderSource(deleting)] : "Other";
  const dialog = <ConfirmDialog
    open={deleting !== null}
    title={deleting ? copy(`deleteFolderTitle${deletingSource}`, { name: folderPath(deleting) }) : ""}
    onClose={closeDelete}
    actions={<>
      <button type="button" className="om-button om-button-quiet" disabled={deleteBusy} onClick={closeDelete}>{copy("cancel")}</button>
      <button type="button" className="om-button om-button-danger" disabled={deleteBusy}
        onClick={() => { if (deleting) void confirmDelete(deleting); }}>
        {deleteBusy ? copy("deleteFolderBusy") : copy(`deleteFolderConfirm${deletingSource}`)}
      </button>
    </>}
  >
    {deleteError ? <p role="alert" className="om-provider-folder-delete-error">{deleteError}</p> : null}
    <p>{copy(`deleteFolderBody${deletingSource}`)}</p>
  </ConfirmDialog>;

  if (allHidden && !folders.length) return <div className="om-inbox-folders om-provider-folders">
    <button type="button" className="om-inbox-folder-more" onClick={() => setFolderHidden(ALL_FOLDERS_HIDDEN, false)}>
      <Eye size={13} aria-hidden="true" />{copy("showAllFolders", { count: allFolders.length })}
    </button>
  </div>;

  return <div className="om-inbox-folders om-provider-folders">
    {accounts.map(account => <ProviderFolderGroup key={account.id} account={account}
      heading={copy(`folderSource${SOURCE_KEYS[account.source]}`)}
      rows={folderTreeRows(folders.filter(folder => folder.accountId === account.id))}
      entry={entry}
      resetLabel={activeFolderId && folders.some(folder => folder.id === activeFolderId && folder.accountId === account.id) ? copy("resetFilter") : null}
      onReset={() => onPick(null)}
      hideAllLabel={copy("hideAllFolders")} />)}
    {hiddenFolders.length ? <div className="om-inbox-folder-list">
      <button type="button" className="om-inbox-folder-more" aria-expanded={showHidden} aria-controls={`${idPrefix}-hidden`}
        onClick={() => setShowHidden(current => !current)}>
        {copy("hiddenFolders", { count: hiddenFolders.length })}
      </button>
      <div id={`${idPrefix}-hidden`} className="om-inbox-folder-list om-provider-folders-hidden" hidden={!showHidden}>
        {hiddenFolders.map(folder => <div key={folder.id} className="om-inbox-folder-row">
          <p className="om-inbox-folder om-provider-folder-parent">
            <span className="om-inbox-folder-marker" aria-hidden="true" />
            <span className="om-inbox-folder-name" title={folder.accountEmail}>{folderPath(folder)}</span>
          </p>
          <button type="button" className="om-icon-button om-inbox-folder-pin is-pinned"
            aria-label={copy("showFolder", { name: folderPath(folder) })} title={copy("showFolder", { name: folderPath(folder) })}
            onClick={() => setFolderHidden(folder.id, false)}>
            <Eye size={13} aria-hidden="true" />
          </button>
        </div>)}
      </div>
    </div> : null}
    {dialog}
  </div>;
}
/** One account's folders or labels, under a heading that says where they live. */
function ProviderFolderGroup({ account, heading, rows, entry, resetLabel, onReset, hideAllLabel }: {
  account: FolderAccount;
  heading: string;
  rows: TreeRow[];
  entry: (row: TreeRow) => ReactNode;
  resetLabel: string | null;
  onReset: () => void;
  hideAllLabel: string;
}) {
  const section = `folders:${account.id}`;
  const open = useSidebarSectionOpen(section);
  const idPrefix = useId();
  if (!rows.length) return null;
  return <div role="group" aria-label={`${heading} · ${account.email}`} className="om-inbox-folder-group" data-open={open}>
    <div className="om-inbox-folder-heading">
      <button type="button" className="om-inbox-folder-toggle" aria-expanded={open} aria-controls={`${idPrefix}-list`}
        onClick={() => setSidebarSectionOpen(section, !open)}>
        <ChevronDown size={13} aria-hidden="true" className="om-inbox-folder-chevron" />
        <span>{heading}</span>
      </button>
      {resetLabel ? <button type="button" className="om-icon-button om-inbox-folder-action" aria-label={`${resetLabel}: ${heading}`} title={resetLabel} onClick={onReset}>
        <RotateCcw size={13} aria-hidden="true" />
      </button> : null}
      <button type="button" className="om-icon-button om-inbox-folder-action" aria-label={hideAllLabel} title={hideAllLabel}
        onClick={() => setFolderHidden(ALL_FOLDERS_HIDDEN, true)}>
        <EyeOff size={13} aria-hidden="true" />
      </button>
    </div>
    <div id={`${idPrefix}-list`} className="om-inbox-folder-list" hidden={!open}>
      <p className="om-provider-folder-account-name" title={account.email}>{account.email}</p>
      {rows.map(entry)}
    </div>
  </div>;
}
/**
 * Folder picking where the sidebar isn't shown (phones): a list of every folder by its path.
 */
export function ProviderFolderSelect({ activeFolderId, onPick }: {
  activeFolderId: string | null;
  onPick: (folderId: string | null) => void;
}) {
  const copy = useTranslations("inboxFilters");
  const folders = useMailFolders();
  if (!folders.length) return null;
  const accounts = [...new Set(folders.map(folder => folder.accountEmail))];
  const option = (folder: MailFolderSummary) => <option key={folder.id} value={folder.id}>
    {folderPath(folder)}{folder.unread ? ` (${folder.unread})` : ""}
  </option>;
  return <label className="om-provider-folder-select">
    <span>{copy("folders")}</span>
    <select value={activeFolderId ?? ""} onChange={event => onPick(event.target.value || null)}>
      <option value="">{copy("allFolders")}</option>
      {accounts.length > 1
        ? accounts.map(account => <optgroup key={account} label={account}>{folders.filter(folder => folder.accountEmail === account).map(option)}</optgroup>)
        : folders.map(option)}
    </select>
  </label>;
}

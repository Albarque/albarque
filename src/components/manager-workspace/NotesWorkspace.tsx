"use client";
import { RestoreAgentNotesBackup } from "@/components/RestoreAgentNotesBackup";
import { useProductTransport } from "@/lib/product-transport/context";
import { isLibraryNote, withNoteLibrary, type LibraryTarget } from "@/lib/knowledge-library";
import { DismissibleDialog } from "@/components/primitives/DismissibleDialog";
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { BookOpen, CalendarDays, ChevronDown, ChevronRight, Clipboard, Copy, Download, Ellipsis, FileText, Folder, FolderInput, FolderPlus, History, PanelLeft, Pencil, Plus, Redo2, Search, Trash2, Undo2, X } from "lucide-react";
import { isReservedNoteTitle, localNoteDate } from "@/lib/notes";
import type { Note } from "@/lib/types";
import { patchTaskCommand, type WorkspaceMutationCommand } from "@/lib/workspace-mutations";
import { NoteLinkedItems } from "./NoteActions";
import { useManagerWorkspace } from "./ManagerWorkspaceProvider";
import { NoteVersionHistory } from "./NoteVersionHistory";
import { NoteEditor } from "./NoteEditor";
import { NotesMenu, notesMenuAnchor, type NotesMenuAnchor } from "./NotesMenu";
import "./notes-workspace.css";
const ROOT = "Notes";
const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const parent = (path: string) => path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
const inFolder = (path: string, folder: string) => path === folder || path.startsWith(folder + "/");
const cleanPath = (path: string) => path.split("/").filter(Boolean).join("/");
const noteFolderPath = (path: string) => path === ROOT ? "" : cleanPath(path);
type Target = { kind: "root" } | { kind: "folder"; path: string } | { kind: "note"; note: Note };
const isAssisted = (note: Note) => note.createdBy === "agent" || note.frontmatter.owner === "agent" || !!note.assistedLines?.length;
type ClipboardItem = { title: string; bodyMd: string; assisted: boolean } | { path: string; folders: string[]; notes: Note[] };
type HistoryStep = { undo: WorkspaceMutationCommand; redo: WorkspaceMutationCommand };
type Prompt = {
  title: string; label: string; value: string; danger?: boolean; description?: string;
  choices?: { value: string; label: string }[];
  submitLabel?: string;
  run: (name: string) => Promise<void>;
};
function moveNoteCommand(noteId: string, folderPath: string): WorkspaceMutationCommand {
  return { action: "apply", mutation: { kind: "update_note", noteId, patch: { folderPath } } };
}
function trust(noteId: string, trustState: Note["trustState"]): WorkspaceMutationCommand {
  return { action: "update_note_trust", noteId, trustState };
}
function folderCommand(path: string, create: boolean): WorkspaceMutationCommand {
  return { action: create ? "create_folder" : "delete_note_folder", path };
}
function noteCommand(title: string, bodyMd: string, folderPath: string, assisted = false): WorkspaceMutationCommand {
  return { action: "apply", mutation: { kind: "create_note", ...(assisted ? { assisted } : {}), title, bodyMd, folderPath, noteType: "user" } };
}
export function NotesWorkspace({ notes, toolbarEnd, showManagerNoteRecovery = false, requestedNoteId }: {
  notes: Note[];
  requestedNoteId?: string | null;
  toolbarEnd?: ReactNode;
  showManagerNoteRecovery?: boolean;
}) {
  const manager = useManagerWorkspace();
  const t = useTranslations("notesWorkspace");
  const library = useTranslations("knowledgeLibrary");
  const living = useTranslations("livingNotes");
  const organize = useProductTransport().knowledgeFiles?.organize;
  const [archived, setArchived] = useState<LibraryTarget>();
  const locale = useLocale();
  const explorerId = useId();
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<"recent" | "title">("recent");
  const [browsing, setBrowsing] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const browseButton = useRef<HTMLButtonElement>(null);
  const [context, setContext] = useState<{ target: Target; anchor: NotesMenuAnchor }>();
  const [historyNote, setHistoryNote] = useState<Note>();
  const [prompt, setPrompt] = useState<Prompt>();
  const [name, setName] = useState("");
  const [autoEdit, setAutoEdit] = useState<string>();
  const [clipboard, setClipboard] = useState<ClipboardItem>();
  const [undo, setUndo] = useState<HistoryStep[][]>([]);
  const [redo, setRedo] = useState<HistoryStep[][]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const [status, setStatus] = useState("");
  const busy = useRef(false);
  const drafts = useRef(new Map<string, string>());
  const assistedDrafts = useRef(new Set<string>());
  const dialogRef = useRef<HTMLDialogElement>(null);

  // Memory paths belong to internal notes. Keep legacy managed entries out of
  // this tree; visible user notes can still supply their own parent paths.
  const folders = (manager.workspace.noteFolders ?? []).filter(folder =>
    folder.path !== ROOT && !(folder.createdBy === "agent" &&
      (folder.path === "OpenClaw" || folder.path.startsWith("OpenClaw/_backup_"))));
  const userFolders = new Set(folders.filter(folder => folder.createdBy === "user").map(folder => folder.path));
  const paths = new Set<string>();
  for (const value of [...folders.map(folder => folder.path), ...notes.map(note => note.folderPath).filter(path => path !== ROOT)]) {
    let path = cleanPath(value);
    while (path) { paths.add(path); path = parent(path); }
  }
  const moveDestinations = [ROOT, ...[...paths].filter(path => path !== ROOT
    && (!inFolder(path, "OpenClaw") || userFolders.has(path))).sort((a, b) => a.localeCompare(b, locale))];
  const selected = notes.find(note => note.id === manager.activeNote?.id) ?? notes[0];
  const linkedNote = notes.find(note => note.id === requestedNoteId);
  const openedLink = useRef<string | null>(null);
  const { setActiveNoteId } = manager;
  useLayoutEffect(() => {
    if (!requestedNoteId) openedLink.current = null;
    if (!linkedNote || openedLink.current === linkedNote.id) return;
    openedLink.current = linkedNote.id;
    setActiveNoteId(linkedNote.id);
    setBrowsing(false);
    reveal(linkedNote.folderPath);
  }, [linkedNote, requestedNoteId, setActiveNoteId]);
  const orderedNotes = [...notes].sort((a, b) =>
    (sort === "recent" ? (Date.parse(b.updatedAt) - Date.parse(a.updatedAt)) : 0)
    || a.title.localeCompare(b.title, locale));
  const terms = query.trim().toLocaleLowerCase(locale).split(/\s+/).filter(Boolean);
  const matches = terms.length ? orderedNotes.filter(note => {
    const searchable = [note.title, note.folderPath, note.bodyMd].join("\n").toLocaleLowerCase(locale);
    return terms.every(term => searchable.includes(term));
  }) : [];
  const showBrowser = browsing || !selected;

  useLayoutEffect(() => {
    if (prompt && !dialogRef.current?.open) dialogRef.current?.showModal();
  }, [prompt]);

  function toggle(path: string) {
    setCollapsed(current => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path); else next.add(path);
      return next;
    });
  }
  function reveal(path: string) {
    setCollapsed(current => new Set([...current].filter(folder => !inFolder(path, folder))));
  }
  function openPrompt(config: Prompt) {
    setName(config.value); setPrompt(config); setFormError("");
  }
  function closePrompt() {
    dialogRef.current?.close(); setPrompt(undefined); setFormError("");
  }
  async function perform(operation: () => Promise<void>, inDialog = false) {
    if (busy.current) return;
    busy.current = true; setPending(true); setError(""); setFormError("");
    try { await operation(); if (inDialog) closePrompt(); }
    catch (failure) {
      const message = failure instanceof Error ? failure.message : t("failed");
      if (inDialog) setFormError(message); else setError(message);
    } finally { busy.current = false; setPending(false); }
  }
  function archiveNote(target: LibraryTarget, action: "archive" | "restore") {
    if (!organize) return;
    void perform(async () => {
      const result = await organize({ ...target, action });
      manager.updateWorkspaceState(current => ({
        ...current, notes: current.notes.map(note => note.id === target.id ? withNoteLibrary(note, result) : note),
      }));
      setArchived(action === "archive" ? { ...target, revision: result.library.revision } : undefined);
      if (action === "restore") manager.setActiveNoteId(target.id);
      // Old move/delete commands must not resurrect or modify an archived note.
      setUndo([]); setRedo([]); setStatus("");
    });
  }

  function record(steps: HistoryStep[]) {
    if (!steps.length) return;
    setUndo(history => [...history.slice(-29), steps]); setRedo([]);
  }
  async function applySteps(steps: HistoryStep[], backward: boolean) {
    const ordered = backward ? [...steps].reverse() : steps;
    const applied: HistoryStep[] = [];
    try {
      for (const step of ordered) {
        await manager.persistWorkspaceMutation(backward ? step.undo : step.redo);
        applied.push(step);
      }
    } catch (failure) {
      const restored = await rollback(applied, !backward);
      if (!restored) throw new Error(t("partialFailure"));
      throw failure;
    }
  }
  async function rollback(steps: HistoryStep[], backward: boolean) {
    let restored = true;
    for (const step of [...steps].reverse()) {
      try { await manager.persistWorkspaceMutation(backward ? step.undo : step.redo); }
      catch { restored = false; }
    }
    return restored;
  }
  function history(backward: boolean) {
    void perform(async () => {
      const entry = (backward ? undo : redo).at(-1);
      if (!entry) return;
      await applySteps(entry, backward);
      if (backward) { setUndo(stack => stack.slice(0, -1)); setRedo(stack => [...stack, entry]); }
      else { setRedo(stack => stack.slice(0, -1)); setUndo(stack => [...stack, entry]); }
      setStatus(t(backward ? "undone" : "redone"));
    });
  }
  async function createNote(title: string, body: string, path: string, assisted = false) {
    if (isReservedNoteTitle(title)) throw new Error(t("reservedTitle"));
    const result = await manager.persistWorkspaceMutation(noteCommand(title, body, path, assisted));
    const id = result?.appliedRefs?.find(ref => ref.objectType === "note")?.objectId;
    if (!id) throw new Error(t("failed"));
    return { id, history: { undo: trust(id, "archived"), redo: trust(id, "working") } };
  }
  function newNote(path: string) {
    openPrompt({ title: t("newNote"), label: t("title"), value: "", run: async title => {
      const result = await createNote(title, "", path || ROOT);
      record([result.history]); reveal(path); setQuery(""); setBrowsing(false);
      setAutoEdit(result.id); manager.setActiveNoteId(result.id); setStatus(t("created"));
    } });
  }
  function today() {
    void perform(async () => {
      const date = localNoteDate();
      const result = await manager.persistWorkspaceMutation({ action: "open_daily_note", date });
      const note = result?.note;
      if (!note) throw new Error(t("failed"));
      if (result.created) {
        record([{ undo: trust(note.id, "archived"), redo: trust(note.id, "working") }]);
        setAutoEdit(note.id);
      }
      reveal(note.folderPath); setQuery(""); setBrowsing(false);
      manager.setActiveNoteId(note.id); setStatus(t(result.created ? "created" : "openedToday"));
    });
  }
  function newFolder(folder: string) {
    openPrompt({ title: t("newFolder"), label: t("folderName"), value: "", run: async value => {
      if (/[/\\]/.test(value) || value === "." || value === "..") throw new Error(t("folderNameInvalid"));
      const path = folder ? folder + "/" + value : value;
      if (path === ROOT || paths.has(path)) throw new Error(t("folderExists"));
      const steps = [{ undo: folderCommand(path, false), redo: folderCommand(path, true) }];
      await applySteps(steps, false); record(steps); reveal(path); setQuery(""); setBrowsing(true); setStatus(t("folderCreated"));
    } });
  }
  function folderContents(path: string) {
    return {
      folders: folders.filter(folder => inFolder(folder.path, path)).map(folder => folder.path),
      notes: notes.filter(note => inFolder(note.folderPath, path)),
    };
  }
  function canChangeFolder(path: string) {
    const contents = folderContents(path);
    return contents.folders.every(folder => userFolders.has(folder))
      && !contents.notes.some(note => typeof note.frontmatter?.dailyDate === "string");
  }
  function copy(target: Exclude<Target, { kind: "root" }>) {
    setClipboard(target.kind === "note" ? { title: target.note.title, bodyMd: target.note.bodyMd, assisted: isAssisted(target.note) }
      : { path: target.path, ...folderContents(target.path) });
    setStatus(t("copied"));
  }
  function paste(folder: string) {
    if (!clipboard) return;
    void perform(async () => {
      if ("title" in clipboard) {
        const result = await createNote(t("copyName", { name: clipboard.title }).slice(0, 200), clipboard.bodyMd, folder || ROOT, clipboard.assisted);
        record([result.history]); manager.setActiveNoteId(result.id); reveal(folder); setStatus(t("pasted")); return;
      }
      const base = t("copyName", { name: leaf(clipboard.path) });
      let name = base;
      let target = folder ? folder + "/" + name : name;
      for (let suffix = 2; paths.has(target); suffix++) {
        name = base + " " + suffix; target = folder ? folder + "/" + name : name;
      }
      const sourcePath = clipboard.path;
      const targetPath = (path: string) => target + path.slice(sourcePath.length);
      const steps: HistoryStep[] = [];
      try {
        for (const path of [sourcePath, ...clipboard.folders.filter(path => path !== sourcePath).sort()]) {
          const destination = targetPath(path);
          const step = { undo: folderCommand(destination, false), redo: folderCommand(destination, true) };
          await manager.persistWorkspaceMutation(step.redo); steps.push(step);
        }
        for (const note of clipboard.notes) {
          const result = await createNote(note.title, note.bodyMd, targetPath(note.folderPath), isAssisted(note));
          steps.push(result.history);
        }
      } catch (failure) {
        if (!await rollback(steps, true)) throw new Error(t("partialFailure"));
        throw failure;
      }
      record(steps); reveal(target); setStatus(t("pasted"));
    });
  }
  function deleteTarget(target: Exclude<Target, { kind: "root" }>) {
    const note = target.kind === "note" ? target.note : undefined;
    const contents = target.kind === "folder" ? folderContents(target.path) : undefined;
    const title = note?.title ?? (target.kind === "folder" ? leaf(target.path) : "");
    openPrompt({
      title: t(note ? "deleteNote" : "deleteFolder"), label: "", value: "", danger: true,
      description: t(note ? "confirmDeleteNote" : "confirmDeleteFolder", { name: title }),
      run: async () => {
        const steps = (note ? [note] : contents?.notes ?? []).map(item => ({ undo: trust(item.id, item.trustState), redo: trust(item.id, "archived") }));
        for (const path of (contents?.folders ?? []).sort((a, b) => b.length - a.length)) {
          steps.push({ undo: folderCommand(path, true), redo: folderCommand(path, false) });
        }
        await applySteps(steps, false); record(steps); setStatus(t("deleted"));
      },
    });
  }
  function rename(target: Exclude<Target, { kind: "root" }>) {
    const title = target.kind === "note" ? target.note.title : leaf(target.path);
    openPrompt({ title: t("rename"), label: target.kind === "note" ? t("title") : t("folderName"), value: title, run: async next => {
      if (next === title) return;
      const steps: HistoryStep[] = [];
      if (target.kind === "note") {
        if (isReservedNoteTitle(next)) throw new Error(t("reservedTitle"));
        const command = (value: string): WorkspaceMutationCommand => ({ action: "apply", mutation: { kind: "update_note", noteId: target.note.id, patch: { title: value } } });
        steps.push({ undo: command(title), redo: command(next) });
      } else {
        if (/[/\\]/.test(next) || next === "." || next === "..") throw new Error(t("folderNameInvalid"));
        const newPath = [parent(target.path), next].filter(Boolean).join("/");
        if (newPath === ROOT || paths.has(newPath)) throw new Error(t("folderExists"));
        const contents = folderContents(target.path);
        const destination = (path: string) => newPath + path.slice(target.path.length);
        for (const path of [...new Set([target.path, ...contents.folders])].sort()) {
          steps.push({ undo: folderCommand(destination(path), false), redo: folderCommand(destination(path), true) });
        }
        for (const note of contents.notes) {
          steps.push({ undo: moveNoteCommand(note.id, note.folderPath), redo: moveNoteCommand(note.id, destination(note.folderPath)) });
        }
        for (const path of contents.folders.sort((a, b) => b.length - a.length)) {
          steps.push({ undo: folderCommand(path, true), redo: folderCommand(path, false) });
        }
        reveal(newPath);
      }
      await applySteps(steps, false); record(steps); setStatus(t("renamed"));
    } });
  }
  function moveNote(note: Note) {
    const choices = moveDestinations.filter(path => path !== (noteFolderPath(note.folderPath) || ROOT))
      .map(path => ({ value: path, label: path === ROOT ? t("allNotes") : path }));
    openPrompt({
      title: t("moveNote"), label: t("destinationFolder"), value: choices[0].value, choices,
      submitLabel: t("move"),
      run: async destination => {
        const steps = [{ undo: moveNoteCommand(note.id, note.folderPath), redo: moveNoteCommand(note.id, destination) }];
        await applySteps(steps, false);
        record(steps); reveal(destination); setStatus(t("moved"));
      },
    });
  }

  function showContext(event: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>, target: Target) {
    event.preventDefault(); event.stopPropagation();
    const trigger = event.currentTarget.querySelector<HTMLElement>("[data-notes-actions]") ?? event.currentTarget;
    const anchor = notesMenuAnchor(trigger);
    if ("clientX" in event && (event.clientX || event.clientY)) { anchor.x = event.clientX; anchor.y = event.clientY; }
    setContext({ target, anchor });
  }
  function menuKeys(event: KeyboardEvent<HTMLElement>, target: Target) {
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) showContext(event, target);
  }
  function actions(target: Target, label: string) {
    return <button type="button" className="om-notes-icon" data-notes-actions aria-haspopup="menu" aria-label={t("actionsFor", { name: label })}
      onClick={event => { event.stopPropagation(); setContext({ target, anchor: notesMenuAnchor(event.currentTarget) }); }}><Ellipsis size={17} aria-hidden /></button>;
  }
  function row(target: Target, label: string, button: ReactNode, key: string) {
    return <div className="om-notes-row" key={key} data-selected={target.kind === "note" && selected?.id === target.note.id}
      onContextMenu={event => showContext(event, target)} onKeyDown={event => menuKeys(event, target)}>
      {button}{actions(target, label)}
    </div>;
  }
  function exportNote(note: Note) {
    const url = URL.createObjectURL(new Blob([note.bodyMd], { type: "text/markdown;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = note.title.replace(/[<>:"/\\|?*]/g, "_") + ".md";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function noteRow(note: Note, showPath = false) {
    const Icon = note.frontmatter?.dailyDate ? CalendarDays : FileText;
    return row({ kind: "note", note }, note.title, <button type="button" className="om-notes-row-main"
      aria-current={selected?.id === note.id ? "page" : undefined}
      onClick={() => {
        setAutoEdit(undefined); manager.setActiveNoteId(note.id); reveal(note.folderPath);
        setBrowsing(false);
        if (browseButton.current?.getClientRects().length) browseButton.current.focus();
      }}><Icon size={16} aria-hidden /><span className="om-notes-row-label"><span>{note.title}</span>
        {showPath && <small>{noteFolderPath(note.folderPath) || t("allNotes")}</small>}
      </span></button>, note.id);
  }

  function tree(path: string): ReactNode {
    return <>
      {[...paths].filter(child => parent(child) === path).sort((a, b) => leaf(a).localeCompare(leaf(b))).map(child => {
        const open = !collapsed.has(child), Chevron = open ? ChevronDown : ChevronRight, label = leaf(child);
        return <div key={child}>
          {row({ kind: "folder", path: child }, label, <button className="om-notes-row-main" type="button" aria-expanded={open} onClick={() => toggle(child)}><Chevron size={13} aria-hidden /><Folder size={16} aria-hidden /><span>{label}</span></button>, child)}
          {open && <div className="om-notes-children">{tree(child)}</div>}
        </div>;
      })}
      {orderedNotes.filter(note => noteFolderPath(note.folderPath) === path).map(note => noteRow(note))}
    </>;
  }
  const target = context?.target ?? { kind: "root" };
  const destination = target.kind === "folder" ? target.path : target.kind === "note" ? noteFolderPath(target.note.folderPath) : "";
  const contextLabel = target.kind === "folder" ? leaf(target.path) : target.kind === "note" ? target.note.title : t("allNotes");
  const editable = target.kind === "folder" ? canChangeFolder(target.path) : target.kind === "note";
  const dailyNote = target.kind === "note" && typeof target.note.frontmatter?.dailyDate === "string";
  const movableNote = target.kind === "note" && target.note.noteType === "user" && !dailyNote
    && (noteFolderPath(target.note.folderPath) !== "" || moveDestinations.length > 1);

  return <section className="om-notes-workspace" aria-label={t("allNotes")}>
    <div className="om-notes-toolbar">
      <button className="om-button om-button-primary" type="button" disabled={pending} onClick={() => newNote("")}><Plus size={16} aria-hidden />{t("newNote")}</button>
      <button className="om-button om-button-secondary" type="button" disabled={pending} onClick={today}><CalendarDays size={16} aria-hidden />{t("today")}</button>
      <button className="om-button om-button-secondary" type="button" disabled={pending} onClick={() => newFolder("")}><FolderPlus size={16} aria-hidden />{t("newFolder")}</button>
      {showManagerNoteRecovery && manager.workspace.agentsNoteId && <RestoreAgentNotesBackup
        onRestore={restored => manager.updateWorkspaceState(workspace => ({
          ...workspace,
          notes: workspace.notes.map(note => note.id === restored.id ? { ...note, ...restored } : note)
        }))}
      />}
      {toolbarEnd && <div className="om-notes-toolbar-end">{toolbarEnd}</div>}
    </div>
    {requestedNoteId && !linkedNote && <p role="status" className="quiet">{living("sourceUnavailable")}</p>}
    {error && <p role="alert" className="om-notes-error">{error}</p>}
    {selected && <button type="button" ref={browseButton} className="om-button om-button-secondary om-notes-browse"
      aria-expanded={showBrowser} aria-controls={explorerId} onClick={() => setBrowsing(!showBrowser)}>
      <PanelLeft size={16} aria-hidden />{t(showBrowser ? "backToNote" : "browseNotes")}
    </button>}
    <div className="om-notes-grid" data-browsing={showBrowser} data-has-note={!!selected}>
      <aside id={explorerId} className="om-notes-sidebar" aria-label={t("allNotes")} onContextMenu={event => showContext(event, { kind: "root" })} onKeyDown={event => menuKeys(event, { kind: "root" })}>
        <div className="om-notes-sidebar-heading"><strong>{t("allNotes")}</strong>{actions({ kind: "root" }, t("allNotes"))}</div>
        <div className="om-notes-search">
          <Search size={15} aria-hidden />
          <input ref={searchInput} type="search" className="om-input" aria-label={t("searchNotes")} placeholder={t("searchNotes")}
            value={query} onChange={event => setQuery(event.target.value)}
            onKeyDown={event => { if (event.key === "Escape" && query) { event.preventDefault(); setQuery(""); } }} />
          {query && <button type="button" className="om-notes-icon" aria-label={t("clearSearch")}
            onClick={() => { setQuery(""); searchInput.current?.focus(); }}><X size={15} aria-hidden /></button>}
        </div>
        <div className="om-notes-list-controls">
          <span className="quiet" role="status">{t(terms.length ? "matchCount" : "noteCount", { count: terms.length ? matches.length : notes.length })}</span>
          <select className="om-input" aria-label={t("sortNotes")} value={sort}
            onChange={event => setSort(event.target.value === "title" ? "title" : "recent")}>
            <option value="recent">{t("sortRecent")}</option>
            <option value="title">{t("sortTitle")}</option>
          </select>
        </div>
        <div className="om-notes-list">
          {terms.length ? (matches.length ? matches.map(note => noteRow(note, true)) : <p className="quiet">{t("noMatches")}</p>) : tree("")}
          {!terms.length && !paths.size && !notes.length && <p className="quiet">{t("folderEmpty")}</p>}
        </div>
      </aside>
      {selected ? <NoteEditor key={selected.id} note={selected}
        assistantName={manager.assistantName}
        linkedItems={dirty => isLibraryNote(selected) && <NoteLinkedItems key={selected.id} dirty={dirty} noteId={selected.id}
          tasks={manager.workspace.tasks} events={manager.workspace.calendarItems}
          onToggle={task => manager.persistWorkspaceMutation(patchTaskCommand(task.id, {
            status: task.status === "done" ? "open" : "done",
            completedAt: task.status === "done" ? null : new Date().toISOString(),
          }))} />}
        onLinked={item => manager.updateWorkspaceState(current => "task" in item
          ? { ...current, tasks: [item.task, ...current.tasks.filter(task => task.id !== item.task.id)] }
          : { ...current, calendarItems: [item.event, ...current.calendarItems.filter(event => event.id !== item.event.id)] })}
        onApplied={(bodyMd, updatedAt, assistedLines) => manager.updateWorkspaceState(current => ({
          ...current, notes: current.notes.map(item => item.id === selected.id && item.updatedAt === selected.updatedAt
            ? { ...item, bodyMd, updatedAt, assistedLines } : item),
        }))}
        onArchive={organize && isLibraryNote(selected) ? () => archiveNote({
          kind: "note", id: selected.id, revision: selected.library?.revision ?? 0,
        }, "archive") : undefined}
        initialEdit={autoEdit === selected.id} initialDraft={drafts.current.get(selected.id)} onDraft={(body, savedVersion) => {
        if (body !== undefined) drafts.current.set(selected.id, body);
        else if (drafts.current.get(selected.id) === savedVersion) {
          drafts.current.delete(selected.id);
          assistedDrafts.current.delete(selected.id);
        }
      }} onAssisted={() => assistedDrafts.current.add(selected.id)} onSave={async bodyMd => {
        await manager.persistWorkspaceMutation({ action: "apply", mutation: { kind: "update_note", noteId: selected.id,
          ...(assistedDrafts.current.has(selected.id) ? { assisted: true } : {}), patch: { bodyMd } } });
      }} onApprove={selected.trustState === "working" ? () => perform(async () => {
        await manager.persistWorkspaceMutation(trust(selected.id, "approved"));
      }) : undefined} /> : <div className="om-notes-empty"><div><BookOpen size={26} aria-hidden /><h3>{t("emptyTitle")}</h3><p>{t("emptyBody")}</p></div></div>}
    </div>
    {archived && <div role="status">{library("archivedItem")} <button type="button" className="om-button om-button-secondary"
      disabled={pending} onClick={() => archiveNote(archived, "restore")}>{library("undo")}</button></div>}
    <p className="om-notes-status quiet" role="status">{status}</p>
    {context && <NotesMenu anchor={context.anchor} label={contextLabel} close={() => setContext(undefined)} groups={[
      target.kind === "note" ? [] : [
        { label: t("newNote"), icon: <FileText />, disabled: pending, run: () => newNote(destination) },
        { label: t("today"), icon: <CalendarDays />, disabled: pending, run: today },
        { label: t("newFolder"), icon: <FolderPlus />, disabled: pending, run: () => newFolder(destination) },
      ],
      [
        ...(target.kind !== "root" ? [{ label: t("copy"), icon: <Copy />, run: () => copy(target) }] : []),
        ...(target.kind === "note" ? [] : [{ label: t("paste"), icon: <Clipboard />, disabled: pending || !clipboard, run: () => paste(destination) }]),
        ...(target.kind !== "root" ? [{ label: t("rename"), icon: <Pencil />, disabled: pending || !editable || dailyNote, run: () => rename(target) }] : []),
        ...(movableNote && target.kind === "note" ? [{ label: t("moveNote"), icon: <FolderInput />, disabled: pending, run: () => moveNote(target.note) }] : []),
        ...(target.kind === "note" ? [{ label: t("versionHistory"), icon: <History />, run: () => setHistoryNote(target.note) }] : []),
        ...(target.kind === "note" ? [{ label: t("exportMarkdown"), icon: <Download />, run: () => exportNote(target.note) }] : []),
      ],
      [
        { label: t("undo"), icon: <Undo2 />, disabled: pending || !undo.length, run: () => history(true) },
        { label: t("redo"), icon: <Redo2 />, disabled: pending || !redo.length, run: () => history(false) },
      ],
      target.kind !== "root" ? [{ label: t(target.kind === "note" ? "deleteNote" : "deleteFolder"), icon: <Trash2 />, disabled: pending || !editable, danger: true, run: () => deleteTarget(target) }] : [],
    ]} />}
    {historyNote && <NoteVersionHistory key={historyNote.id} note={historyNote} close={() => setHistoryNote(undefined)} />}
    <DismissibleDialog className="om-notes-dialog" ref={dialogRef} aria-labelledby="notes-prompt-title" onCancel={event => { event.preventDefault(); if (!pending) closePrompt(); }}>
      {prompt && <form onSubmit={event => { event.preventDefault(); if (prompt.danger || name.trim()) void perform(() => prompt.run(name.trim()), true); }}>
        <h3 id="notes-prompt-title">{prompt.title}</h3>
        {prompt.danger ? <p>{prompt.description}</p> : <label>{prompt.label}{prompt.choices
          ? <select className="om-input" value={name} onChange={event => setName(event.target.value)} autoFocus>
            {prompt.choices.map(choice => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
          </select>
          : <input className="om-input" required maxLength={200} value={name} onChange={event => setName(event.target.value)} autoFocus />}
        </label>}
        {formError && <p role="alert" className="om-notes-error">{formError}</p>}
        <div className="om-notes-dialog-actions">
          <button type="button" className="om-button om-button-secondary" disabled={pending} onClick={closePrompt} autoFocus={prompt.danger}>{t("cancel")}</button>
          <button type="submit" className="om-button om-button-primary" data-danger={prompt.danger} disabled={pending || (!prompt.danger && !name.trim())}>{prompt.submitLabel ?? (prompt.danger ? t("delete") : prompt.title === t("rename") ? t("rename") : t("create"))}</button>
        </div>
      </form>}
    </DismissibleDialog>
  </section>;
}

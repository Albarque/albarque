"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { DismissibleDialog } from "@/components/primitives/DismissibleDialog";
import { useDownload } from "@/components/downloads/DownloadProvider";
import { memo, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Archive, CalendarDays, ChevronRight, CodeXml, Download, HelpCircle, Keyboard, MessageCircle, Sparkles, X } from "lucide-react";
import { isLibraryNote } from "@/lib/knowledge-library";
import { NoteConversation } from "./NoteConversation";
import type { LinkedAction } from "@/lib/living-notes";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Note } from "@/lib/types";
import { NOTE_AI_ACTIONS, NOTE_AI_MAX_INSTRUCTIONS, NOTE_AI_MAX_TEXT, isDailyNoteDate, type NoteAiAction } from "@/lib/notes";
import { NotesMenu, notesMenuAnchor, type NotesMenuAnchor } from "./NotesMenu";
const formats = [
  { name: "heading", before: "## ", after: "" },
  { name: "bold", before: "**", after: "**" },
  { name: "italic", before: "*", after: "*" },
  { name: "bullet", before: "- ", after: "" },
  { name: "checklist", before: "- [ ] ", after: "" },
  { name: "quote", before: "> ", after: "" },
  { name: "link", before: "[", after: "](https://example.org)" },
  { name: "code", before: "\x60", after: "\x60" },
] as const;
type Format = typeof formats[number];
type Range = { start: number; end: number };
type Proposal = { text: string; range: Range; original: string };
const markdownPlugins = [remarkGfm];
const Markdown = memo(function Markdown({ value, preview = false }: { value: string; preview?: boolean }) {
  return <ReactMarkdown skipHtml remarkPlugins={markdownPlugins} components={{
    img: ({ alt }) => alt ? <span>{alt}</span> : null,
    ...(preview ? { a: ({ children }: { children?: React.ReactNode }) => <span>{children}</span> } : {}),
  }}>{value}</ReactMarkdown>;
});
function lineAt(text: string, position: number) {
  const start = position > 0 ? text.lastIndexOf("\n", position - 1) + 1 : 0;
  const next = text.indexOf("\n", position);
  return { start, end: next < 0 ? text.length : next };
}
function lineRanges(text: string) {
  let start = 0;
  return text.split("\n").map(line => {
    const range = { start, end: start + line.length, line };
    start = range.end + 1;
    return range;
  });
}
type LiveLine = ReturnType<typeof lineRanges>[number] & {
  display?: "marker" | "code" | "table";
  cells?: string[];
  header?: boolean;
};
function liveLines(text: string): LiveLine[] {
  const lines: LiveLine[] = lineRanges(text);
  const splitCells = (line: string) => line.trim().replace(/^\||(?<!\\)\|$/g, "").split(/(?<!\\)\|/);
  let fence: { character: string; length: number } | undefined;
  let table = false;
  for (let i = 0; i < lines.length; i++) {
    const row = lines[i], opening = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(row.line);
    if (fence) {
      const close = opening && opening[1][0] === fence.character && opening[1].length >= fence.length && !opening[2].trim();
      row.display = close ? "marker" : "code";
      if (close) fence = undefined;
    } else if (opening) {
      row.display = "marker";
      fence = { character: opening[1][0], length: opening[1].length };
      table = false;
    } else if (row.line.includes("|") && lines[i + 1] && splitCells(lines[i + 1].line).every(cell => /^\s*:?-+:?\s*$/.test(cell))) {
      row.display = "table"; row.header = true; row.cells = splitCells(row.line);
      lines[++i].display = "marker";
      table = true;
    } else if (table && row.line.includes("|")) {
      row.display = "table"; row.cells = splitCells(row.line);
    } else table = false;
  }
  return lines;
}
function downloadNote(title: string, body: string, download: ((href: string, name: string) => void) | null) {
  const url = URL.createObjectURL(new Blob([body], { type: "text/markdown;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url; link.download = title.endsWith(".md") ? title : title + ".md";
  if (download) download(url, link.download); else link.click(); setTimeout(() => URL.revokeObjectURL(url), 0);
}
export function NoteEditor({ note, assistantName, linkedItems, onLinked, onApplied, initialEdit = false, initialDraft, onDraft, onAssisted, onSave, onApprove, onArchive }: {
  assistantName?: string;
  linkedItems?: (dirty: boolean) => React.ReactNode;
  onLinked?: (item: LinkedAction) => void;
  onApplied?: (body: string, updatedAt: string, assisted: number[]) => void;
  note: Note;
  initialEdit?: boolean;
  initialDraft?: string;
  onDraft: (body: string | undefined, savedVersion?: string) => void;
  onAssisted?: () => void;
  onSave: (body: string) => Promise<void>;
  onApprove?: () => void;
  onArchive?: () => void;
}) {
  const { workspaceOps, noteConversation } = useProductTransport();
  const chat = useTranslations("livingNotes");
  const [conversation, setConversation] = useState<{ selection?: Range }>();
  const [applying, setApplying] = useState(false);
  const canChat = assistantName && onApplied && noteConversation && isLibraryNote(note) && note.trustState !== "archived";
  const t = useTranslations("notesWorkspace");
  const library = useTranslations("knowledgeLibrary");
  const download = useDownload();
  const locale = useLocale();
  const [draft, setDraft] = useState(initialDraft);
  const [mode, setEdit] = useState<boolean>();
  const edit = mode ?? (initialEdit || initialDraft !== undefined);
  const [source, setSource] = useState(false);
  const [active, setActive] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [formatAnchor, setFormatAnchor] = useState<NotesMenuAnchor>();
  const [help, setHelp] = useState<"guide" | "shortcuts">("guide");
  const [aiOpen, setAiOpen] = useState(false);
  const [instructions, setInstructions] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState("");
  const [proposal, setProposal] = useState<Proposal>();
  const input = useRef<HTMLTextAreaElement>(null);
  const helpDialog = useRef<HTMLDialogElement>(null);
  const panelPrompt = useRef<HTMLTextAreaElement>(null);
  const aiButton = useRef<HTMLButtonElement>(null);
  const selection = useRef<Range>({ start: 0, end: 0 });
  const focus = useRef<Range>(null);
  const autoFocused = useRef(false);
  const undo = useRef<string[]>([]);
  const redo = useRef<string[]>([]);
  const aiRequest = useRef<AbortController>(null);
  const saveRequest = useRef(false);
  const body = (draft ?? note.bodyMd).replace(/\r\n?/g, "\n");
  const activeRange = lineAt(body, Math.min(active, body.length));
  const inputRange = source ? { start: 0, end: body.length } : activeRange;
  const canSave = draft !== undefined && draft !== note.bodyMd;
  const noteDate = isDailyNoteDate(note.frontmatter?.dailyDate) ? note.frontmatter.dailyDate : undefined;
  const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
  const modifier = isMac ? "⌘" : "Ctrl";

  useEffect(() => () => { aiRequest.current?.abort(); }, []);
  useLayoutEffect(() => {
    const field = input.current;
    if (!field) return;
    if (initialEdit && !autoFocused.current) {
      autoFocused.current = true;
      focus.current ??= { start: 0, end: 0 };
    }
    if (!source) { field.style.height = "auto"; field.style.height = field.scrollHeight + 2 + "px"; }
    if (focus.current) {
      const range = focus.current;
      focus.current = null;
      field.focus({ preventScroll: true });
      field.setSelectionRange(range.start - inputRange.start, range.end - inputRange.start);
    }
  });

  function rememberSelection() {
    const field = input.current;
    if (field) selection.current = { start: inputRange.start + field.selectionStart, end: inputRange.start + field.selectionEnd };
    return selection.current;
  }
  function focusAt(range: Range) {
    selection.current = range; focus.current = range; setActive(range.start);
  }
  function changeBody(value: string, remember = true) {
    if (applying || value === body) return;
    if (remember) { undo.current = [...undo.current.slice(-99), body]; redo.current = []; }
    setDraft(value); onDraft(value); setSaveError("");
  }
  function replace(range: Range, text: string, nextSelection: Range) {
    changeBody(body.slice(0, range.start) + text + body.slice(range.end));
    focusAt(nextSelection);
    // Formatting can update the selection without changing the document.

  }
  function textHistory(back: boolean) {
    const stack = back ? undo.current : redo.current;
    const value = stack.pop();
    if (value === undefined) return;
    (back ? redo : undo).current.push(body);
    const at = Math.min(selection.current.start, value.length);
    changeBody(value, false); focusAt({ start: at, end: at });
  }
  async function save() {
    if (saveRequest.current || !canSave) return true;
    saveRequest.current = true; setSaving(true); setSaveError("");
    const version = body;
    try {
      await onSave(version);
      onDraft(undefined, version);
      // A later local edit stays dirty while an earlier version is saving.
      setDraft(current => current === version ? undefined : current);
      return true;
    } catch (failure) {
      setSaveError(failure instanceof Error ? failure.message : t("failed"));
      return false;
    } finally { saveRequest.current = false; setSaving(false); }
  }
  function switchMode(next: boolean, nextSource = source) {
    if (edit === next && source === nextSource) return;
    const range = rememberSelection();
    if (next) {
      const end = nextSource ? range.end : Math.min(range.end, lineAt(body, range.start).end);
      focusAt({ start: range.start, end });
      setSource(nextSource);
    } else {
      selection.current = { start: range.start, end: range.start };
    }
    setEdit(next);
  }
  function applyFormat(format: Format) {
    const { before, after } = format;
    const range = selection.current;
    const label = t("examples." + format.name);
    const text = body.slice(range.start, range.end);
    if (!after) {
      const line = lineAt(body, range.start);
      const empty = !body.slice(line.start, line.end).trim();
      const offset = line.start + before.length;
      replace({ start: line.start, end: empty ? line.end : line.start }, before + (empty ? label : ""), {
        start: empty ? offset : range.start + before.length, end: empty ? offset + label.length : range.end + before.length,
      });
    } else {
      const value = text || label;
      const start = range.start + before.length;
      replace(range, before + value + after, { start, end: start + value.length });
    }
    setEdit(true);
  }
  function handleInput(field: HTMLTextAreaElement) {
    const value = field.value;
    const range = { start: inputRange.start + field.selectionStart, end: inputRange.start + field.selectionEnd };
    selection.current = range;
    if (!source && value.includes("\n")) focusAt(range);
    changeBody(body.slice(0, inputRange.start) + value + body.slice(inputRange.end));
  }
  function openHelp(kind: "guide" | "shortcuts") {
    rememberSelection(); setHelp(kind);
    helpDialog.current?.showModal();
  }
  function onEditorKey(event: KeyboardEvent<HTMLElement>) {
    if ((event.target as HTMLElement).closest(".om-note-linked")) return;
    if (applying || event.defaultPrevented || event.nativeEvent.isComposing || helpDialog.current?.open) return;
    const inInput = event.target === input.current;
    if (event.target === panelPrompt.current) return;
    if (event.ctrlKey || event.metaKey) {
      const key = event.key.toLowerCase();
      if (key === "e") { event.preventDefault(); switchMode(!edit); }
      else if (key === "/") { event.preventDefault(); openHelp("shortcuts"); }
      else if (key === "s" && edit) { event.preventDefault(); void save(); }
      else if (inInput && ["b", "i", "z", "y"].includes(key)) {
        event.preventDefault(); rememberSelection();
        if (key === "b" || key === "i") applyFormat(formats[key === "b" ? 1 : 2]);
        else textHistory(key === "z" && !event.shiftKey);
      }
      return;
    }
    if (!inInput || source || event.shiftKey || event.altKey) return;
    const range = rememberSelection();
    if (range.start !== range.end) return;
    const { start, end } = activeRange;
    const caret = range.start;
    if (event.key === "Backspace" && caret === start && start > 0) {
      event.preventDefault(); replace({ start: start - 1, end: start }, "", { start: start - 1, end: start - 1 }); return;
    }
    if (event.key === "Delete" && caret === end && end < body.length) {
      event.preventDefault(); replace({ start: end, end: end + 1 }, "", { start: end, end }); return;
    }
    const field = input.current;
    const wraps = field && field.scrollHeight > parseFloat(getComputedStyle(field).lineHeight) * 2;
    const previous = event.key === "ArrowLeft" && caret === start || event.key === "ArrowUp" && (!wraps || caret === start);
    const next = event.key === "ArrowRight" && caret === end || event.key === "ArrowDown" && (!wraps || caret === end);
    if (previous && start > 0 || next && end < body.length) {
      event.preventDefault();
      const adjacent = lineAt(body, previous ? start - 1 : end + 1);
      const point = event.key === "ArrowLeft" ? adjacent.end : event.key === "ArrowRight" ? adjacent.start : Math.min(adjacent.start + caret - start, adjacent.end);
      focusAt({ start: point, end: point });
    }
  }
  function toggleAI() {
    setConversation(undefined);
    rememberSelection();
    if (aiOpen) {
      aiRequest.current?.abort(); aiRequest.current = null; setAiBusy(false);
      setAiOpen(false); aiButton.current?.focus();
    } else {
      setAiOpen(true);
      requestAnimationFrame(() => panelPrompt.current?.focus());
    }
  }
  async function askAI(action: NoteAiAction) {
    if (aiRequest.current || !workspaceOps.notes.assist) return;
    const range = selection.current;
    const picked = edit && range.end > range.start;
    const context = picked ? body.slice(range.start, range.end) : body;
    if (!context.trim() || context.length > NOTE_AI_MAX_TEXT) { setAiError(t("aiInputSize")); return; }
    const controller = new AbortController();
    aiRequest.current = controller; setAiBusy(true); setAiError(""); setProposal(undefined);
    try {
      const response = await workspaceOps.notes.assist({ action, text: context, instructions, locale }, controller.signal);
      const result: { suggestion?: string } = response.ok ? response.value : {};
      if (!response.ok || typeof result.suggestion !== "string") throw new Error(t("aiFailed"));
      if (!controller.signal.aborted) setProposal({ text: result.suggestion, original: body, range: picked ? range : { start: body.length, end: body.length } });
    } catch {
      if (!controller.signal.aborted) setAiError(t("aiFailed"));
    } finally {
      if (aiRequest.current === controller) { aiRequest.current = null; setAiBusy(false); }
    }
  }
  function applyAI(replaceSelection: boolean) {
    if (!proposal) return;
    if (body !== proposal.original) { setAiError(t("aiChanged")); setProposal(undefined); return; }
    const end = lineAt(body, proposal.range.end).end;
    const range = replaceSelection ? proposal.range : { start: end, end };
    const text = (replaceSelection || !body ? "" : "\n\n") + proposal.text + (!replaceSelection && end < body.length ? "\n" : "");
    const at = range.start + text.length;
    onAssisted?.();
    replace(range, text, { start: at, end: at });
    setProposal(undefined); setEdit(true);
  }
  const sourceField = <textarea ref={input} className="om-input om-notes-source" aria-label={t("source")}
    value={body} onChange={event => handleInput(event.currentTarget)} onSelect={rememberSelection} onBlur={rememberSelection} spellCheck={false} />;
  const shortcutRows = [
    ["switchMode", "E"], ["save", "S"], ["shortcuts", "/"], ["formats.bold", "B"], ["formats.italic", "I"], ["undoText", "Z"], ["redoText", "Shift + Z"],
  ];

  return <section className="om-note-editor" aria-label={note.title} onKeyDown={onEditorKey}>
    <div className="om-note-editor-bar">
      <div className="om-note-breadcrumb">{t("allNotes")}{note.folderPath !== "Notes" && note.folderPath.split("/").filter(Boolean).map((folder, index) => <span key={index}><ChevronRight size={12} aria-hidden />{folder}</span>)}</div>
      <div className="om-note-editor-tools">
        <div className="om-segmented" role="group" aria-label={t("noteView")}>
          <button type="button" aria-pressed={!edit} onClick={() => switchMode(false)}>{t("read")}</button>
          <button type="button" aria-pressed={edit && !source} onClick={() => switchMode(true, false)}>{t("edit")}</button>
          <button type="button" aria-pressed={edit && source} title={t("sourceHint")} onClick={() => switchMode(true, true)}><CodeXml size={15} aria-hidden />{t("source")}</button>
        </div>
        {edit && <button type="button" title={t("formatText")} aria-label={t("formatText")} aria-haspopup="menu" aria-expanded={!!formatAnchor}
          onClick={event => { rememberSelection(); setFormatAnchor(current => current ? undefined : notesMenuAnchor(event.currentTarget)); }}>Aa <span aria-hidden>⌄</span></button>}
        <button type="button" title={t("guide")} aria-label={t("guide")} onClick={() => openHelp("guide")}><HelpCircle size={16} aria-hidden /></button>
        <button type="button" title={t("shortcuts")} aria-label={t("shortcuts")} onClick={() => openHelp("shortcuts")}><Keyboard size={16} aria-hidden /></button>
        {canChat && <button type="button" aria-pressed={!!conversation} disabled={applying}
          onClick={() => {
            if (conversation) { setConversation(undefined); return; }
            if (aiOpen) toggleAI();
            const range = rememberSelection();
            setConversation(edit && range.end > range.start && !canSave ? { selection: range } : {});
          }}><MessageCircle size={16} aria-hidden />{chat("chat", { name: assistantName })}</button>}
        {workspaceOps.notes.assist && <button type="button" className="om-note-ai-button" aria-pressed={aiOpen} disabled={applying} ref={aiButton} onClick={toggleAI}><Sparkles size={16} aria-hidden />{t("ai")}</button>}
        <button type="button" title={t("download")} aria-label={t("download")} onClick={() => downloadNote(note.title, body, download)}><Download size={16} aria-hidden /></button>
        {onArchive && <button type="button" title={library("archive")} aria-label={library("archive")}
          disabled={applying || saving || canSave} onClick={onArchive}><Archive size={16} aria-hidden /></button>}
        {(edit || canSave) && <button type="button" className="om-note-save" disabled={!canSave || saving} onClick={() => void save()}>{saving ? t("saving") : canSave ? t("save") : t("saved")}</button>}
      </div>
    </div>
    <div className="om-note-editor-content" data-ai-open={aiOpen || !!conversation}>
      <div className="om-note-paper">
        <article>
          {noteDate && <span className="om-note-daily"><CalendarDays size={14} aria-hidden />{t("daily")}</span>}
          <h3 className="om-note-title">{note.title}</h3>
          {linkedItems?.(canSave || saving || applying)}
          {noteDate && <p className="quiet"><time dateTime={noteDate}>{new Intl.DateTimeFormat(locale, { dateStyle: "full", timeZone: "UTC" }).format(new Date(noteDate + "T00:00:00Z"))}</time></p>}
          {onApprove && note.noteType !== "user" && <button type="button" className="om-button om-button-secondary" onClick={onApprove}>{t("approveMemory")}</button>}
          {saveError && <p className="om-notes-error" role="alert">{saveError}</p>}
          <div className="om-note-writing manager-message-markdown">
            {!edit ? (body.trim() ? <Markdown value={body} /> : <p className="quiet">{t("emptyNote")}</p>)
              : source ? sourceField : liveLines(body).map(({ start, end, line, display, cells, header }, index) => start === activeRange.start
                ? <textarea className="om-input om-notes-active-line" key={index} ref={input} rows={1} aria-label={t("line", { index: index + 1 })}
                  placeholder={t("startWriting")} value={line} onChange={event => handleInput(event.currentTarget)} onSelect={rememberSelection} onBlur={rememberSelection} spellCheck={false} />
                : <div className="om-notes-rendered-line" data-display={display} data-header={header} key={index} role="button" tabIndex={0} aria-label={t("editLine", { index: index + 1, text: line.slice(0, 140) })}
                  onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); focusAt({ start: end, end }); } }}
                  onClick={event => { event.preventDefault(); focusAt({ start: end, end }); }}>
                  {display === "code" ? <code>{line}</code> : cells ? cells.map((cell, index) => <span key={index}><Markdown value={cell.trim().replace(/\\\|/g, "|")} preview /></span>)
                    : display !== "marker" && <Markdown value={line} preview />}
                </div>)}
          </div>
          {edit && <p className="om-note-writing-hint quiet">{t(source ? "sourceHint" : "liveHint")}</p>}
        </article>
      </div>
      {conversation && canChat && <NoteConversation key={note.id} api={noteConversation} name={assistantName}
        note={note} onLinked={onLinked} selection={conversation.selection} dirty={canSave || saving} onApplying={setApplying}
        onClose={() => setConversation(undefined)} onApplied={(next, stamp, assisted) => {
          // An undo can leave the old saved body in the workspace draft cache.
          onDraft(undefined, note.bodyMd);
          undo.current = []; redo.current = []; setDraft(undefined); setActive(0);
          selection.current = { start: 0, end: 0 };
          onApplied(next, stamp, assisted);
        }} />}
      {aiOpen && <aside className="om-note-ai" aria-label={t("aiAssistance")}>
        <div className="om-note-ai-heading"><h4><Sparkles size={16} aria-hidden />{t("aiAssistance")}</h4><button type="button" className="om-notes-icon" aria-label={t("close")} onClick={toggleAI}><X size={16} aria-hidden /></button></div>
        <p className="quiet">{t("aiReview")}</p>
        <label>{t("instructions")}<textarea ref={panelPrompt} className="om-input" rows={2} maxLength={NOTE_AI_MAX_INSTRUCTIONS} value={instructions} onChange={event => setInstructions(event.target.value)} /></label>
        <div className="om-note-ai-actions">{NOTE_AI_ACTIONS.map(action => <button type="button" className="om-button om-button-secondary" key={action} disabled={aiBusy || !body.trim()} onClick={() => void askAI(action)}>{t("aiActions." + action)}</button>)}</div>
        {aiBusy && <p role="status">{t("aiWorking")}</p>}
        {aiError && <p role="alert" className="om-notes-error">{aiError}</p>}
        {proposal && <div className="om-note-ai-result">
          <h4>{t("suggestion")}</h4><div className="manager-message-markdown"><Markdown value={proposal.text} /></div>
          <div className="om-note-ai-actions">
            {proposal.range.end > proposal.range.start && <button type="button" className="om-button om-button-secondary" onClick={() => applyAI(true)}>{t("replaceSelection")}</button>}
            <button type="button" className="om-button om-button-primary" onClick={() => applyAI(false)}>{t("insertBelow")}</button>
            <button type="button" className="om-button om-button-quiet" onClick={() => setProposal(undefined)}>{t("discard")}</button>
          </div>
        </div>}
      </aside>}
    </div>
    {formatAnchor && <NotesMenu anchor={formatAnchor} label={t("formatText")} close={() => setFormatAnchor(undefined)}
      groups={[formats.map(format => ({ label: t("formats." + format.name), run: () => applyFormat(format) }))]} />}
    <DismissibleDialog className="om-notes-dialog om-notes-help" ref={helpDialog} aria-labelledby="note-help-title">
      <button type="button" className="om-notes-icon om-notes-help-close" aria-label={t("close")} onClick={() => helpDialog.current?.close()}><X size={18} aria-hidden /></button>
      <h3 id="note-help-title">{t(help)}</h3>
      <p className="quiet">{t(help === "guide" ? "guideIntro" : "shortcutsIntro")}</p>
      {help === "guide" ? <table><thead><tr><th>{t("youType")}</th><th>{t("youSee")}</th><th aria-label={t("insert")} /></tr></thead><tbody>
        {formats.map(format => {
          const example = format.before + t("examples." + format.name) + format.after;
          return <tr key={format.name}><td><strong>{t("formats." + format.name)}</strong><code>{example}</code></td><td className="manager-message-markdown"><Markdown value={example} /></td><td><button type="button" className="om-button om-button-quiet" onClick={() => { helpDialog.current?.close(); applyFormat(format); }}>{t("insert")}</button></td></tr>;
        })}
      </tbody></table> : <table><tbody>{shortcutRows.map(([label, key]) => <tr key={label}><td>{t(label)}</td><td><kbd>{modifier}</kbd> + <kbd>{key}</kbd></td></tr>)}</tbody></table>}
    </DismissibleDialog>
  </section>;
}

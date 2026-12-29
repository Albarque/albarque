"use client";
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, type Ref } from "react";
import { matchRanges } from "@/lib/extensions/journal-search";
import { parseRichText, richTextPlain, type RichBlock, type RichBlockType, type RichDoc } from "@/lib/extensions/journal";
import { applyShortcut, blocksFromText, caret, deleteSelection, ends, fits, insertBlocks, insertText, isCaret, joinBackward, joinForward, selectedBlocks, setBlockType, splitBlock, splitLongBlocks, toggleDone, type Edit, type Point, type Selected } from "./rich-text-edits";
import styles from "./journal.module.css";
/**
 * The page people write on: one editable area, so selecting, copying and
 * undoing work across paragraphs. The browser handles typing, spelling and
 * input methods inside a paragraph; everything that changes the page's
 * structure goes through rich-text-edits. What is on the page is drawn as text
 * nodes only, never as HTML.
 */

export type RichTextHandle = {
  setType: (type: RichBlockType) => void;
  insert: (text: string) => void;
  /** Put the caret at the end, or in the first empty line (a prompt's answer). */
  focus: (where?: "end" | "answer") => void;
};
/** Pasting between entries keeps lists, headings and checklists. */
const CLIPBOARD = "application/x-albarque-page";
/** Typing that continues within this time is undone as one step. */
const UNDO_GAP = 900;
const UNDO_STEPS = 200;

/* ---------- The page on screen ---------- */

const breaksOnly = (node: Node) => node.nodeName === "BR" && !node.nextSibling;
/** The text of one paragraph element. A last <br> only keeps an empty line open. */
function textOf(element: Node): string {
  let text = "";
  for (const node of element.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) text += (node as Text).data;
    else if (node.nodeName === "BR") text += breaksOnly(node) ? "" : "\n";
    else text += textOf(node);
  }
  return text;
}
const typeOf = (element: Node) => (element instanceof HTMLElement && ["h", "li", "todo", "quote"].includes(element.dataset.t ?? "") ? element.dataset.t : "p") as RichBlockType;
function readPage(root: HTMLElement): RichDoc {
  const blocks = [...root.childNodes].map((node): RichBlock => {
    const t = typeOf(node);
    const text = (node.nodeType === Node.TEXT_NODE ? (node as Text).data : textOf(node)).replace(/\u00a0/g, " ").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
    return t === "todo" ? { t, text, done: (node as HTMLElement).dataset.done === "true" } : { t, text };
  });
  return { v: 1, blocks: blocks.length ? blocks : [{ t: "p", text: "" }] };
}
/** Whether an element already shows a block, exactly as drawn here. */
function shows(element: Element | undefined, block: RichBlock) {
  if (!(element instanceof HTMLElement) || element.tagName !== "P" || typeOf(element) !== block.t || (element.dataset.done === "true") !== Boolean(block.done)) return false;
  const open = !block.text || block.text.endsWith("\n");
  const [first, second, more] = element.childNodes;
  if (more || Boolean(open) !== Boolean((block.text ? second : first)?.nodeName === "BR")) return false;
  return !block.text || (first?.nodeType === Node.TEXT_NODE && (first as Text).data === block.text);
}
function drawPage(root: HTMLElement, doc: RichDoc) {
  doc.blocks.forEach((block, i) => {
    const current = root.children[i];
    if (root.childNodes[i] === current && shows(current, block)) return;
    const element = document.createElement("p");
    element.dataset.t = block.t;
    if (block.t === "todo") element.dataset.done = String(Boolean(block.done));
    if (block.text) element.append(document.createTextNode(block.text));
    if (!block.text || block.text.endsWith("\n")) element.append(document.createElement("br"));
    const old = root.childNodes[i];
    if (old) old.replaceWith(element); else root.append(element);
  });
  while (root.childNodes.length > doc.blocks.length) root.lastChild!.remove();
}
/** A place in the DOM as a paragraph and a number of characters. */
function pointAt(root: HTMLElement, node: Node, offset: number): Point | null {
  if (node === root) {
    const blocks = root.childNodes;
    if (offset < blocks.length) return { block: offset, offset: 0 };
    return blocks.length ? { block: blocks.length - 1, offset: textOf(blocks[blocks.length - 1]).length } : { block: 0, offset: 0 };
  }
  let block: Node | null = node;
  while (block && block.parentNode !== root) block = block.parentNode;
  if (!block) return null;
  let count = 0;
  const walk = (at: Node): boolean => {
    if (at === node) {
      if (at.nodeType === Node.TEXT_NODE) count += offset;
      else for (const child of [...at.childNodes].slice(0, offset)) walk(child);
      return true;
    }
    if (at.nodeType === Node.TEXT_NODE) count += (at as Text).data.length;
    else if (at.nodeName === "BR") count += breaksOnly(at) ? 0 : 1;
    else for (const child of at.childNodes) if (walk(child)) return true;
    return false;
  };
  walk(block);
  return { block: [...root.childNodes].indexOf(block as ChildNode), offset: count };
}
function readSelection(root: HTMLElement): Selected | null {
  const selection = root.ownerDocument.getSelection();
  if (!selection?.anchorNode || !selection.focusNode || !root.contains(selection.anchorNode) || !root.contains(selection.focusNode)) return null;
  const anchor = pointAt(root, selection.anchorNode, selection.anchorOffset), focus = pointAt(root, selection.focusNode, selection.focusOffset);
  return anchor && focus ? { anchor, focus } : null;
}
function place(root: HTMLElement, { block, offset }: Point): [Node, number] {
  const element = root.childNodes[Math.min(block, root.childNodes.length - 1)] ?? root;
  const first = element.firstChild;
  return first?.nodeType === Node.TEXT_NODE ? [first, Math.min(offset, (first as Text).data.length)] : [element, 0];
}
function drawSelection(root: HTMLElement, { anchor, focus }: Selected) {
  root.ownerDocument.getSelection()?.setBaseAndExtent(...place(root, anchor), ...place(root, focus));
}
/** A change made by code doesn't scroll by itself, so follow the caret. */
function followCaret(root: HTMLElement, at: Selected) {
  const element = root.childNodes[at.focus.block];
  if (element instanceof HTMLElement) element.scrollIntoView?.({ block: "nearest" });
}

/* ---------- Writing ---------- */

type Step = Edit & { typing: boolean; time: number };
export function RichTextEditor({ value, onChange, onType, onRefused, label, placeholder, autoFocus, ref }: {
  value: RichDoc; onChange: (doc: RichDoc) => void;
  /** The style of the paragraph the caret is in, or null when it isn't on the page. */
  onType?: (type: RichBlockType | null) => void;
  /** An edit would make the entry too long to keep, so it wasn't made. */
  onRefused?: () => void;
  label: string; placeholder: string; autoFocus?: boolean; ref?: Ref<RichTextHandle>;
}) {
  const root = useRef<HTMLDivElement>(null);
  const state = useRef<Edit>({ doc: value, at: caret(value.blocks.length - 1, value.blocks[value.blocks.length - 1].text.length) });
  const past = useRef<Step[]>([]);
  const future = useRef<Step[]>([]);
  const sent = useRef(value);
  const composing = useRef(false);
  const told = useRef<RichBlockType | null>(null);
  const events = useRef({ onChange, onType, onRefused });
  useLayoutEffect(() => { events.current = { onChange, onType, onRefused }; });

  const mark = () => {
    const page = root.current;
    if (!page) return;
    const { doc } = state.current;
    page.dataset.empty = String(doc.blocks.length === 1 && doc.blocks[0].t === "p" && !doc.blocks[0].text);
  };
  const tellType = () => {
    const page = root.current;
    const type = page && page.ownerDocument.activeElement === page ? state.current.doc.blocks[state.current.at.focus.block]?.t ?? "p" : null;
    if (type === told.current) return;
    told.current = type;
    events.current.onType?.(type);
  };
  const remember = (typing: boolean) => {
    const now = Date.now();
    const last = past.current[past.current.length - 1];
    future.current = [];
    if (typing && last?.typing && now - last.time < UNDO_GAP) { last.time = now; return; }
    past.current = [...past.current.slice(1 - UNDO_STEPS), { ...state.current, typing, time: now }];
  };
  /** Take a new page. `draw` puts it on screen, unless the browser already has. */
  const take = (next: Edit, draw = true) => {
    const page = root.current;
    const split = splitLongBlocks(next);
    state.current = split;
    if (page && (draw || split !== next)) {
      drawPage(page, split.doc);
      if (page.ownerDocument.activeElement === page) { drawSelection(page, split.at); followCaret(page, split.at); }
    }
    mark();
    tellType();
    if (split.doc !== sent.current) { sent.current = split.doc; events.current.onChange(split.doc); }
  };
  const edit = (change: (from: Edit) => Edit, typing = false) => {
    const next = splitLongBlocks(change(state.current));
    if (next.doc === state.current.doc) { take(next); return; }
    if (!fits(next.doc)) { events.current.onRefused?.(); take(state.current); return; }
    remember(typing);
    take(next);
  };
  const travel = (from: typeof past, to: typeof past) => {
    const step = from.current.pop();
    if (!step) return;
    to.current.push({ ...state.current, typing: false, time: 0 });
    take({ doc: step.doc, at: step.at });
  };
  const undo = () => travel(past, future), redo = () => travel(future, past);
  /** Read back what the browser typed. */
  const read = (typed: string | null) => {
    const page = root.current;
    if (!page) return;
    const doc = readPage(page);
    const at = readSelection(page) ?? state.current.at;
    if (JSON.stringify(doc) === JSON.stringify(state.current.doc)) { state.current = { ...state.current, at }; if (!composing.current) take(state.current); return; }
    if (composing.current) { remember(true); state.current = { doc, at }; mark(); sent.current = doc; events.current.onChange(doc); return; }
    if (!fits(splitLongBlocks({ doc, at }).doc)) { events.current.onRefused?.(); take(state.current); return; }
    remember(true);
    take({ doc, at });
    const shortcut = typed === " " || typed === "\u3000" ? applyShortcut(state.current) : null;
    // Its own step, so Undo gives back the "- " that was typed.
    if (shortcut) { remember(false); take(shortcut); }
  };

  // A new document from outside (page style, speech) replaces what is here, as one step to undo.
  useLayoutEffect(() => {
    const page = root.current;
    if (!page) return;
    if (value !== sent.current) {
      remember(false);
      sent.current = value;
      const last = value.blocks.length - 1;
      state.current = { doc: value, at: caret(last, value.blocks[last].text.length) };
    }
    drawPage(page, state.current.doc);
    mark();
  }, [value]);

  const handlers = useRef({ edit, read, undo, redo, tellType, take });
  useLayoutEffect(() => { handlers.current = { edit, read, undo, redo, tellType, take }; });
  useEffect(() => {
    const page = root.current;
    if (!page) return;
    const document = page.ownerDocument;
    const here = () => { const at = readSelection(page); if (at) state.current = { ...state.current, at }; return state.current; };
    const onSelect = () => {
      if (composing.current) return;
      if (document.activeElement === page) here();
      handlers.current.tellType();
    };
    const onBeforeInput = (event: InputEvent) => {
      const { edit, undo, redo } = handlers.current;
      const type = event.inputType;
      // What an input method is composing can't be stopped; it is read once it's done.
      if (composing.current || event.isComposing) return;
      const { doc, at } = here();
      const [from, to] = ends(at);
      const act = (change: (e: Edit) => Edit, typing = false) => { event.preventDefault(); edit(change, typing); };
      if (type === "insertParagraph") return act(splitBlock);
      if (type === "insertLineBreak") return act((e) => insertText(e, "\n"));
      if (type === "historyUndo") { event.preventDefault(); return undo(); }
      if (type === "historyRedo") { event.preventDefault(); return redo(); }
      if (type === "insertUnorderedList") return act((e) => setBlockType(e, "li"));
      if (type.startsWith("delete")) {
        if (type === "deleteByDrag") return event.preventDefault();
        if (!isCaret(at)) return act(deleteSelection);
        const forward = type.endsWith("Forward");
        if (!forward && at.focus.offset === 0) return act(joinBackward);
        if (forward && at.focus.offset === doc.blocks[at.focus.block].text.length) return act(joinForward);
        return;
      }
      // Typing inside one paragraph is the browser's work. Over several, the selection goes first.
      if (["insertText", "insertReplacementText", "insertCompositionText", "insertFromComposition"].includes(type)) {
        if (from.block !== to.block && type === "insertText") act((e) => insertText(e, event.data ?? ""));
        return;
      }
      // Bold, links and anything else a page can't hold.
      event.preventDefault();
    };
    const onInput = (event: Event) => handlers.current.read((event as InputEvent).inputType === "insertText" ? (event as InputEvent).data : null);
    const onStart = () => { here(); composing.current = true; };
    const onEnd = () => { composing.current = false; handlers.current.read(null); };
    const copy = (event: ClipboardEvent) => {
      const current = here();
      if (isCaret(current.at) || !event.clipboardData) return;
      const blocks = selectedBlocks(current);
      event.preventDefault();
      event.clipboardData.setData("text/plain", blocks.length === 1 ? blocks[0].text : richTextPlain(JSON.stringify({ v: 1, blocks })));
      event.clipboardData.setData(CLIPBOARD, JSON.stringify({ v: 1, blocks }));
      if (event.type === "cut") handlers.current.edit(deleteSelection);
    };
    const put = (data: DataTransfer | null) => {
      const kept = data?.getData(CLIPBOARD);
      const text = data?.getData("text/plain") ?? "";
      const blocks = kept ? parseRichText(kept)?.blocks : undefined;
      if (!blocks && !text) return false;
      handlers.current.edit((e) => (!blocks && !/[\r\n]/.test(text) ? insertText(e, text.replace(/\u00a0/g, " ")) : insertBlocks(e, blocks ?? blocksFromText(text))));
      return true;
    };
    const onPaste = (event: ClipboardEvent) => { here(); if (put(event.clipboardData)) event.preventDefault(); };
    const onDrop = (event: DragEvent) => {
      if (!event.dataTransfer || [...event.dataTransfer.types].includes("Files")) return;
      event.preventDefault();
      const spot = document.caretPositionFromPoint?.(event.clientX, event.clientY);
      const at = spot && page.contains(spot.offsetNode) ? pointAt(page, spot.offsetNode, spot.offset) : null;
      page.focus();
      if (at) state.current = { ...state.current, at: { anchor: at, focus: at } };
      put(event.dataTransfer);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      const { edit, undo, redo } = handlers.current;
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && !event.altKey && (key === "z" || key === "y")) {
        event.preventDefault();
        if (key === "y" || event.shiftKey) redo(); else undo();
      } else if ((event.ctrlKey || event.metaKey) && key === "enter") {
        const { at, doc } = here();
        if (doc.blocks[at.focus.block]?.t === "todo") { event.preventDefault(); edit((e) => ({ ...e, doc: toggleDone(e.doc, at.focus.block) })); }
      }
    };
    // The box of a checklist line is drawn in its margin; a press there ticks it.
    const onPress = (event: MouseEvent) => {
      const line = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>("p[data-t=todo]") : null;
      if (!line || event.clientX > line.getBoundingClientRect().left + parseFloat(getComputedStyle(line).paddingInlineStart)) return;
      event.preventDefault();
      const block = [...page.children].indexOf(line);
      handlers.current.edit((e) => ({ ...e, doc: toggleDone(e.doc, block) }));
    };
    const noDrag = (event: Event) => event.preventDefault();
    document.addEventListener("selectionchange", onSelect);
    page.addEventListener("beforeinput", onBeforeInput);
    page.addEventListener("input", onInput);
    page.addEventListener("compositionstart", onStart);
    page.addEventListener("compositionend", onEnd);
    page.addEventListener("copy", copy);
    page.addEventListener("cut", copy);
    page.addEventListener("paste", onPaste);
    page.addEventListener("drop", onDrop);
    page.addEventListener("keydown", onKey);
    page.addEventListener("mousedown", onPress);
    page.addEventListener("dragstart", noDrag);
    page.addEventListener("blur", onSelect);
    return () => {
      document.removeEventListener("selectionchange", onSelect);
      page.removeEventListener("beforeinput", onBeforeInput);
      page.removeEventListener("input", onInput);
      page.removeEventListener("compositionstart", onStart);
      page.removeEventListener("compositionend", onEnd);
      page.removeEventListener("copy", copy);
      page.removeEventListener("cut", copy);
      page.removeEventListener("paste", onPaste);
      page.removeEventListener("drop", onDrop);
      page.removeEventListener("keydown", onKey);
      page.removeEventListener("mousedown", onPress);
      page.removeEventListener("dragstart", noDrag);
      page.removeEventListener("blur", onSelect);
    };
  }, []);

  const focus = (where: "end" | "answer" = "end") => {
    const page = root.current;
    if (!page) return;
    const { blocks } = state.current.doc;
    const answer = where === "answer" ? blocks.findIndex((b) => !b.text && b.t !== "h") : -1;
    const block = answer >= 0 ? answer : blocks.length - 1;
    state.current = { ...state.current, at: caret(block, blocks[block].text.length) };
    page.focus();
    drawSelection(page, state.current.at);
    followCaret(page, state.current.at);
    tellType();
  };
  useImperativeHandle(ref, () => ({
    setType: (type) => { root.current?.focus(); handlers.current.edit((e) => setBlockType(e, type)); },
    insert: (text) => { root.current?.focus(); handlers.current.edit((e) => insertText(e, text)); },
    focus,
  }));
  const first = useRef({ autoFocus, focus });
  useEffect(() => { if (first.current.autoFocus) first.current.focus(value.blocks.some((b) => b.t === "h" && b.text) ? "answer" : "end"); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return <div ref={root} className={`${styles.words} ${styles.page}`} contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true" aria-label={label} aria-placeholder={placeholder} data-placeholder={placeholder} />;
}

/* ---------- Reading ---------- */

function Marked({ text, terms }: { text: string; terms?: string[] }) {
  const ranges = terms?.length ? matchRanges(text, terms) : [];
  if (!ranges.length) return text;
  return [...ranges.flatMap(([from, to], i) => [text.slice(i ? ranges[i - 1][1] : 0, from), <mark key={from}>{text.slice(from, to)}</mark>]), text.slice(ranges[ranges.length - 1][1])];
}
/** A rich text document as the page shows it, with what was searched for marked. */
export function RichTextView({ doc, terms, level = 4, done, notDone }: { doc: RichDoc; terms?: string[]; level?: 3 | 4; done?: string; notDone?: string }) {
  const Heading = level === 3 ? "h3" : "h4";
  const groups: { type: RichBlockType; blocks: RichBlock[] }[] = [];
  for (const block of doc.blocks) {
    const last = groups[groups.length - 1];
    if (last && last.type === block.t && (block.t === "li" || block.t === "todo")) last.blocks.push(block);
    else groups.push({ type: block.t, blocks: [block] });
  }
  return (
    <div className={styles.words}>
      {groups.map((group, i) => {
        if (group.type === "li") return <ul key={i}>{group.blocks.map((b, j) => <li key={j}><Marked text={b.text} terms={terms} /></li>)}</ul>;
        if (group.type === "todo") return (
          <ul key={i} className={styles.checks}>
            {group.blocks.map((b, j) => <li key={j} data-done={b.done ? "true" : "false"}><span className="om-sr-only">{b.done ? done : notDone} </span><Marked text={b.text} terms={terms} /></li>)}
          </ul>
        );
        const b = group.blocks[0];
        // An empty line between paragraphs is space someone left on purpose; several in a row are one.
        if (!b.text.trim()) return i > 0 && i < groups.length - 1 && doc.blocks[doc.blocks.indexOf(b) - 1]?.text.trim() ? <div key={i} className={styles.gap} /> : null;
        const text = <Marked text={b.text} terms={terms} />;
        if (group.type === "h") return <Heading key={i}>{text}</Heading>;
        if (group.type === "quote") return <blockquote key={i}>{text}</blockquote>;
        return <p key={i}>{text}</p>;
      })}
    </div>
  );
}

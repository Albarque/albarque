"use client";
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, type Ref, type RefObject } from "react";
import { matchRanges } from "@/lib/extensions/journal-search";
import { emptyDoc, matchBlocks, mergeBlocks, parseRichText, richTextPlain, serializeRichText, type RichBlock, type RichBlockType, type RichDoc } from "@/lib/extensions/journal";
import { appendText, applyShortcut, blocksFromText, caret, deleteSelection, ends, fits, insertBlocks, insertText, isCaret, joinBackward, joinForward, selectedBlocks, setBlockType, splitBlock, splitLongBlocks, toggleDone, type Edit, type Point, type Selected } from "./rich-text-edits";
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
  /** Add words after what is written by now, without moving the caret of someone still writing. */
  append: (text: string) => void;
  /** Put the caret at the end, in the first empty line (a prompt's answer), or back where it was. */
  focus: (where?: "end" | "answer" | "back") => void;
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
/** Where a place on a page is once its paragraphs are `to`. If its own was changed, that is the same place in what stands there now. */
function follow({ block, offset }: Point, at: number[], to: RichBlock[]): Point {
  if (at[block] >= 0) return { block: at[block], offset };
  const kept = at.slice(0, block).findLastIndex((n) => n >= 0);
  const near = Math.min((kept < 0 ? -1 : at[kept]) + block - kept, to.length - 1);
  return { block: near, offset: Math.min(offset, to[near].text.length) };
}
/** Where the line with the caret is on screen. */
function caretLine(root: HTMLElement, { focus }: Selected): DOMRect | undefined {
  const [node, offset] = place(root, focus);
  const range = root.ownerDocument.createRange();
  range.setStart(node, offset);
  // Between two lines a caret belongs to both; the character after it says which one it is drawn on.
  if (node.nodeType === Node.TEXT_NODE && offset < (node as Text).data.length) range.setEnd(node, offset + 1);
  else if (node.nodeType === Node.TEXT_NODE && offset) range.setStart(node, offset - 1);
  const lines = range.getClientRects?.() ?? [];
  const element = (node instanceof HTMLElement ? node : node.parentElement)?.getBoundingClientRect();
  const line = lines[lines.length - 1];
  // After a line break the caret is one line further down, at the paragraph's end.
  if (line && element && range.toString() === "\n" && range.endOffset === offset) return new DOMRect(line.x, element.bottom - line.height, line.width, line.height);
  return line ?? element;
}
function scrollerOf(element: HTMLElement) {
  for (let at = element.parentElement; at; at = at.parentElement) if (/auto|scroll/.test(getComputedStyle(at).overflowY) && at.scrollHeight > at.clientHeight) return at;
  return element.ownerDocument.scrollingElement;
}
/** Space kept above and below the line being written. */
const MARGIN = 20;
/**
 * Keep the line with the caret in sight. The browser doesn't scroll after a change made by code, and
 * it doesn't know that `cover`, the toolbar at the bottom of the window, lies over the page.
 */
const followCaret = (root: HTMLElement, at: Selected, cover?: HTMLElement | null) => keepInView(root, caretLine(root, at), cover);
function keepInView(root: HTMLElement, line: DOMRect | undefined, cover?: HTMLElement | null) {
  const scroller = scrollerOf(root);
  if (!line || !scroller) return;
  const view = scroller === root.ownerDocument.scrollingElement ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect();
  const top = Math.max(0, view.top) + MARGIN;
  const bottom = Math.min(window.innerHeight, view.bottom, cover?.getBoundingClientRect().top ?? Infinity) - MARGIN;
  if (line.bottom > bottom) scroller.scrollTop += Math.min(line.bottom - bottom, line.top - top);
  else if (line.top < top) scroller.scrollTop -= top - line.top;
}

/* ---------- Writing ---------- */

type Step = Edit & { typing: boolean; time: number };
export function RichTextEditor({ value, theirs, onChange, onType, onRefused, onLeftOver, label, placeholder, emptyItem, autoFocus, cover, ref }: {
  value: RichDoc; onChange: (doc: RichDoc) => void;
  /** The value, when that is how another window left it. It goes in around what is being written here. */
  theirs?: RichDoc | null;
  /** The style of the paragraph the caret is in, or null when it isn't on the page. */
  onType?: (type: RichBlockType | null) => void;
  /** An edit would make the entry too long to keep, so it wasn't made. */
  onRefused?: () => void;
  /** Words to add after what is written didn't fit, so they weren't added. */
  onLeftOver?: (text: string) => void;
  label: string; placeholder: string; autoFocus?: boolean; ref?: Ref<RichTextHandle>;
  /** Names the box of a checklist item with nothing written in it. */
  emptyItem?: string;
  /** What lies over the bottom of the page: the line being written is kept above it. */
  cover?: RefObject<HTMLElement | null>;
}) {
  const root = useRef<HTMLDivElement>(null);
  const state = useRef<Edit>({ doc: value, at: caret(value.blocks.length - 1, value.blocks[value.blocks.length - 1].text.length) });
  const past = useRef<Step[]>([]);
  const future = useRef<Step[]>([]);
  const sent = useRef(value);
  /** While an input method composes: how the page was before, to go back to if the words don't fit. */
  const composing = useRef<{ from: Edit; past: Step[] } | null>(null);
  /** Words that arrived while an input method was at work, which a redrawn page would break off. */
  const later = useRef<string[]>([]);
  /** The page another window left, until it is on screen, and what was here when it came. */
  const coming = useRef<{ from: RichBlock[]; to: RichDoc } | null>(null);
  const told = useRef<RichBlockType | null>(null);
  const over = useRef(cover);
  const events = useRef({ onChange, onType, onRefused, onLeftOver });
  useLayoutEffect(() => { events.current = { onChange, onType, onRefused, onLeftOver }; });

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
  /** A page with what another window wrote in it. */
  const joined = (doc: RichDoc): RichDoc => {
    if (!coming.current) return doc;
    const { from, to } = coming.current, blocks = mergeBlocks(from, doc.blocks, to.blocks);
    return !blocks.length ? emptyDoc() : JSON.stringify(blocks) === JSON.stringify(to.blocks) ? to : { v: 1, blocks };
  };
  /** Take a new page. `draw` puts it on screen, unless the browser already has. */
  const take = (next: Edit, draw = true) => {
    const page = root.current;
    if (coming.current && !composing.current) {
      const join = <T extends Edit>(step: T): T => {
        const doc = joined(step.doc), at = matchBlocks(step.doc.blocks, doc.blocks);
        return { ...step, doc, at: { anchor: follow(step.at.anchor, at, doc.blocks), focus: follow(step.at.focus, at, doc.blocks) } };
      };
      next = join(next);
      // Undo takes back what was written here, and only that.
      past.current = past.current.map(join);
      future.current = future.current.map(join);
      coming.current = null;
    }
    const split = splitLongBlocks(next);
    const moved = JSON.stringify(split.at) !== JSON.stringify(state.current.at);
    state.current = split;
    if (page && (draw || split !== next)) {
      drawPage(page, split.doc);
      if (page.ownerDocument.activeElement === page) {
        drawSelection(page, split.at);
        // Ticking an item elsewhere on the page leaves the view where it is.
        if (moved) followCaret(page, split.at, cover?.current);
      }
    }
    mark();
    tellType();
    if (split.doc !== sent.current) { sent.current = split.doc; events.current.onChange(split.doc); }
  };
  /** Too long to keep. A page that already is can still be made shorter. */
  const refuse = (next: RichDoc, from: RichDoc) => !fits(next) && (fits(from) || JSON.stringify(next).length >= JSON.stringify(from).length);
  const edit = (change: (from: Edit) => Edit, typing = false) => {
    const next = splitLongBlocks(change(state.current));
    if (next.doc === state.current.doc) { take(next); return; }
    if (refuse(next.doc, state.current.doc)) { events.current.onRefused?.(); take(state.current); return; }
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
    if (composing.current) {
      remember(true);
      state.current = { doc, at };
      mark();
      if (page.ownerDocument.activeElement === page) followCaret(page, at, cover?.current);
      const whole = joined(doc);
      if (fits(splitLongBlocks({ doc: whole, at: caret(0, 0) }).doc)) { sent.current = whole; events.current.onChange(whole); }
      return;
    }
    if (refuse(splitLongBlocks({ doc, at }).doc, state.current.doc)) { events.current.onRefused?.(); take(state.current); return; }
    remember(true);
    take({ doc, at });
    const shortcut = typed === " " || typed === "\u3000" ? applyShortcut(state.current) : null;
    // Its own step, so Undo gives back the "- " that was typed.
    if (shortcut) { remember(false); take(shortcut); }
  };

  const append = (text: string) => {
    if (composing.current) { later.current.push(text); return; }
    const page = root.current;
    const here = page && readSelection(page);
    if (here) state.current = { ...state.current, at: here };
    const next = appendText(state.current.doc, text);
    if (refuse(next, state.current.doc)) { events.current.onLeftOver?.(text); return; }
    edit(({ doc, at }) => {
      const last = next.blocks.length - 1;
      // Someone writing stays where they are, unless that was the empty line at the end that the words went into.
      const { t, text: written } = doc.blocks[doc.blocks.length - 1];
      const stays = page && page.ownerDocument.activeElement === page && !(at.focus.block === doc.blocks.length - 1 && t === "p" && !written.trim());
      return { doc: next, at: stays ? at : caret(last, next.blocks[last].text.length) };
    });
  };
  /** The input method is done. What it wrote is kept if it fits, and otherwise the page is as it was. */
  const composed = () => {
    const start = composing.current, page = root.current;
    composing.current = null;
    if (!start || !page) return;
    const at = readSelection(page) ?? state.current.at;
    if (refuse(splitLongBlocks({ doc: readPage(page), at }).doc, start.from.doc)) {
      past.current = start.past;
      take(start.from);
      // Last, because a change to the page puts the message away.
      events.current.onRefused?.();
    } else read(null);
    for (const text of later.current.splice(0)) append(text);
  };
  const tick = (block: number) => edit((e) => ({ ...e, doc: toggleDone(e.doc, block) }));

  const handlers = useRef({ edit, read, composed, append, undo, redo, tellType, tick, take, joined });
  useLayoutEffect(() => { handlers.current = { edit, read, composed, append, undo, redo, tellType, tick, take, joined }; });

  // A new document from outside (page style, another view of the entry) replaces what is here, as one step to undo.
  useLayoutEffect(() => {
    const page = root.current;
    if (!page) return;
    const other = value !== sent.current && JSON.stringify(value) !== JSON.stringify(state.current.doc);
    if (other && value === theirs) {
      const { doc } = state.current, writing = page.ownerDocument.activeElement === page;
      // Empty lines at the end aren't saved, so the other window didn't take off the one someone is about to write on.
      coming.current = { from: (writing && parseRichText(serializeRichText(doc))?.blocks) || doc.blocks, to: value };
      sent.current = value;
      if (!composing.current) handlers.current.take({ doc, at: readSelection(page) ?? state.current.at });
      return;
    }
    if (other) {
      remember(false);
      sent.current = value;
      const last = value.blocks.length - 1;
      state.current = { doc: value, at: caret(last, value.blocks[last].text.length) };
    }
    // While an input method is at work the page is the browser's: redrawn, it would break the word off.
    if (other || !composing.current) drawPage(page, state.current.doc);
    mark();
  }, [value, theirs]);

  /* The boxes of checklist lines lie over the page's margin, because nothing but text can be on the page itself. */
  const boxes = useRef<HTMLDivElement>(null);
  const align = () => {
    const page = root.current;
    for (const box of boxes.current?.querySelectorAll<HTMLElement>("[data-block]") ?? []) {
      const line = page?.children[Number(box.dataset.block)];
      if (line instanceof HTMLElement) box.style.insetBlockStart = `${line.offsetTop}px`;
    }
  };
  useLayoutEffect(align);
  useEffect(() => {
    if (!root.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(align);
    observer.observe(root.current);
    return () => observer.disconnect();
  }, []);
  // The toolbar can grow, to say something, over a line that was in sight.
  useEffect(() => {
    const page = root.current, bar = cover?.current;
    if (!page || !bar || typeof ResizeObserver === "undefined") return;
    let top = bar.getBoundingClientRect().top;
    const observer = new ResizeObserver(() => {
      const line = page.ownerDocument.activeElement === page ? caretLine(page, state.current.at) : undefined, before = top;
      top = bar.getBoundingClientRect().top;
      if (line && line.bottom <= before && line.bottom > top) keepInView(page, line, bar);
    });
    observer.observe(bar);
    return () => observer.disconnect();
  }, [cover]);

  useEffect(() => {
    const page = root.current;
    if (!page) return;
    const document = page.ownerDocument, late = later.current;
    /** The caret was moved with a key, so it can be somewhere out of sight. */
    let byKey = false;
    const here = () => { const at = readSelection(page); if (at) state.current = { ...state.current, at }; return state.current; };
    const onSelect = () => {
      if (composing.current) return;
      if (document.activeElement === page) { here(); if (byKey) followCaret(page, state.current.at, over.current?.current); }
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
    const onStart = () => { composing.current = { from: here(), past: past.current }; };
    const onEnd = () => handlers.current.composed();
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
      // Selecting everything puts the caret at the end, and the page stays where it is.
      byKey = !((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a");
      if (event.isComposing || event.keyCode === 229) return;
      const { tick, undo, redo } = handlers.current;
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && !event.altKey && (key === "z" || key === "y")) {
        event.preventDefault();
        if (key === "y" || event.shiftKey) redo(); else undo();
      } else if ((event.ctrlKey || event.metaKey) && key === "enter") {
        const { at, doc } = here();
        if (doc.blocks[at.focus.block]?.t === "todo") { event.preventDefault(); tick(at.focus.block); }
      }
    };
    /** Pressing three times selects a paragraph, which the browser ends at the start of the next one. That one isn't meant. */
    const trim = () => {
      const at = readSelection(page);
      if (!at) return;
      const [from, to] = ends(at);
      if (from.block === to.block || to.offset) return;
      const end = { block: to.block - 1, offset: state.current.doc.blocks[to.block - 1].text.length };
      state.current = { ...state.current, at: at.focus === to ? { ...at, focus: end } : { ...at, anchor: end } };
      drawSelection(page, state.current.at);
    };
    const onPress = (event: MouseEvent) => {
      byKey = false;
      if (event.detail > 2) document.addEventListener("mouseup", trim, { once: true });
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
      document.removeEventListener("mouseup", trim);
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
      // Taken off the page in the middle of a word: what was waiting for its end isn't lost.
      const waiting = late.splice(0).join("\n\n");
      const next = waiting ? appendText(handlers.current.joined(state.current.doc), waiting) : null;
      if (next && fits(next)) events.current.onChange(next);
    };
  }, []);

  const focus = (where: "end" | "answer" | "back" = "end") => {
    const page = root.current;
    if (!page) return;
    const { blocks } = state.current.doc;
    const answer = where === "answer" ? blocks.findIndex((b) => !b.text && b.t !== "h") : -1;
    const block = answer >= 0 ? answer : blocks.length - 1;
    if (where !== "back") state.current = { ...state.current, at: caret(block, blocks[block].text.length) };
    const { at } = state.current;
    page.focus();
    state.current = { ...state.current, at };
    drawSelection(page, at);
    followCaret(page, at, cover?.current);
    tellType();
  };
  useImperativeHandle(ref, () => ({
    setType: (type) => { root.current?.focus(); handlers.current.edit((e) => setBlockType(e, type)); },
    insert: (text) => { root.current?.focus(); handlers.current.edit((e) => insertText(e, text)); },
    append: (text) => handlers.current.append(text),
    focus,
  }));
  const first = useRef({ autoFocus, focus });
  useEffect(() => { if (first.current.autoFocus) first.current.focus(value.blocks.some((b) => b.t === "h" && b.text) ? "answer" : "end"); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className={styles.sheetOfPaper}>
      <div ref={root} className={`${styles.words} ${styles.page}`} contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true" aria-label={label} aria-placeholder={placeholder} data-placeholder={placeholder} />
      <div ref={boxes} className={styles.words}>
        {value.blocks.map((b, i) => b.t !== "todo" ? null : (
          <input key={i} type="checkbox" className={styles.box} data-block={i} checked={Boolean(b.done)} aria-label={b.text.trim() || emptyItem}
            // A press ticks the item and leaves the caret, and a phone's keyboard, where they are.
            onMouseDown={(e) => e.preventDefault()} onFocus={(e) => { if (root.current) keepInView(root.current, e.currentTarget.getBoundingClientRect(), cover?.current); }} onChange={() => handlers.current.tick(i)} />
        ))}
      </div>
    </div>
  );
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

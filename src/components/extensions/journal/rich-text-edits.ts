import { RICH_LIMITS, type RichBlock, type RichBlockType, type RichDoc } from "@/lib/extensions/journal";
/**
 * What typing, Enter, Backspace, pasting and the style buttons do to a page,
 * as plain functions on the document and the selection. RichText.tsx draws the
 * result and puts the caret back.
 */

export type Point = { block: number; offset: number };
export type Selected = { anchor: Point; focus: Point };
export type Edit = { doc: RichDoc; at: Selected };
export const caret = (block: number, offset: number): Selected => ({ anchor: { block, offset }, focus: { block, offset } });
/** The selection's two ends in reading order. */
export function ends({ anchor, focus }: Selected): [Point, Point] {
  return anchor.block < focus.block || (anchor.block === focus.block && anchor.offset <= focus.offset) ? [anchor, focus] : [focus, anchor];
}
export const isCaret = ({ anchor, focus }: Selected) => anchor.block === focus.block && anchor.offset === focus.offset;
const make = (t: RichBlockType, text: string, done?: boolean): RichBlock => (t === "todo" ? { t, text, done: Boolean(done) } : { t, text });
const page = (blocks: RichBlock[]): RichDoc => ({ v: 1, blocks: blocks.length ? blocks : [make("p", "")] });
const replace = (doc: RichDoc, from: number, count: number, ...blocks: RichBlock[]) => page([...doc.blocks.slice(0, from), ...blocks, ...doc.blocks.slice(from + count)]);

export function deleteSelection({ doc, at }: Edit): Edit {
  if (isCaret(at)) return { doc, at };
  const [from, to] = ends(at);
  const first = doc.blocks[from.block], last = doc.blocks[to.block];
  const whole = from.block === 0 && from.offset === 0 && to.block === doc.blocks.length - 1 && to.offset === last.text.length;
  const joined = whole ? make("p", "") : make(first.t, first.text.slice(0, from.offset) + last.text.slice(to.offset), first.done);
  return { doc: replace(doc, from.block, to.block - from.block + 1, joined), at: caret(from.block, from.offset) };
}
/** Text typed or inserted inside one paragraph. */
export function insertText(edit: Edit, text: string): Edit {
  const { doc, at } = deleteSelection(edit);
  const { block, offset } = at.focus;
  const current = doc.blocks[block];
  return { doc: replace(doc, block, 1, { ...current, text: current.text.slice(0, offset) + text + current.text.slice(offset) }), at: caret(block, offset + text.length) };
}
/** Enter: a list keeps going, an empty item ends it, and a heading is followed by plain text. */
export function splitBlock(edit: Edit): Edit {
  const { doc, at } = deleteSelection(edit);
  const { block, offset } = at.focus;
  const current = doc.blocks[block];
  if (!current.text && current.t !== "p") return { doc: replace(doc, block, 1, make("p", "")), at: caret(block, 0) };
  // Enter before a heading makes room above it and leaves the heading as it is.
  if (offset === 0 && current.t === "h") return { doc: replace(doc, block, 1, make("p", ""), current), at: caret(block + 1, 0) };
  const next = current.t === "h" ? "p" : current.t;
  return { doc: replace(doc, block, 1, { ...current, text: current.text.slice(0, offset) }, make(next, current.text.slice(offset))), at: caret(block + 1, 0) };
}
/** Backspace at the start of a block: first back to plain text, then joined to the one above. */
export function joinBackward({ doc, at }: Edit): Edit {
  const { block } = at.focus;
  const current = doc.blocks[block], previous = doc.blocks[block - 1];
  if (current.t !== "p") return { doc: replace(doc, block, 1, make("p", current.text)), at: caret(block, 0) };
  if (!previous) return { doc, at };
  if (!previous.text && previous.t === "p") return { doc: replace(doc, block - 1, 2, current), at: caret(block - 1, 0) };
  return { doc: replace(doc, block - 1, 2, { ...previous, text: previous.text + current.text }), at: caret(block - 1, previous.text.length) };
}
/** Delete at the end of a block joins the one below. */
export function joinForward({ doc, at }: Edit): Edit {
  const { block } = at.focus;
  const current = doc.blocks[block], next = doc.blocks[block + 1];
  if (!next) return { doc, at };
  return { doc: replace(doc, block, 2, !current.text && current.t === "p" ? next : { ...current, text: current.text + next.text }), at: caret(block, current.text.length) };
}
/** A style button: every selected block takes the style, or goes back to plain text when all have it. */
export function setBlockType({ doc, at }: Edit, type: RichBlockType): Edit {
  const [from, to] = ends(at);
  const chosen = doc.blocks.slice(from.block, to.block + 1);
  const next = chosen.every((b) => b.t === type) ? "p" : type;
  return { doc: replace(doc, from.block, chosen.length, ...chosen.map((b) => make(next, b.text, b.done))), at };
}
export function toggleDone(doc: RichDoc, block: number): RichDoc {
  const current = doc.blocks[block];
  return current?.t === "todo" ? replace(doc, block, 1, make("todo", current.text, !current.done)) : doc;
}
const SHORTCUTS: [RegExp, RichBlockType][] = [[/^[-*•]$/, "li"], [/^#{1,3}$/, "h"], [/^\[ ?\]$/, "todo"], [/^[>＞]$/, "quote"]];
/** "- ", "# ", "[] " or "> " at the start of a line turns it into a list, a heading, a checklist or a quote. */
export function applyShortcut({ doc, at }: Edit): Edit | null {
  const { block, offset } = at.focus;
  const current = doc.blocks[block];
  if (!isCaret(at) || (current.t !== "p" && current.t !== "li") || !/[ \u3000]/.test(current.text[offset - 1] ?? "")) return null;
  const typed = current.text.slice(0, offset - 1);
  const type = SHORTCUTS.find(([pattern]) => pattern.test(typed))?.[1];
  if (!type || type === current.t || (current.t === "li" && type !== "todo")) return null;
  return { doc: replace(doc, block, 1, make(type, current.text.slice(offset))), at: caret(block, 0) };
}
/** Pasted blocks: one joins the line it lands in, several start their own. */
export function insertBlocks(edit: Edit, blocks: RichBlock[]): Edit {
  if (!blocks.length) return edit;
  const { doc, at } = deleteSelection(edit);
  const { block, offset } = at.focus;
  const current = doc.blocks[block];
  const before = current.text.slice(0, offset), after = current.text.slice(offset);
  const first = before || current.t !== "p" ? { ...current, text: before + blocks[0].text } : { ...blocks[0] };
  const added = [first, ...blocks.slice(1).map((b) => ({ ...b }))];
  const last = added[added.length - 1];
  const end = last.text.length;
  last.text += after;
  return { doc: replace(doc, block, 1, ...added), at: caret(block + added.length - 1, end) };
}
const LINES: [RegExp, (rest: string) => RichBlock][] = [
  [/^\s*(?:[-*•]\s+)?(?:☐|\[ ?\])\s*/, (rest) => make("todo", rest)],
  [/^\s*(?:[-*•]\s+)?(?:☑|☒|\[[xX]\])\s*/, (rest) => make("todo", rest, true)],
  [/^\s*[-*•]\s+/, (rest) => make("li", rest)],
  [/^#{1,3}\s+/, (rest) => make("h", rest)],
  [/^>\s+/, (rest) => make("quote", rest)],
];
/** Plain text from elsewhere as blocks, a line each. Lists and checklists written as text stay lists. */
export function blocksFromText(text: string): RichBlock[] {
  const lines = text.replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ").replace(/\n{3,}/g, "\n\n").replace(/^\n+|\n+$/g, "").split("\n");
  return lines.map((line) => {
    const rule = LINES.find(([pattern]) => pattern.test(line));
    return rule ? rule[1](line.replace(rule[0], "")) : make("p", line);
  });
}
/** The selected part of a page, for copying. */
export function selectedBlocks({ doc, at }: Edit): RichBlock[] {
  const [from, to] = ends(at);
  return doc.blocks.slice(from.block, to.block + 1).map((b, i, all) => ({
    ...b, text: b.text.slice(i === 0 ? from.offset : 0, i === all.length - 1 ? to.offset : undefined),
  }));
}
/** Where to cut a paragraph that is over the limit: after a sentence if there is one, or at a space. */
function cutPoint(text: string) {
  const limit = RICH_LIMITS.blockText;
  const sentence = Math.max(...[". ", "! ", "? ", "。", "！", "？", "\n"].map((mark) => text.lastIndexOf(mark, limit - 2)));
  if (sentence > limit / 2) return sentence + 1;
  const space = text.lastIndexOf(" ", limit - 1);
  return space > limit / 2 ? space + 1 : limit;
}
/** Paragraphs over the storage limit become two or more, so a long one is never refused. */
export function splitLongBlocks({ doc, at }: Edit): Edit {
  if (doc.blocks.every((b) => b.text.length <= RICH_LIMITS.blockText)) return { doc, at };
  const blocks: RichBlock[] = [];
  const moved = new Map<Point, Point>();
  doc.blocks.forEach((source, index) => {
    let rest = source.text, start = 0;
    for (;;) {
      const cut = rest.length > RICH_LIMITS.blockText ? cutPoint(rest) : rest.length;
      const last = cut === rest.length;
      for (const point of [at.anchor, at.focus]) {
        if (point.block === index && point.offset >= start && (last || point.offset < start + cut)) moved.set(point, { block: blocks.length, offset: point.offset - start });
      }
      blocks.push(make(source.t, rest.slice(0, cut), source.done));
      if (last) break;
      rest = rest.slice(cut);
      start += cut;
    }
  });
  return { doc: page(blocks), at: { anchor: moved.get(at.anchor) ?? caret(0, 0).anchor, focus: moved.get(at.focus) ?? caret(0, 0).focus } };
}
/** Whether the server would keep this page. */
export function fits(doc: RichDoc) {
  return doc.blocks.length <= RICH_LIMITS.blocks && JSON.stringify(doc).length <= RICH_LIMITS.total;
}
/** Words added after what is already written (speech), as their own paragraphs. */
export function appendText(doc: RichDoc, text: string): RichDoc {
  const kept = doc.blocks.filter((b, i, all) => !(i === all.length - 1 && b.t === "p" && !b.text.trim()));
  const added = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean).map((p) => make("p", p.replace(/\s*\n\s*/g, " ")));
  return splitLongBlocks({ doc: page([...kept, ...added]), at: caret(0, 0) }).doc;
}

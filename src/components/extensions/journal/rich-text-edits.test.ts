import { describe, expect, it } from "vitest";
import { mergeBlocks, mergeRichText, RICH_LIMITS, type RichBlock, type RichDoc } from "@/lib/extensions/journal";
import { appendText, applyShortcut, blocksFromText, caret, deleteSelection, fits, insertBlocks, insertText, joinBackward, joinForward, selectedBlocks, setBlockType, splitBlock, splitLongBlocks, toggleDone } from "./rich-text-edits";

const p = (text: string): RichBlock => ({ t: "p", text });
const li = (text: string): RichBlock => ({ t: "li", text });
const doc = (...blocks: RichBlock[]): RichDoc => ({ v: 1, blocks });
const range = (block: number, offset: number, toBlock: number, toOffset: number) => ({ anchor: { block, offset }, focus: { block: toBlock, offset: toOffset } });

describe("editing a diary page", () => {
  it("deletes and replaces a selection over several paragraphs, in either direction", () => {
    const page = doc(p("First line"), li("milk"), p("Last line"));
    expect(insertText({ doc: page, at: range(0, 6, 2, 5) }, "and ")).toEqual({ doc: doc(p("First and line")), at: caret(0, 10) });
    expect(deleteSelection({ doc: page, at: range(2, 5, 0, 6) }).doc).toEqual(doc(p("First line")));
    // Everything selected and deleted leaves plain paper, not an empty list item.
    expect(deleteSelection({ doc: doc(li("a"), p("b")), at: range(0, 0, 1, 1) }).doc).toEqual(doc(p("")));
  });
  it("continues a list on Enter, ends it on an empty item and goes back to text after a heading", () => {
    expect(splitBlock({ doc: doc(li("milk")), at: caret(0, 4) })).toEqual({ doc: doc(li("milk"), li("")), at: caret(1, 0) });
    expect(splitBlock({ doc: doc(li("milk"), li("")), at: caret(1, 0) })).toEqual({ doc: doc(li("milk"), p("")), at: caret(1, 0) });
    expect(splitBlock({ doc: doc({ t: "h", text: "Plans" }), at: caret(0, 5) }).doc.blocks[1]).toEqual(p(""));
  });
  it("turns a style off before joining lines, and joins forward on Delete", () => {
    const start = { doc: doc(p("One"), li("two")), at: caret(1, 0) };
    const plain = joinBackward(start);
    expect(plain.doc).toEqual(doc(p("One"), p("two")));
    expect(joinBackward(plain)).toEqual({ doc: doc(p("Onetwo")), at: caret(0, 3) });
    expect(joinForward({ doc: doc(p("One"), p("two")), at: caret(0, 3) })).toEqual({ doc: doc(p("Onetwo")), at: caret(0, 3) });
  });
  it.each([["- ", "li"], ["# ", "h"], ["[] ", "todo"], ["> ", "quote"], ["・ ", "p"], ["a- ", "p"]] as const)("reads %j at the start of a line as %s", (typed, type) => {
    const edit = { doc: doc(p(`${typed}rest`)), at: caret(0, typed.length) };
    expect((applyShortcut(edit) ?? edit).doc.blocks[0].t).toBe(type);
  });
  it("sets and clears a style on every selected paragraph, and ticks only checklist items", () => {
    const all = setBlockType({ doc: doc(p("a"), li("b")), at: range(0, 0, 1, 1) }, "todo").doc;
    expect(all.blocks.map((b) => b.t)).toEqual(["todo", "todo"]);
    expect(toggleDone(all, 1).blocks.map((b) => b.done)).toEqual([false, true]);
    expect(setBlockType({ doc: all, at: range(0, 0, 1, 1) }, "todo").doc.blocks.map((b) => b.t)).toEqual(["p", "p"]);
    expect(toggleDone(doc(p("a")), 0)).toEqual(doc(p("a")));
  });
  it("pastes lines as paragraphs and keeps lists written as text", () => {
    const pasted = blocksFromText("Shopping\r\n- milk\n[x] bread\n\n\n\n# Later");
    expect(pasted).toEqual([p("Shopping"), li("milk"), { t: "todo", text: "bread", done: true }, p(""), { t: "h", text: "Later" }]);
    expect(insertBlocks({ doc: doc(p("Before after")), at: caret(0, 7) }, [p("one"), p("two ")])).toEqual({ doc: doc(p("Before one"), p("two after")), at: caret(1, 4) });
  });
  it("copies only the selected part", () => {
    expect(selectedBlocks({ doc: doc(p("First line"), li("milk"), p("Last line")), at: range(0, 6, 2, 4) })).toEqual([p("line"), li("milk"), p("Last")]);
  });
  it("splits a paragraph over the limit at a sentence and keeps every word and the caret", () => {
    const text = "A sentence of words. ".repeat(300).trim();
    const split = splitLongBlocks({ doc: doc(p(text)), at: caret(0, text.length) });
    expect(split.doc.blocks.length).toBeGreaterThan(1);
    expect(split.doc.blocks.every((b) => b.text.length <= RICH_LIMITS.blockText)).toBe(true);
    expect(split.doc.blocks.map((b) => b.text).join("")).toBe(text);
    const last = split.doc.blocks.length - 1;
    expect(split.at).toEqual(caret(last, split.doc.blocks[last].text.length));
  });
  it("knows when a page is too long to keep, and adds spoken words after the rest", () => {
    expect(fits(doc(...Array.from({ length: RICH_LIMITS.blocks + 1 }, () => p("a"))))).toBe(false);
    expect(fits(doc(...Array.from({ length: 11 }, () => p("a".repeat(3900)))))).toBe(false);
    expect(appendText(doc(p("Typed"), p("")), "Spoken\nwords\n\nMore")).toEqual(doc(p("Typed"), p("Spoken words"), p("More")));
  });
});

describe("putting together what two windows wrote", () => {
  const merge = (was: string[], wanted: string[], now: string[]) => mergeBlocks(was.map(p), wanted.map(p), now.map(p)).map((b) => b.text);
  it.each([
    ["a paragraph added by each", ["Morning"], ["Morning", "Back home"], ["Morning", "Lunch"], ["Morning", "Lunch", "Back home"]],
    ["one paragraph changed by both", ["Morning"], ["Morning. Back home"], ["Morning. Lunch"], ["Morning. Lunch", "Morning. Back home"]],
    ["one changed here and another there", ["A", "B"], ["A here", "B"], ["A", "B there"], ["A here", "B there"]],
    ["one going on there, and a new one here", ["Morning"], ["Morning", "Back home"], ["Morning. Lunch"], ["Morning. Lunch", "Back home"]],
    ["one taken off there, and a new one here", ["A", "B"], ["A", "B", "C"], ["B"], ["B", "C"]],
    ["everything taken off here", ["A"], [], ["A", "Lunch"], ["Lunch"]],
    ["answers to the same questions", [], ["Good", "Sun", "Bad"], ["Good", "Tea", "Bad"], ["Good", "Tea", "Sun", "Bad"]],
    ["the start of what is written here", [], ["Hello"], ["Hel"], ["Hello"]],
  ] as const)("keeps %s", (_what, was, wanted, now, kept) => {
    const merged = merge([...was], [...wanted], [...now]);
    expect(merged).toEqual(kept);
    // Sent again because the answer was lost, it changes nothing more.
    expect(merge([...was], [...wanted], merged)).toEqual(kept);
  });
  it("keeps a tick and a style set in the other window", () => {
    const list = (...done: boolean[]): RichBlock[] => done.map((d, i) => ({ t: "todo", text: `Item ${i}`, done: d }));
    expect(mergeBlocks(list(false, false), list(true, false), list(false, true))).toEqual(list(true, true));
    expect(mergeBlocks([p("Plans")], [p("Plans"), p("More")], [{ t: "h", text: "Plans" }])).toEqual([{ t: "h", text: "Plans" }, p("More")]);
  });
  it("leaves the text as it was sent when nobody else changed it", () => {
    const text = JSON.stringify(doc(p("One"))), more = JSON.stringify(doc(p("One two")));
    expect(mergeRichText(text, more, text)).toBe(more);
    expect(mergeRichText(text, null, text)).toBeNull();
    expect(mergeRichText(undefined, more, null)).toBe(more);
  });
});

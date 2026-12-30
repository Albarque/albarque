import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import { emptyDoc, RICH_LIMITS, type RichDoc } from "@/lib/extensions/journal";
import { RichTextEditor, RichTextView, type RichTextHandle } from "./RichText";

const doc = (...text: string[]): RichDoc => ({ v: 1, blocks: text.map((t) => ({ t: "p", text: t })) });
function Page({ start = emptyDoc(), seen, refused }: { start?: RichDoc; seen: (doc: RichDoc) => void; refused?: () => void }) {
  const [value, setValue] = useState(start);
  return <RichTextEditor value={value} onChange={(next) => { setValue(next); seen(next); }} onRefused={refused} label="Entry" placeholder="Write" autoFocus />;
}
const page = () => screen.getByRole("textbox", { name: "Entry" });
const lines = () => [...page().children].map((p) => `${(p as HTMLElement).dataset.t}:${p.textContent}`);
const caretAt = (block: number, offset: number) => {
  const node = page().children[block].firstChild!;
  document.getSelection()!.setBaseAndExtent(node, offset, node, offset);
};
/** What the browser does for a key press: asks first, then changes the text itself. */
function press(inputType: string, data: string | null = null) {
  const allowed = fireEvent(page(), new InputEvent("beforeinput", { inputType, data, bubbles: true, cancelable: true }));
  if (!allowed || data === null) return;
  const selection = document.getSelection()!;
  const node = selection.anchorNode!, at = selection.anchorOffset;
  if (node.nodeType === Node.TEXT_NODE) { (node as Text).insertData(at, data); selection.collapse(node, at + data.length); }
  else { const text = document.createTextNode(data); (node as HTMLElement).replaceChildren(text); selection.collapse(text, data.length); }
  fireEvent(page(), new InputEvent("input", { inputType, data, bubbles: true }));
}
const write = (text: string) => { for (const character of text) press("insertText", character); };
const paste = (text: string, html = "") => {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.assign(event, { clipboardData: { getData: (type: string) => (type === "text/plain" ? text : type === "text/html" ? html : "") } });
  return fireEvent(page(), event);
};

it("writes paragraphs and lists, and undoes a whole step at a time", () => {
  const seen = vi.fn();
  render(<Page seen={seen} />);
  write("Shopping");
  press("insertParagraph");
  write("- milk");
  press("insertParagraph");
  write("bread");
  expect(lines()).toEqual(["p:Shopping", "li:milk", "li:bread"]);
  expect(seen.mock.lastCall![0]).toEqual({ v: 1, blocks: [{ t: "p", text: "Shopping" }, { t: "li", text: "milk" }, { t: "li", text: "bread" }] });
  fireEvent.keyDown(page(), { key: "z", ctrlKey: true });
  expect(lines()).toEqual(["p:Shopping", "li:milk", "li:"]);
  fireEvent.keyDown(page(), { key: "z", ctrlKey: true, shiftKey: true });
  expect(lines()).toEqual(["p:Shopping", "li:milk", "li:bread"]);
});

it("joins and deletes across paragraphs", () => {
  render(<Page start={doc("One", "two", "three")} seen={vi.fn()} />);
  caretAt(1, 0);
  press("deleteContentBackward");
  expect(lines()).toEqual(["p:Onetwo", "p:three"]);
  document.getSelection()!.setBaseAndExtent(page().children[0].firstChild!, 3, page().children[1].firstChild!, 2);
  press("insertText", "!");
  expect(lines()).toEqual(["p:One!ree"]);
});

it("leaves an input method alone until it is done, then keeps what it wrote", () => {
  const seen = vi.fn();
  render(<Page start={doc("今日")} seen={seen} />);
  caretAt(0, 2);
  fireEvent.compositionStart(page());
  expect(fireEvent(page(), new InputEvent("beforeinput", { inputType: "insertCompositionText", data: "は", bubbles: true, cancelable: true }))).toBe(true);
  (page().children[0].firstChild as Text).data = "今日は";
  fireEvent.compositionEnd(page());
  expect(seen.mock.lastCall![0]).toEqual(doc("今日は"));
});

it("pastes as plain paragraphs and never as markup", () => {
  render(<Page start={doc("Start ")} seen={vi.fn()} />);
  caretAt(0, 6);
  expect(paste("<img src=x onerror=alert(1)>\n- second", "<img src=x onerror=alert(1)>")).toBe(false);
  expect(page().querySelector("img")).toBeNull();
  expect(lines()).toEqual(["p:Start <img src=x onerror=alert(1)>", "li:second"]);
});

it("refuses words that wouldn't be kept, and says so", () => {
  const seen = vi.fn(), refused = vi.fn();
  render(<Page start={doc("Kept")} seen={seen} refused={refused} />);
  paste("a\n".repeat(RICH_LIMITS.blocks + 1));
  expect(refused).toHaveBeenCalledOnce();
  expect(seen).not.toHaveBeenCalled();
  expect(lines()).toEqual(["p:Kept"]);
});

it("ticks a checklist item from the keyboard and reads it aloud as done", () => {
  const seen = vi.fn();
  render(<Page start={{ v: 1, blocks: [{ t: "todo", text: "Call Mara", done: false }] }} seen={seen} />);
  fireEvent.keyDown(page(), { key: "Enter", ctrlKey: true });
  const ticked = seen.mock.lastCall![0] as RichDoc;
  expect(ticked.blocks[0].done).toBe(true);
  render(<RichTextView doc={ticked} done="Done:" notDone="To do:" />);
  expect(screen.getByText("Done:")).toBeInTheDocument();
});

it("marks what was searched for", () => {
  render(<RichTextView doc={doc("Made marmalade with Mara")} terms={["mara"]} />);
  expect(screen.getByText("Mara").tagName).toBe("MARK");
});

it("offers each checklist item as a checkbox beside the page", () => {
  const seen = vi.fn();
  render(<Page start={{ v: 1, blocks: [{ t: "p", text: "Today" }, { t: "todo", text: "Buy milk", done: false }, { t: "todo", text: "Post letter", done: true }] }} seen={seen} />);
  const milk = screen.getByRole("checkbox", { name: "Buy milk" });
  expect(milk).not.toBeChecked();
  expect(screen.getByRole("checkbox", { name: "Post letter" })).toBeChecked();
  expect(milk.tabIndex).toBe(0);
  // A press must not take the caret, or the keyboard on a touch screen, from the page.
  expect(fireEvent.mouseDown(milk)).toBe(false);
  fireEvent.click(milk);
  expect((seen.mock.lastCall![0] as RichDoc).blocks[1]).toEqual({ t: "todo", text: "Buy milk", done: true });
  expect(screen.getByRole("checkbox", { name: "Buy milk" })).toBeChecked();
  expect(page().children[1]).toHaveAttribute("data-done", "true");
});

it("scrolls the line being typed out from under the toolbar", () => {
  // One paragraph taller than the window, whose last line is where the toolbar lies.
  const box = (top: number, bottom: number) => ({ top, bottom, left: 0, right: 300, width: 300, height: bottom - top, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
  const cover = document.createElement("div");
  cover.getBoundingClientRect = () => box(560, 640);
  const range = Object.getOwnPropertyDescriptor(Range.prototype, "getClientRects");
  Range.prototype.getClientRects = () => [box(590, 620)] as unknown as DOMRectList;
  const scroller = document.createElement("div");
  scroller.style.overflowY = "auto";
  Object.defineProperties(scroller, { scrollHeight: { value: 2000 }, clientHeight: { value: 640 } });
  scroller.getBoundingClientRect = () => box(0, 640);
  document.body.append(scroller);
  try {
    const Long = () => <RichTextEditor value={doc("A long day. ".repeat(200))} onChange={() => {}} label="Entry" placeholder="Write" cover={{ current: cover }} />;
    render(<Long />, { container: scroller });
    page().getBoundingClientRect = () => box(-900, 620);
    page().focus();
    caretAt(0, 20);
    press("insertText", "x");
    // The bottom of the line ends up above the top of the toolbar.
    expect(620 - scroller.scrollTop).toBeLessThanOrEqual(560);
    // Selecting everything, to copy it, leaves the page where it is.
    scroller.scrollTop = 0;
    fireEvent.keyDown(page(), { key: "a", ctrlKey: true });
    document.getSelection()!.selectAllChildren(page());
    fireEvent(document, new Event("selectionchange"));
    expect(scroller.scrollTop).toBe(0);
    // Undo goes to what it changed, even when that leaves the caret in the same place.
    caretAt(0, 20);
    fireEvent(document, new Event("selectionchange"));
    fireEvent(page(), new InputEvent("beforeinput", { inputType: "insertUnorderedList", bubbles: true, cancelable: true }));
    expect(lines()[0]).toMatch(/^li:/);
    scroller.scrollTop = 0;
    fireEvent.keyDown(page(), { key: "z", ctrlKey: true });
    fireEvent(document, new Event("selectionchange"));
    expect(lines()[0]).toMatch(/^p:/);
    expect(620 - scroller.scrollTop).toBeLessThanOrEqual(560);
  } finally {
    if (range) Object.defineProperty(Range.prototype, "getClientRects", range); else delete (Range.prototype as { getClientRects?: unknown }).getClientRects;
    scroller.remove();
  }
});

it("scrolls a checkbox that Tab reaches out from under the toolbar", () => {
  const box = (top: number, bottom: number) => ({ top, bottom, left: 0, right: 300, width: 300, height: bottom - top, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
  const cover = document.createElement("div");
  cover.getBoundingClientRect = () => box(560, 640);
  const scroller = document.createElement("div");
  scroller.style.overflowY = "auto";
  Object.defineProperties(scroller, { scrollHeight: { value: 2000 }, clientHeight: { value: 640 } });
  scroller.getBoundingClientRect = () => box(0, 640);
  document.body.append(scroller);
  try {
    render(<RichTextEditor value={{ v: 1, blocks: [{ t: "todo", text: "Buy milk" }] }} onChange={() => {}} label="Entry" placeholder="Write" cover={{ current: cover }} />, { container: scroller });
    const milk = screen.getByRole("checkbox", { name: "Buy milk" });
    milk.getBoundingClientRect = () => box(590, 620);
    act(() => milk.focus());
    expect(620 - scroller.scrollTop).toBeLessThanOrEqual(560);
  } finally { scroller.remove(); }
});

it("adds a transcript at the end without moving someone from the line they are on", () => {
  let handle: RichTextHandle | null = null;
  const Spoken = ({ start }: { start: RichDoc }) => { const [value, setValue] = useState(start); return <RichTextEditor ref={(h) => { handle = h; }} value={value} onChange={setValue} label="Entry" placeholder="Write" autoFocus />; };
  const view = render(<Spoken start={doc("Morning", "", "Evening")} />);
  document.getSelection()!.setBaseAndExtent(page().children[1], 0, page().children[1], 0);
  act(() => handle!.append("Spoken words."));
  press("insertText", "N");
  expect(lines()).toEqual(["p:Morning", "p:N", "p:Evening", "p:Spoken words."]);
  view.unmount();
  // The empty line at the end is where the words go, so writing goes on after them.
  render(<Spoken start={doc("Morning", "")} />);
  document.getSelection()!.setBaseAndExtent(page().children[1], 0, page().children[1], 0);
  act(() => handle!.append("Spoken words."));
  press("insertText", "!");
  expect(lines()).toEqual(["p:Morning", "p:Spoken words.!"]);
});

it("doesn't take a paragraph more than an entry can hold", () => {
  const seen = vi.fn(), refused = vi.fn();
  render(<Page start={doc("A line that is long enough to be worth selecting", ...Array.from({ length: RICH_LIMITS.blocks - 1 }, () => "x"))} seen={seen} refused={refused} />);
  const first = page().children[0].firstChild!;
  document.getSelection()!.setBaseAndExtent(first, 2, first, 40);
  press("insertParagraph");
  expect(refused).toHaveBeenCalled();
  expect(page().children).toHaveLength(RICH_LIMITS.blocks);
  expect(seen).not.toHaveBeenCalled();
});

it("takes back what an input method wrote past the end of a full entry, and lets go of the rest", () => {
  const seen = vi.fn(), refused = vi.fn();
  const text = "字".repeat(3900);
  const full = doc(...Array.from({ length: 10 }, () => text), "字".repeat(RICH_LIMITS.total - JSON.stringify(doc(...Array.from({ length: 10 }, () => text), "")).length - 2));
  render(<Page start={full} seen={seen} refused={refused} />);
  const last = () => page().children[10].firstChild as Text;
  const before = last().data;
  caretAt(10, before.length);
  fireEvent.compositionStart(page());
  last().data = `${before}ながいことば`;
  fireEvent(page(), new InputEvent("input", { inputType: "insertCompositionText", bubbles: true }));
  fireEvent.compositionEnd(page());
  expect(refused).toHaveBeenCalled();
  expect(last().data).toBe(before);
  for (const [saved] of seen.mock.calls) expect(JSON.stringify(saved).length).toBeLessThanOrEqual(RICH_LIMITS.total);
  // Deleting still works.
  last().data = before.slice(0, -1);
  fireEvent(page(), new InputEvent("input", { inputType: "deleteContentBackward", bubbles: true }));
  expect(last().data).toBe(before.slice(0, -1));
});

import { act, fireEvent, render, screen } from "@testing-library/react";
import { useEffect, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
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

it("leaves the letters being composed where the browser put them, until the word is done", () => {
  const seen = vi.fn();
  const view = render(<Page start={doc("abc\n")} seen={seen} />);
  /** Chromium composes after a line break, and over several paragraphs, in a text node of its own. */
  const compose = (after: Node, letters: string) => {
    const text = document.createTextNode(letters[0]);
    fireEvent.compositionStart(page());
    after.parentNode!.insertBefore(text, after.nextSibling);
    for (let i = 1; i <= letters.length; i++) {
      text.data = letters.slice(0, i);
      document.getSelection()!.collapse(text, i);
      fireEvent(page(), new InputEvent("input", { inputType: "insertCompositionText", data: text.data, bubbles: true }));
      expect(text.isConnected).toBe(true);
      expect(document.getSelection()!.anchorNode).toBe(text);
    }
    return text;
  };
  page().children[0].lastChild!.remove(); // the <br> that kept the empty line open
  compose(page().children[0].firstChild!, "にほ").data = "日本";
  fireEvent.compositionEnd(page());
  expect(lines()).toEqual(["p:abc\n日本"]);
  expect(seen.mock.lastCall![0]).toEqual(doc("abc\n日本"));
  view.unmount();
  render(<Page start={doc("first", "second")} seen={seen} />);
  const [first, second] = page().children;
  (first.firstChild as Text).data = "fir";
  const rest = document.createElement("span");
  rest.textContent = "ond";
  first.append(rest);
  second.remove();
  compose(first.firstChild!, "にほ").data = "日本";
  fireEvent.compositionEnd(page());
  expect(lines()).toEqual(["p:fir日本ond"]);
  expect(seen.mock.lastCall![0]).toEqual(doc("fir日本ond"));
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

it("changes only the line that was pressed three times", () => {
  const list: RichDoc = { v: 1, blocks: [{ t: "todo", text: "Buy milk", done: false }, { t: "todo", text: "Post letter", done: true }] };
  /** Chromium ends the selection of a whole paragraph at the start of the next one. */
  const pressThrice = (backward = false) => {
    fireEvent.mouseDown(page().children[0], { detail: 3 });
    const from = page().children[0].firstChild!, to = page().children[1];
    if (backward) document.getSelection()!.setBaseAndExtent(to, 0, from, 0); else document.getSelection()!.setBaseAndExtent(from, 0, to, 0);
    fireEvent(document, new Event("selectionchange"));
    fireEvent.mouseUp(page().children[0], { detail: 3 });
  };
  for (const backward of [false, true]) {
    const view = render(<Page start={list} seen={vi.fn()} />);
    pressThrice(backward);
    expect(document.getSelection()!.toString()).toBe("Buy milk");
    press("insertUnorderedList");
    expect(lines()).toEqual(["li:Buy milk", "todo:Post letter"]);
    pressThrice(backward);
    press("deleteContentBackward");
    expect(lines()).toEqual(["li:", "todo:Post letter"]);
    expect(page().children[1]).toHaveAttribute("data-done", "true");
    view.unmount();
  }
  // A selection dragged to the start of a line takes the line break with it, as it always did.
  render(<Page start={list} seen={vi.fn()} />);
  fireEvent.mouseDown(page().children[0], { detail: 1 });
  document.getSelection()!.setBaseAndExtent(page().children[0].firstChild!, 0, page().children[1].firstChild!, 0);
  fireEvent.mouseUp(page().children[1], { detail: 1 });
  press("deleteContentBackward");
  expect(lines()).toEqual(["todo:Post letter"]);
});

describe("words another window wrote", () => {
  let handle: RichTextHandle | null = null, come: (next: RichDoc) => void, seen: RichDoc[] = [];
  function Shared({ start }: { start: RichDoc }) {
    const [value, setValue] = useState(start);
    const [theirs, setTheirs] = useState<RichDoc | null>(null);
    useEffect(() => { come = (next) => act(() => { setValue(next); setTheirs(next); }); }, []);
    return <><RichTextEditor ref={(h) => { handle = h; }} value={value} theirs={theirs} onChange={(next) => { setValue(next); seen.push(next); }} label="Entry" placeholder="Write" autoFocus /><button>Elsewhere</button></>;
  }
  const at = () => { const { anchorNode, anchorOffset } = document.getSelection()!; return [anchorNode?.textContent, anchorOffset]; };
  beforeEach(() => { seen = []; });
  it("go in without moving the caret or the focus", () => {
    render(<Shared start={doc("Morning", "Back home")} />);
    caretAt(1, 4);
    come(doc("Morning", "Lunch", "Back home"));
    expect(lines()).toEqual(["p:Morning", "p:Lunch", "p:Back home"]);
    expect(page()).toHaveFocus();
    expect(at()).toEqual(["Back home", 4]);
    press("insertText", "!");
    expect(lines()[2]).toBe("p:Back! home");
    // Where the paragraph itself was changed, the caret stays at the same place in it.
    come(doc("Morning", "Lunch", "Back! home at six"));
    expect(at()).toEqual(["Back! home at six", 5]);
    expect(seen).toHaveLength(1);
  });
  it("leave the empty line alone that someone is about to write on", () => {
    render(<Shared start={doc("Morning")} />);
    caretAt(0, 7);
    press("insertParagraph");
    come(doc("Morning", "Lunch"));
    press("insertText", "B");
    expect(lines()).toEqual(["p:Morning", "p:Lunch", "p:B"]);
    expect(seen.at(-1)).toEqual(doc("Morning", "Lunch", "B"));
  });
  it("stay when something written here is undone", () => {
    render(<Shared start={doc("Morning")} />);
    caretAt(0, 7);
    press("insertParagraph");
    write("Back");
    come(doc("Morning", "Lunch", "Back"));
    fireEvent.keyDown(page(), { key: "z", ctrlKey: true });
    fireEvent.keyDown(page(), { key: "z", ctrlKey: true });
    expect(lines()).toEqual(["p:Morning", "p:Lunch"]);
    fireEvent.keyDown(page(), { key: "y", ctrlKey: true });
    fireEvent.keyDown(page(), { key: "y", ctrlKey: true });
    expect(lines()).toEqual(["p:Morning", "p:Lunch", "p:Back"]);
  });
  it("wait for an input method to finish its word, and are saved with it meanwhile", () => {
    render(<Shared start={doc("朝", "")} />);
    page().children[1].replaceChildren(document.createTextNode("に"));
    const text = page().children[1].firstChild as Text;
    fireEvent.compositionStart(page());
    document.getSelection()!.collapse(text, 1);
    fireEvent(page(), new InputEvent("input", { inputType: "insertCompositionText", data: "に", bubbles: true }));
    come(doc("朝", "昼", "に"));
    expect(text.isConnected).toBe(true);
    text.data = "にほ";
    document.getSelection()!.collapse(text, 2);
    fireEvent(page(), new InputEvent("input", { inputType: "insertCompositionText", data: "にほ", bubbles: true }));
    expect(seen.at(-1)).toEqual(doc("朝", "昼", "にほ"));
    expect(text.isConnected).toBe(true);
    text.data = "日本";
    document.getSelection()!.collapse(text, 2);
    fireEvent.compositionEnd(page());
    expect(lines()).toEqual(["p:朝", "p:昼", "p:日本"]);
    expect(at()).toEqual(["日本", 2]);
    expect(seen.at(-1)).toEqual(doc("朝", "昼", "日本"));
  });
  it("replace a page nobody is writing on as they are", () => {
    render(<Shared start={doc("Morning", "", "")} />);
    act(() => screen.getByRole("button", { name: "Elsewhere" }).focus());
    come(doc("Morning", "Lunch"));
    expect(lines()).toEqual(["p:Morning", "p:Lunch"]);
    expect(screen.getByRole("button", { name: "Elsewhere" })).toHaveFocus();
    act(() => handle!.focus("back"));
    expect(seen).toEqual([]);
  });
});

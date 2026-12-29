import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import { emptyDoc, RICH_LIMITS, type RichDoc } from "@/lib/extensions/journal";
import { RichTextEditor, RichTextView } from "./RichText";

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

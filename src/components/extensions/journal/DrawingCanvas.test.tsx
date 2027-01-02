import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { copyFor } from "../copy";
import { DrawingCanvas } from "./DrawingCanvas";

const onSave = vi.fn<(png: Blob) => Promise<boolean>>();
const onClose = vi.fn();
const button = (name: string) => screen.getByRole("button", { name });
const draw = () => { const canvas = document.querySelector("canvas")!; fireEvent.pointerDown(canvas, { clientX: 5, clientY: 5 }); fireEvent.pointerUp(canvas); };

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute("open"); };
  vi.spyOn(Element.prototype, "setPointerCapture").mockImplementation(() => {});
  const context = { fillRect: vi.fn(), getImageData: () => ({}), putImageData: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn() };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done) => done(new Blob(["png"], { type: "image/png" })));
  render(<DrawingCanvas copy={copyFor("en")} onSave={onSave} onClose={onClose} />);
});
afterEach(() => vi.restoreAllMocks());

it("closes at once when nothing is drawn, and asks before throwing strokes away", () => {
  expect(button("Add to entry")).toBeDisabled();
  fireEvent.click(button("Cancel"));
  expect(onClose).toHaveBeenCalledOnce();
  draw();
  fireEvent.click(button("Cancel"));
  expect(screen.getByText("Throw this drawing away?")).toBeVisible();
  expect(onClose).toHaveBeenCalledOnce();
  fireEvent.click(button("Keep drawing"));
  // Undoing the only stroke leaves nothing to lose.
  fireEvent.click(button("Undo"));
  fireEvent.click(button("Cancel"));
  expect(onClose).toHaveBeenCalledTimes(2);
});

it("keeps the drawing on screen when it couldn't be added", async () => {
  onSave.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  draw();
  fireEvent.click(button("Add to entry"));
  expect(await screen.findByRole("alert")).toHaveTextContent("The drawing couldn't be added");
  fireEvent.click(button("Add to entry"));
  await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
});

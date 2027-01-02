// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CameraButton } from "./Camera";
const copy = (en: string) => en;
const stop = vi.fn();
const getUserMedia = vi.fn();
beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: vi.fn() } as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done) => done(new Blob(["x"], { type: "image/jpeg" })));
  vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { mediaDevices: { getUserMedia } }));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); stop.mockReset(); getUserMedia.mockReset(); });
const press = async (name: string, at = 0) => { await act(async () => { fireEvent.click(screen.getAllByRole("button", { name })[at]); }); };
it("turns the camera on only once its button is pressed, never the microphone, and off after the photo", async () => {
  getUserMedia.mockResolvedValue({ getTracks: () => [{ stop }] });
  const onPhoto = vi.fn();
  render(<CameraButton copy={copy as never} onPhoto={onPhoto} />);
  expect(getUserMedia).not.toHaveBeenCalled();
  await press("Take photo");
  expect(getUserMedia).toHaveBeenCalledWith(expect.objectContaining({ audio: false }));
  await press("Take photo", 1);
  expect(onPhoto).toHaveBeenCalledWith(expect.objectContaining({ type: "image/jpeg" }));
  expect(stop).toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
});
it("turns the camera off when it opens after the window was closed", async () => {
  let open!: (stream: unknown) => void;
  getUserMedia.mockReturnValue(new Promise((done) => { open = done; }));
  render(<CameraButton copy={copy as never} onPhoto={vi.fn()} />);
  await press("Take photo");
  await press("Cancel");
  await act(async () => { open({ getTracks: () => [{ stop }] }); });
  expect(stop).toHaveBeenCalledOnce();
});
it("says so when the camera can't be opened", async () => {
  getUserMedia.mockRejectedValue(new Error("denied"));
  render(<CameraButton copy={copy as never} onPhoto={vi.fn()} />);
  await press("Take photo");
  expect(screen.getByRole("alert")).toHaveTextContent("The camera couldn't be opened");
});
it("turns the camera off when the desktop window is closed", async () => {
  let close = () => {};
  vi.stubGlobal("albarqueDesktop", { onPutAway: (listener: () => void) => { close = listener; return () => { close = () => {}; }; } });
  getUserMedia.mockResolvedValue({ getTracks: () => [{ stop }] });
  render(<CameraButton copy={copy as never} onPhoto={vi.fn()} />);
  await press("Take photo");
  expect(stop).not.toHaveBeenCalled();
  act(() => close());
  expect(stop).toHaveBeenCalledOnce();
  expect(screen.queryByRole("dialog")).toBeNull();
});

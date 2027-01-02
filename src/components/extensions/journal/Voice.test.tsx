import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLockKeeper } from "../Lock";
import { VoiceButton } from "./Voice";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); Reflect.deleteProperty(navigator, "mediaDevices"); });

it("asks again after a no, so Speak works once a provider that listens is connected", async () => {
  let voice = false;
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ voice })));
  const microphone = vi.fn(async () => { throw new Error("none"); });
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: microphone } });
  render(<VoiceButton extensionId="voice-test" locale="en" copy={en => en} onText={() => undefined} />);
  const speak = () => act(async () => { fireEvent.click(screen.getByRole("button", { name: "Speak" })); });
  await speak();
  expect(screen.getByRole("alert")).toHaveTextContent("Settings");
  expect(microphone).not.toHaveBeenCalled();
  voice = true;
  await speak();
  expect(microphone).toHaveBeenCalledOnce();
});

describe("the microphone", () => {
  /** Each one that was opened, and whether it is still on. */
  let microphones: { on: boolean }[], recorders: { state: string }[], allow: (() => void)[], sent: number, heard: string[];
  let transcript: () => Response, lock: (action?: string) => object;
  let run = 0;
  beforeEach(() => {
    vi.useFakeTimers();
    microphones = []; recorders = []; allow = []; sent = 0; heard = []; run++;
    transcript = () => Response.json({ text: "Spoken words." });
    lock = () => ({ enabled: false, unlocked: true });
    vi.stubGlobal("MediaRecorder", class {
      mimeType = "audio/webm"; state = "inactive"; ondataavailable = (_e: { data: Blob }) => {}; onstop = () => {};
      constructor(readonly stream: MediaStream) { recorders.push(this); }
      start() { this.state = "recording"; }
      stop() { this.state = "inactive"; setTimeout(() => { this.ondataavailable({ data: new Blob(["sound"]) }); this.onstop(); }); }
    });
    vi.stubGlobal("AudioContext", class { decodeAudioData = async () => ({ duration: 1 }); close = async () => {}; });
    vi.stubGlobal("OfflineAudioContext", class { destination = {}; createBufferSource = () => ({ connect() {}, start() {} }); startRendering = async () => ({ getChannelData: () => new Float32Array(4) }); });
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: () => new Promise((resolve) => {
      allow.push(() => {
        const microphone = { on: true };
        microphones.push(microphone);
        resolve({ getTracks: () => [{ stop: () => { microphone.on = false; } }] });
      });
    }) } });
    // The test page has no layout, so this says what the browser would.
    Object.defineProperty(Element.prototype, "checkVisibility", { configurable: true, value(this: Element) { return !this.closest("[hidden]"); } });
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/lock")) return Response.json(lock(init?.body ? (JSON.parse(String(init.body)) as { action: string }).action : undefined));
      if (init?.method !== "POST") return Response.json({ voice: true });
      sent++;
      return transcript();
    }));
  });
  afterEach(() => { Reflect.deleteProperty(Element.prototype, "checkVisibility"); });
  const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const press = async (name: string) => { fireEvent.click(screen.getByRole("button", { name })); await wait(0); };
  /** The microphone is ready, or was allowed. */
  const opens = async (n = 0) => { allow[n](); await wait(0); };
  const voice = (props: { onLocked?: () => Promise<boolean> } = {}) => <VoiceButton extensionId={`voice-${run}`} locale="en" copy={(en) => en} onText={(text) => heard.push(text)} {...props} />;

  it("goes off when its controls go out of sight, and what was said is kept", async () => {
    const at = (hidden: boolean) => <div hidden={hidden}>{voice()}</div>;
    const view = render(at(false));
    await press("Speak");
    await opens();
    await wait(2000);
    expect(screen.getByRole("status")).toHaveTextContent("Listening 0:02");
    view.rerender(at(true));
    await wait(1000);
    expect(microphones).toEqual([{ on: false }]);
    expect(heard).toEqual(["Spoken words."]);
    // Nor does it come on once they are out of sight.
    view.rerender(at(false));
    await press("Speak");
    view.rerender(at(true));
    await opens(1);
    await wait(1000);
    expect(microphones).toEqual([{ on: false }, { on: false }]);
    expect(recorders).toHaveLength(1);
    view.rerender(at(false));
    expect(screen.getByRole("button", { name: "Speak" })).toBeEnabled();
  });
  it("doesn't come on for a page that was left while it was opening", async () => {
    const view = render(voice());
    await press("Speak");
    view.unmount();
    await opens();
    await wait(1000);
    expect(microphones).toEqual([{ on: false }]);
    expect(recorders).toHaveLength(0);
  });
  it("opens once, however often Speak is pressed", async () => {
    render(voice());
    const speak = screen.getByRole("button", { name: "Speak" });
    fireEvent.click(speak);
    fireEvent.click(speak);
    await wait(0);
    fireEvent.click(speak);
    await wait(0);
    expect(allow).toHaveLength(1);
    await opens();
    await wait(1000);
    await press("Cancel recording");
    await wait(1000);
    expect(microphones).toEqual([{ on: false }]);
    expect(heard).toEqual([]);
    await press("Speak");
    expect(allow).toHaveLength(2);
  });
  it("goes off when the page is left, and what was said is kept unless it was cancelled", async () => {
    const view = render(voice());
    await press("Speak");
    await opens();
    await wait(2000);
    view.unmount();
    await wait(1000);
    expect(microphones).toEqual([{ on: false }]);
    expect(heard).toEqual(["Spoken words."]);
    const next = render(voice());
    await press("Speak");
    await opens(1);
    fireEvent.click(screen.getByRole("button", { name: "Cancel recording" }));
    next.unmount();
    await wait(1000);
    expect(microphones[1]).toEqual({ on: false });
    expect(heard).toHaveLength(1);
  });
  it("goes off when nothing can be recorded with it", async () => {
    vi.stubGlobal("MediaRecorder", class { constructor() { throw new Error("NotSupportedError"); } });
    render(voice());
    await press("Speak");
    await opens();
    expect(microphones).toEqual([{ on: false }]);
    expect(screen.getByRole("alert")).toHaveTextContent("couldn't use the microphone");
    expect(screen.getByRole("button", { name: "Speak" })).toBeEnabled();
  });
  it("keeps a diary with a PIN open while someone speaks, and no longer", async () => {
    const locked = vi.fn(), id = `voice-${run}`;
    let until = Date.now() + 60_000;
    lock = (action) => {
      const unlocked = Date.now() < until;
      if (action === "touch" && unlocked) until = Date.now() + 60_000;
      return { enabled: true, unlocked, minutes: 1 };
    };
    const Page = () => { useLockKeeper(id, true, locked); return voice(); };
    render(<Page />);
    await press("Speak");
    await opens();
    await wait(280_000);
    expect(locked).not.toHaveBeenCalled();
    await press("Done");
    await wait(0);
    expect(heard).toEqual(["Spoken words."]);
    await wait(95_000);
    expect(locked).toHaveBeenCalled();
  });
  it("sends what was said again after the PIN when the diary was locked meanwhile", async () => {
    let enter = (_: boolean) => {};
    const onLocked = vi.fn(() => new Promise<boolean>((resolve) => { enter = resolve; }));
    const view = render(voice({ onLocked }));
    await press("Speak");
    await opens();
    await wait(2000);
    transcript = () => Response.json({ error: "locked" }, { status: 423 });
    view.unmount();
    await wait(1000);
    expect(onLocked).toHaveBeenCalledOnce();
    expect(sent).toBe(1);
    transcript = () => Response.json({ text: "Spoken words." });
    enter(true);
    await wait(0);
    expect(heard).toEqual(["Spoken words."]);
  });
});

it("keeps no microphone open once its page is gone or the desktop window is closed", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ voice: true })));
  let close = () => {};
  vi.stubGlobal("albarqueDesktop", { onPutAway: (listener: () => void) => { close = listener; return () => undefined; } });
  const off = vi.fn(), finished = vi.fn();
  vi.stubGlobal("MediaRecorder", class {
    onstop?: () => void;
    constructor(public stream: unknown) {}
    start() {}
    stop() { finished(); this.onstop?.(); }
  });
  let allow = () => {};
  const opening = () => new Promise(done => { allow = () => done({ getTracks: () => [{ stop: off }] }); });
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: opening } });
  const speak = () => act(async () => { fireEvent.click(screen.getByRole("button", { name: "Speak" })); });
  const view = render(<VoiceButton extensionId="voice-away" locale="en" copy={en => en} onText={() => undefined} />);
  await speak();
  await act(async () => allow());
  expect(screen.getByRole("status")).toHaveTextContent("Listening");
  await act(async () => close());
  expect(finished).toHaveBeenCalledOnce();
  expect(off).toHaveBeenCalledOnce();
  // Still opening when the window closes, and when the page goes.
  await speak();
  act(() => close());
  await act(async () => allow());
  expect(off).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole("status")).toBeNull();
  await speak();
  view.unmount();
  await act(async () => allow());
  expect(off).toHaveBeenCalledTimes(3);
});

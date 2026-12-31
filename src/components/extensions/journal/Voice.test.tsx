import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { VoiceButton } from "./Voice";

afterEach(() => { vi.unstubAllGlobals(); Reflect.deleteProperty(navigator, "mediaDevices"); });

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

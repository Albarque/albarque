import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, it, vi } from "vitest";
import messages from "@/messages/en.json";
import { DesktopAppSettings } from "./DesktopAppSettings";

type Channel = "stable" | "preview" | "dev";
const win = window as Window & { albarqueDesktop?: unknown };
afterEach(() => { delete win.albarqueDesktop; });

function open(version: string, channel: Channel, updateChannel: Channel) {
  const settings = (chosen: Channel) => ({
    platform: "win32", closeToTray: true, openAtLogin: false, version,
    update: { status: "idle", currentVersion: version, availableVersion: null, progress: null, checkedAt: null, reason: null, channel, updateChannel: chosen }
  });
  const setSettings = vi.fn(async (patch: { updateChannel: Channel }) => settings(patch.updateChannel));
  win.albarqueDesktop = { getSettings: vi.fn(async () => settings(updateChannel)), setSettings };
  render(<NextIntlClientProvider locale="en" messages={messages} timeZone="UTC"><DesktopAppSettings /></NextIntlClientProvider>);
  return setSettings;
}
const dev = () => screen.queryByRole("radio", { name: /^Dev/ });

it("shows Dev only after seven clicks on the version number", async () => {
  const setSettings = open("0.2.3", "stable", "stable");
  const version = await screen.findByText("Version 0.2.3");
  expect(screen.getByRole("radio", { name: /^Stable/ })).toBeChecked();
  expect(screen.getByRole("radio", { name: /^Preview/ })).toBeInTheDocument();
  for (let click = 0; click < 6; click++) fireEvent.click(version);
  expect(dev()).not.toBeInTheDocument();
  fireEvent.click(version);
  fireEvent.click(dev()!);
  await waitFor(() => expect(setSettings).toHaveBeenCalledWith({ updateChannel: "dev" }));
  await waitFor(() => expect(dev()).toBeChecked());
});

it("always shows Dev to a copy that follows it", async () => {
  open("0.2.3", "stable", "dev");
  await screen.findByText("Version 0.2.3");
  expect(dev()).toBeChecked();
});

it("still shows Dev to a development build that left the channel", async () => {
  open("0.2.3-dev.1", "dev", "stable");
  await screen.findByText("Version 0.2.3-dev.1 · Dev");
  expect(dev()).not.toBeChecked();
});

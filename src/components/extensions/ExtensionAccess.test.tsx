import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import en from "@/messages/en.json";
import { nutritionExtension } from "@/lib/extensions/bundled/nutrition";
import { ExtensionPage } from "./ExtensionPage";

vi.mock("next/navigation", async (original) => ({ ...await original<object>(), useRouter: () => ({ push: vi.fn() }) }));
const connected = {
  weeks: [{ from: "2026-12-01", to: "2026-12-07", days: 2, minutes: 60 }], days: [], partial: false, target: 2100,
  review: { activity: "light", revision: "r1" },
};
const prompt = { type: "prompts", items: [{ label: "Plan a dinner", ask: "What can I cook?" }] };

async function open(skill: string, chat: boolean) {
  const manifest = { ...nutritionExtension, skill };
  const install = { extensionId: manifest.id, version: manifest.version, schemaVersion: 1, enabled: true, pinned: false, pinOrder: 0,
    grantedPermissions: manifest.permissions, settings: { access: { read: chat, log: false, revision: "r1" } }, installedAt: "" };
  const view = { view: manifest.views[0].id, today: "2026-12-30", missing: [], blocks: [prompt], connected };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(url.includes("/views/") ? view : { extensions: [{ manifest, install, state: "ready" }] }))));
  render(<NextIntlClientProvider locale="en" messages={en}><ExtensionPage slug={manifest.toolPrefix} /></NextIntlClientProvider>);
  await screen.findByRole("button", { name: "Manage connection" }).catch(() => undefined);
  return {
    banner: screen.queryByText(/Chat access is off/), ask: screen.queryByRole("link", { name: /Ask Alba/ }), prompt: screen.queryByText("Plan a dinner"),
    training: screen.queryByRole("heading", { name: "Training and nutrition" }), review: screen.queryByRole("button", { name: "Ask Alba to review" }),
  };
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("an extension page", () => {
  it.each([false, true])("shows the connection and nothing about chat without an assistant (stored choice: %s)", async (chat) => {
    const shown = await open(nutritionExtension.skill, chat);
    expect(shown.training).toBeInTheDocument();
    expect([shown.banner, shown.ask, shown.prompt, shown.review]).toEqual([null, null, null, null]);
  });
  it("offers chat and the review where there is an assistant and chat is on", async () => {
    const shown = await open("", true);
    expect(shown.banner).toBeNull();
    for (const part of [shown.ask, shown.prompt, shown.training, shown.review]) expect(part).toBeInTheDocument();
  });
  it("says so where there is an assistant and chat is off", async () => {
    const shown = await open("", false);
    expect(shown.banner).toBeInTheDocument();
    expect([shown.ask, shown.prompt, shown.training, shown.review]).toEqual([null, null, null, null]);
  }, 10_000);
});

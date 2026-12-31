import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { diaryExtension } from "@/lib/extensions/bundled/diary";
import { COMPANION_DEFAULTS, companionSettings } from "@/lib/extensions/companion";
import { hasAssistant } from "@/lib/extensions/edition";
import type { ResolvedBlock } from "@/lib/server/extensions/runtime";
import { copyFor } from "../copy";
import { CompanionBlock, CompanionSettingsBlock } from "./Companion";

const show = (skill: string) => {
  const manifest = { ...diaryExtension, skill };
  return render(<CompanionSettingsBlock ctx={{ manifest, locale: "en", copy: copyFor("en"), reload: vi.fn() }} block={{ type: "companionSettings", label: "Alba", settings: companionSettings(undefined), error: null }} />);
};

describe("Diary's privacy settings", () => {
  it("offers no switches for an assistant this edition doesn't have", () => {
    expect(hasAssistant(diaryExtension)).toBe(false);
    show(diaryExtension.skill);
    expect(screen.getByRole("heading", { name: "Privacy" })).toBeVisible();
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    expect(screen.queryAllByRole("switch")).toHaveLength(0);
    expect(screen.queryByText(/Alba(?!rque)/)).toBeNull();
    expect(screen.getByRole("link", { name: "Export or delete your diary" })).toHaveAttribute("href", "/extensions?tab=installed");
  });
  it("keeps them where there is one", () => {
    // The composing edition sets its own instructions, or none.
    show("");
    expect(screen.queryByRole("heading", { name: "Privacy" })).toBeNull();
    expect([...screen.queryAllByRole("checkbox"), ...screen.queryAllByRole("switch")].length).toBeGreaterThan(0);
  });
});

type Companion = Extract<ResolvedBlock, { type: "companion" }>;
const showDrafts = (learning: boolean | null, asked: boolean, id = "draft") => render(<CompanionBlock ctx={{ manifest: diaryExtension, locale: "en", copy: copyFor("en"), reload: vi.fn() }} block={{
  type: "companion", label: "Alba", collection: "entries", fields: diaryExtension.companion!.fields, prompt: null,
  settings: { ...COMPANION_DEFAULTS, learning },
  proposals: [{ id, date: "2026-12-05", excerpt: "", mark: null, media: [], template: null, layout: null, alba: true,
    ...(asked ? { asked: true as const } : {}), data: { date: "2026-12-05", author: "alba", status: "proposed", body: "We walked to the river." } }],
} satisfies Companion} />);

describe("entries waiting to be kept", () => {
  it.each([null, false, true])("shows a draft someone asked for when reading is %s, without offering to write every day", (learning) => {
    showDrafts(learning, true);
    expect(screen.getByText("We walked to the river.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Keep" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Discard" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: /from now on/ })).toBeNull();
  });
  it("brings a draft into view when it arrives, once", () => {
    const scroll = vi.fn();
    const before = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scroll;
    try {
      showDrafts(false, true, "arrives");
      expect(scroll).toHaveBeenCalledTimes(1);
      showDrafts(false, true, "arrives");
      showDrafts(true, false, "evening");
      expect(scroll).toHaveBeenCalledTimes(1);
    } finally { Element.prototype.scrollIntoView = before; }
  });
  it("still offers to write each day under an evening entry", () => {
    showDrafts(true, false);
    expect(screen.getByRole("button", { name: /from now on/ })).toBeEnabled();
  });
});

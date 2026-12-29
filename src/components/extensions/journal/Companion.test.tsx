import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { diaryExtension } from "@/lib/extensions/bundled/diary";
import { companionSettings } from "@/lib/extensions/companion";
import { hasAssistant } from "@/lib/extensions/edition";
import { copyFor } from "../copy";
import { CompanionSettingsBlock } from "./Companion";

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

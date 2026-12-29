import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EXTENSION_LOCALES } from "@/lib/extensions/manifest";
import { useWalkthrough, WalkthroughButton, WalkthroughOffer, WalkthroughPlayer, type WalkthroughGuide } from ".";
import { GUIDES } from "./guides";
import { placeCard, visiblePart } from "./placement";
import { guideSeenKey } from "./use-walkthrough";

const words = (en: string) => ({ en, ja: `${en} ja`, "zh-CN": `${en} zh` });
const guide: WalkthroughGuide = {
  version: 2, offer: words("A short look around."),
  steps: [
    { id: "log", title: words("Log a meal"), body: words("Search for a food here."), view: "today", anchor: '[data-tour="log"]' },
    { id: "week", title: words("Look back"), body: words("See the week."), view: "week", anchor: '[data-tour="week"]' },
    { id: "gone", title: words("Goals"), body: words("Optional."), anchor: '[data-tour="missing"]' },
  ],
};
const ID = "org.example.sample";
const KEY = guideSeenKey(ID, 2);

function Page({ guides = { [ID]: guide }, locale = "en" }: { guides?: Record<string, WalkthroughGuide | null>; locale?: string }) {
  const [view, setView] = useState("today");
  const tour = useWalkthrough(ID, guides);
  return <>
    <WalkthroughButton tour={tour} locale={locale} />
    <WalkthroughOffer tour={tour} locale={locale} />
    <WalkthroughPlayer tour={tour} locale={locale} view={view} selectView={setView} />
    <button type="button" onClick={() => setView("other")}>Other view</button>
    <input aria-label="Search" />
    <main data-tour={view === "today" ? "log" : "week"}>{view}</main>
  </>;
}
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const ring = () => document.querySelector<HTMLElement>('body > [aria-hidden="true"]');

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ top: 100, left: 50, width: 200, height: 40 } as DOMRect);
});
afterEach(() => vi.restoreAllMocks());

describe("extension walkthrough", () => {
  it("is offered once, then only on request", () => {
    const first = render(<Page />);
    expect(screen.getByText("A short look around.")).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(localStorage.getItem(KEY)).toBe("1");
    press("Not now");
    expect(screen.queryByText("A short look around.")).toBeNull();
    first.unmount();

    render(<Page />);
    expect(screen.queryByText("A short look around.")).toBeNull();
    press("Guide");
    expect(screen.getByRole("dialog", { name: "Log a meal" })).toHaveAccessibleDescription("Search for a food here.");
  });

  it("opens each step's view, keeps the focus on Next and gives it back at the end", () => {
    render(<Page />);
    press("Show me around");
    expect(screen.getByRole("button", { name: "Next" })).toHaveFocus();
    press("Next");
    expect(screen.getByRole("main")).toHaveTextContent("week");
    expect(screen.getByRole("dialog", { name: "Look back" })).toBeVisible();
    press("Back");
    expect(screen.getByRole("main")).toHaveTextContent("today");
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
    expect(screen.getByRole("button", { name: "Next" })).toHaveFocus();
    press("Next"); press("Next"); press("Done");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Guide" })).toHaveFocus();
  });

  it("leaves the page usable and does not pull someone back to a view", () => {
    render(<Page />);
    press("Show me around");
    press("Other view");
    expect(screen.getByRole("main")).toHaveTextContent("other");
    expect(screen.getByRole("dialog")).toHaveAttribute("aria-modal", "false");
  });

  it("closes with Escape, except while typing or under a dialog", () => {
    render(<Page />);
    press("Guide");
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeVisible();
    const modal = document.body.appendChild(document.createElement("div"));
    modal.setAttribute("aria-modal", "true");
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.getByRole("dialog", { name: "Log a meal" })).toBeVisible();
    modal.remove();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("points at nothing while an element is missing, and finds it when it appears", async () => {
    render(<Page />);
    press("Guide");
    expect(ring()).not.toHaveAttribute("hidden");
    press("Next"); press("Next");
    expect(screen.getByRole("dialog", { name: "Goals" })).toBeVisible();
    expect(ring()).toHaveAttribute("hidden");
    const late = document.createElement("p");
    late.dataset.tour = "missing";
    await act(async () => { document.body.append(late); await new Promise((done) => setTimeout(done, 50)); });
    expect(ring()).not.toHaveAttribute("hidden");
    late.remove();
  });

  it("shows nothing for an extension without a guide", () => {
    render(<Page guides={{ [ID]: null }} />);
    expect(screen.queryByRole("button", { name: "Guide" })).toBeNull();
    expect(screen.queryByRole("complementary")).toBeNull();
  });

  it("offers a guide again only after its version changes", () => {
    localStorage.setItem(KEY, "1");
    render(<Page guides={{ [ID]: { ...guide, version: 3 } }} />);
    expect(screen.getByText("A short look around.")).toBeVisible();
  });

  it("speaks the page's language", () => {
    render(<Page locale="ja" />);
    press("使い方を見る");
    expect(screen.getByRole("dialog", { name: "Log a meal ja" })).toBeVisible();
  });
});

describe("bundled guides", () => {
  it.each(Object.entries(GUIDES))("%s has no guide, or one with a few complete steps", (_, bundled) => {
    if (!bundled) return;
    expect(bundled.steps.length).toBeLessThanOrEqual(6);
    expect(new Set(bundled.steps.map((step) => step.id)).size).toBe(bundled.steps.length);
    for (const line of [bundled.offer, ...bundled.steps.flatMap((step) => [step.title, step.body])]) {
      for (const locale of EXTENSION_LOCALES) expect(line[locale].trim()).not.toBe("");
    }
  });
});

describe("card placement", () => {
  const card = { width: 340, height: 180 }, wide = { width: 1280, height: 800 }, phone = { width: 375, height: 700 };
  it("sits below its element, or above it near the bottom", () => {
    expect(placeCard({ top: 100, left: 60, width: 300, height: 50 }, card, wide)).toEqual({ top: 162, left: 60 });
    expect(placeCard({ top: 700, left: 1200, width: 60, height: 40 }, card, wide)).toEqual({ top: 508, left: 924 });
  });
  it("goes beside a tall element and into the corner when there is no room", () => {
    expect(placeCard({ top: 20, left: 20, width: 500, height: 760 }, card, wide)).toEqual({ top: 20, left: 532 });
    expect(placeCard({ top: 0, left: 0, width: 1280, height: 800 }, card, wide)).toEqual({ top: 604, left: 924 });
    expect(placeCard(null, card, wide)).toEqual({ top: 604, left: 924 });
  });
  it("uses the free edge of a narrow window", () => {
    expect(placeCard({ top: 80, left: 10, width: 300, height: 100 }, card, phone)).toEqual({ top: 504, left: 17.5 });
    expect(placeCard({ top: 560, left: 10, width: 300, height: 100 }, card, phone)).toEqual({ top: 16, left: 17.5 });
  });
  it("highlights only the part its scrolling area shows", () => {
    const area = { top: 90, left: 0, width: 400, height: 500 };
    expect(visiblePart({ top: 60, left: 10, width: 100, height: 100 }, area)).toEqual({ top: 90, left: 10, width: 100, height: 70 });
    expect(visiblePart({ top: 10, left: 10, width: 100, height: 50 }, area)).toBeNull();
  });
});

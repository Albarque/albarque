import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MentionChips } from "./Mentions";

const ctx = { manifest: { id: "org.albarque.journal" }, copy: (en: string) => en };

describe("MentionChips links", () => {
  it("opens proposed items through /proposals and linked people on their contact page", () => {
    render(<MentionChips ctx={ctx} mentions={[
      { id: "1", kind: "todo", label: "Call the bank", ref: "p 1", state: "proposed" },
      { id: "2", kind: "person", label: "Ana", ref: "p2", state: "proposed" },
      { id: "3", kind: "person", label: "Ben", ref: "c3", state: "auto" },
    ]} />);
    expect(screen.getByText("Call the bank").closest("a")?.getAttribute("href")).toBe("/proposals?proposal=p%201");
    expect(screen.getByText("Ana").closest("a")?.getAttribute("href")).toBe("/proposals?proposal=p2");
    expect(screen.getByText("Ben").closest("a")?.getAttribute("href")).toBe("/relationships/c3");
  });
});

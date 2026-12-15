import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import messages from "@/messages/en.json";
import type { DiscoveryRecord, DiscoveryReview, DiscoveryTransport } from "@/lib/discovery";
import { discoveryFeedback } from "./discovery-feedback";
import { TodayDiscoveryTrial } from "./TodayDiscoveryTrial";

vi.mock("./TodayDetailWindow", () => ({
  TodayDetailWindow: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/manager-workspace/Creations", () => ({ CreationStudio: () => null }));

it("keeps selections removable across searches and reviews only the remaining records", async () => {
  const records: DiscoveryRecord[] = [
    { source: "email", id: "first", title: "First message" },
    { source: "calendar", id: "second", title: "Second event" },
    { source: "email", id: "third", title: "Third message" },
  ];
  const findRecords = vi.fn(async (query: string) => records.filter(record => record.id === query));
  const review = vi.fn(async (): Promise<DiscoveryReview> => ({ excerpts: [], unavailable: [] }));
  const api: DiscoveryTransport = {
    findRecords, review, options: vi.fn(), preview: vi.fn(), watch: vi.fn(),
    configureWatch: vi.fn(), openWatch: vi.fn(), approveNote: vi.fn(),
  };
  const user = userEvent.setup();
  render(<NextIntlClientProvider locale="en" messages={messages}>
    <TodayDiscoveryTrial api={api} name="Alba" feedback={discoveryFeedback(undefined, vi.fn())} aiReady hidden={[]}
      onClose={vi.fn()} onHide={vi.fn()} onReset={vi.fn()} onSaved={vi.fn()} />
  </NextIntlClientProvider>);

  const search = screen.getByRole("searchbox");
  for (const record of records.slice(0, 2)) {
    await user.clear(search);
    await user.type(search, record.id + "{Enter}");
    await user.click(await screen.findByRole("checkbox", { name: new RegExp(record.title) }));
  }
  await user.clear(search);
  await user.type(search, "third{Enter}");
  const third = await screen.findByRole("checkbox", { name: /Third message/ });
  expect(third).toBeDisabled();
  expect(screen.getByText("First message")).toBeVisible();
  expect(screen.getByText("Second event")).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Remove", description: "First message" }));
  expect(third).toBeEnabled();
  await user.click(third);
  await user.click(screen.getByRole("button", { name: "Review excerpts" }));
  expect(review).toHaveBeenCalledWith(["calendar", "email"], expect.any(AbortSignal), [
    { source: "calendar", id: "second" },
    { source: "email", id: "third" },
  ]);
});

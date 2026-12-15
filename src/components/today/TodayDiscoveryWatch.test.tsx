import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import messages from "@/messages/en.json";
import type { DiscoveryTransport, DiscoveryWatch } from "@/lib/discovery";
import { discoveryFeedback } from "./discovery-feedback";
import { TodayDiscoverySettings } from "./TodayDiscoveryWatch";

vi.mock("./TodayDetailWindow", () => ({
  TodayDetailWindow: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

it("omits a saved source that is no longer offered when resaving suggestions", async () => {
  const saved: DiscoveryWatch = {
    generation: "test-generation", sources: ["calendar", "extension:removed"], state: "active", keys: [],
  };
  const configureWatch = vi.fn<DiscoveryTransport["configureWatch"]>().mockResolvedValue(saved);
  const api: DiscoveryTransport = {
    watch: vi.fn().mockResolvedValue(saved),
    options: vi.fn().mockResolvedValue([{ source: "calendar" }]),
    configureWatch, openWatch: vi.fn(), approveNote: vi.fn(), review: vi.fn(), preview: vi.fn(),
  };
  const user = userEvent.setup();
  render(<NextIntlClientProvider locale="en" messages={messages}>
    <TodayDiscoverySettings api={api} name="Alba" feedback={discoveryFeedback(undefined, vi.fn())} aiReady onClose={vi.fn()} />
  </NextIntlClientProvider>);

  const save = await screen.findByRole("button", { name: "Save settings" });
  expect(screen.getByText(messages.todayDiscovery.watchUnavailableSources)).toBeVisible();
  expect(screen.getByText(messages.todayDiscovery.modeResetOptions)).toBeVisible();
  await user.click(screen.getByText("Customize"));
  expect(screen.queryByRole("checkbox", { name: "Extension" })).not.toBeInTheDocument();
  expect(screen.getByRole("checkbox", { name: "Calendar" })).toBeChecked();
  await user.click(save);

  await waitFor(() => expect(configureWatch).toHaveBeenCalledWith({
    action: "configure_watch", generation: "test-generation", sources: ["calendar"],
    locale: "en", history: false, revisits: false,
  }, expect.any(AbortSignal)));
  expect(await screen.findByText(messages.todayDiscovery.watchSaved)).toBeVisible();
  expect(screen.queryByRole("checkbox", { name: "Extension" })).not.toBeInTheDocument();
});

import { render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi } from "vitest";
import messages from "../../../../messages/en.json";
import { emptyInboxCounts } from "../inbox-cache";
import { InboxFolderNav } from "./inbox-folder-nav";
import { InboxSelectionChips } from "./inbox-selection-chips";

it.each(["sidebar", "chips"])("keeps the %s unread count separate from the matching total", layout => {
  const openCounts = { ...emptyInboxCounts(), suggestions: 235, important: 895, fyi: 1200, waiting: 2 };
  const view = (unread: number) => {
    const props = {
      statuses: ["suggestions"], categories: [], labels: [], openCounts,
      counts: { ...emptyInboxCounts(), suggestions: unread, important: 389, fyi: 998, waiting: 2 },
      onIntent: vi.fn(), onManage: vi.fn(),
    };
    return <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      {layout === "sidebar"
        ? <InboxFolderNav {...props} onStatuses={vi.fn()} onCategories={vi.fn()} onCreate={vi.fn()} />
        : <InboxSelectionChips {...props} onStatus={vi.fn()} onCategory={vi.fn()} onClearStatus={vi.fn()}
          onClearCategories={vi.fn()} onPin={vi.fn()} pendingPinIds={new Set()} />}
    </NextIntlClientProvider>;
  };
  const app = render(view(49));
  const badge = (name: string, text: string, description: string) => {
    const button = screen.getByRole("button", { name });
    expect(within(button).getByText(text)).toBeVisible();
    expect(button).toHaveAccessibleDescription(expect.stringContaining(description));
  };
  badge("Needs action", "49", "49 unread of 235");
  badge("For review", "389", "389 unread of 895");
  badge("FYI", "999+", "1,000 unread of 1,202");
  app.rerender(view(48));
  badge("Needs action", "48", "48 unread of 235");
  app.rerender(view(0));
  badge("Needs action", "0", "0 unread of 235");
});

import { render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi } from "vitest";
import messages from "../../../../messages/en.json";
import { memoryInboxMessage } from "@/lib/product-transport/memory";
import { inboxMatchingCount } from "@/lib/inbox-queues";
import type { InboxQuery } from "@/lib/inbox-query";
import type { EmailLabelWithCounts } from "@/lib/types";
import { defaultInboxQuery, emptyInboxCounts } from "../inbox-cache";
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

function category(slug: string): EmailLabelWithCounts {
  return {
    slug, id: slug, name: slug, kind: "custom", status: "active", applicationMode: "manual",
    createdBy: "user", description: "", routingInstructions: "", counterexamples: "",
    isHidden: false, isPinned: true, showInUnfilteredInbox: true,
    counts: { unread: 748, inbox: 900, done: 0, suggested: 0, actionableUnread: 0, views: emptyInboxCounts(), unreadViews: emptyInboxCounts() },
  };
}

const snapshot = {
  counts: { ...emptyInboxCounts(), fyi: 500, waiting: 3, spam: 70, important: 15 },
  unreadCounts: { ...emptyInboxCounts(), waiting: 1, spam: 70, important: 5 },
};
const filtered = {
  ...defaultInboxQuery(["fyi"]), conversations: true, includeOutgoing: true, unread: true,
  category: ["work", "!hidden"], flagged: true, q: "report", accountId: "00000000-0000-0000-0000-000000000001",
};

it("counts all matching pages, only unread when requested, and includes waiting in FYI once", () => {
  expect(inboxMatchingCount(filtered, snapshot)).toBe(1);
  expect(inboxMatchingCount({ ...filtered, unread: false }, snapshot)).toBe(503);
  expect(inboxMatchingCount({ ...filtered, workflows: ["fyi", "waiting", "important"] }, snapshot)).toBe(6);
  expect(inboxMatchingCount({ ...filtered, workflows: [] }, snapshot)).toBe(0);
});

it.each(["sidebar", "chips"])("counts filtered conversations in %s and ignores stale category responses", async layout => {
  const labels = [category("work"), category("news")];
  const counts = snapshot.unreadCounts;
  const getInboxCountSnapshot = vi.fn(async (_query: InboxQuery, _signal?: AbortSignal) => snapshot);
  const mailInbox = { getInboxCountSnapshot };
  const row = memoryInboxMessage({ id: "one", isUnread: true, triage: { labels: [labels[1]] } });
  const view = (query: InboxQuery, isUnread = true, savingReadState = false) => {
    const props = {
      statuses: ["fyi"], categories: query.category, labels, counts, openCounts: snapshot.counts,
      categoryScope: { userId: "u1", query, mailInbox, messages: [{ ...row, isUnread }], savingReadState }, onIntent: vi.fn(), onManage: vi.fn(),
    };
    return <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      {layout === "sidebar"
        ? <InboxFolderNav {...props} onStatuses={vi.fn()} onCategories={vi.fn()} onCreate={vi.fn()} />
        : <InboxSelectionChips {...props} onStatus={vi.fn()} onCategory={vi.fn()} onClearStatus={vi.fn()}
          onClearCategories={vi.fn()} onPin={vi.fn()} pendingPinIds={new Set()} />}
    </NextIntlClientProvider>;
  };
  const late = Promise.withResolvers<typeof snapshot>();
  getInboxCountSnapshot.mockReturnValueOnce(late.promise);
  const app = render(view(filtered));
  const badge = (name: string) => within(screen.getByRole("button", { name }));
  expect(badge("work").getByText("1")).toBeVisible();
  expect(badge("news").getByText("—")).toBeVisible();
  expect(screen.queryByText("748")).toBeNull();
  await waitFor(() => expect(getInboxCountSnapshot).toHaveBeenCalledOnce());
  expect(getInboxCountSnapshot.mock.calls[0][0]).toEqual({ ...filtered, category: ["news", "!hidden"] });
  const revised = { ...filtered, q: "revised", category: ["work", "news", "!hidden"] };
  app.rerender(view(revised));
  expect(getInboxCountSnapshot.mock.calls[0][1]?.aborted).toBe(true);
  late.resolve({ ...snapshot, unreadCounts: { ...counts, fyi: 65 } });
  await waitFor(() => expect(badge("news").getByText("1")).toBeVisible());
  expect(badge("work").getByText("1")).toBeVisible();
  expect(getInboxCountSnapshot.mock.calls.slice(1).map(([query]) => query.category)).toEqual([["work", "!hidden"], ["news", "!hidden"]]);
  app.rerender(view(revised, false, true));
  expect(badge("news").getByText("0")).toBeVisible();
  expect(badge("work").getByText("1")).toBeVisible();
  app.rerender(view(revised));
  expect(badge("news").getByText("1")).toBeVisible();
});

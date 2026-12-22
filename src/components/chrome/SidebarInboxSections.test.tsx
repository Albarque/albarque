import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import {
  getInboxOnlyView, inboxOnlyViewScope, readInboxChipSelections, resetInboxViewSelectionForTests, saveInboxChipSelections,
  setInboxOnlyView, setSidebarInboxAccounts, setSidebarMailbox,
} from "@/lib/inbox-view-selection";
import { SidebarInboxSections } from "./SidebarInboxSections";

const mocks = vi.hoisted(() => ({ navigate: vi.fn(), transport: {}, labels: [] }));
vi.mock("@/lib/client-navigation", () => ({ navigateClient: mocks.navigate }));
vi.mock("@/lib/product-transport/context", () => ({ useProductTransport: () => mocks.transport }));
vi.mock("@/lib/change-events", () => ({ onChange: () => () => undefined }));
vi.mock("../manager-workspace/inbox-cache", () => ({ getCachedInboxLabels: () => mocks.labels, warmInboxLabels: () => new Promise(() => undefined) }));
vi.mock("./SidebarMailboxes", () => ({ SidebarMailboxes: () => null }));
vi.mock("../manager-workspace/inbox/inbox-folder-nav", () => ({
  InboxFolderNav: ({ onCategories, onOnly, onBack, onlyCategory }: {
    onCategories: (next: string[]) => void; onOnly: (category: string, before: unknown, doubleClick?: boolean) => void;
    onBack: () => void; onlyCategory: string | null;
  }) => <>
    <button type="button" onClick={() => onCategories(["work"])}>Pick work</button>
    <button type="button" onClick={() => onOnly("news", null)}>Only news</button>
    <button type="button" onClick={onBack}>Back</button>
    <output aria-label="Only category">{onlyCategory ?? ""}</output>
  </>,
}));
vi.mock("../manager-workspace/inbox/provider-folder-nav", () => ({
  ProviderFolderNav: ({ onPick }: { onPick: (folderId: string | null) => void }) =>
    <button type="button" onClick={() => onPick("cccccccc-cccc-4ccc-8ccc-cccccccccccc")}>Open folder</button>,
}));

const accountA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
beforeEach(() => {
  window.localStorage.clear();
  resetInboxViewSelectionForTests();
  mocks.navigate.mockReset();
});
const renderSections = () => render(<SidebarInboxSections userId="u1" counts={null} unreadCounts={null} />);

it("picks within the Inbox page's account filter: saved picks, only this, Back and the address", () => {
  act(() => {
    setSidebarMailbox("spam");
    setSidebarInboxAccounts(accountA);
  });
  saveInboxChipSelections("u1", accountA, ["fyi"], []);
  saveInboxChipSelections("u1", "", ["done"], []);
  renderSections();

  fireEvent.click(screen.getByRole("button", { name: "Only news" }));
  expect(getInboxOnlyView()).toEqual({ category: "news", before: { statuses: ["fyi"], categories: [] }, accountKey: inboxOnlyViewScope("u1", accountA) });
  expect(screen.getByLabelText("Only category")).toHaveTextContent("news");
  expect(readInboxChipSelections("u1", accountA)).toMatchObject({ statuses: [], categories: ["news"] });
  expect(readInboxChipSelections("u1", "")).toMatchObject({ statuses: ["done"] });
  expect(mocks.navigate).toHaveBeenLastCalledWith("/inbox?category=news&accountId=" + accountA);

  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(getInboxOnlyView()).toBeNull();
  expect(readInboxChipSelections("u1", accountA)).toMatchObject({ statuses: ["fyi"], categories: [] });
  expect(mocks.navigate).toHaveBeenLastCalledWith("/inbox?workflow=fyi&accountId=" + accountA);

  fireEvent.click(screen.getByRole("button", { name: "Open folder" }));
  expect(readInboxChipSelections("u1", accountA)).toMatchObject({ statuses: [], categories: [] });
  expect(mocks.navigate.mock.lastCall?.[0]).toMatch(new RegExp("^/inbox\\?q=[^&]+&accountId=" + accountA + "$"));
});

it("off the Inbox page, picks for all accounts and leaves another scope's only this alone", () => {
  act(() => setInboxOnlyView({ category: "news", before: { statuses: [], categories: [] }, accountKey: inboxOnlyViewScope("u1", accountA) }));
  renderSections();
  expect(screen.getByLabelText("Only category")).toHaveTextContent("");
  fireEvent.click(screen.getByRole("button", { name: "Pick work" }));
  expect(readInboxChipSelections("u1", "")).toMatchObject({ statuses: [], categories: ["work"] });
  expect(readInboxChipSelections("u1", accountA)).toBeNull();
  expect(mocks.navigate).toHaveBeenLastCalledWith("/inbox?category=work");
});

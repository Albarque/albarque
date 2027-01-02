import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, it, vi } from "vitest";
import type { MailAccount } from "@/lib/email-accounts";
import messages from "../../../messages/en.json";
import { MailAccountConnectForm } from "./MailAccountConnectForm";
import { MailAccountsPanel } from "./MailAccountsPanel";

const account: MailAccount = {
  id: "secondary", email: "second@example.com", provider: "gmail", transport: "gmail_api",
  status: "connected", enabled: true, aiEnabled: false, chatSearchEnabled: true,
  sync_actions: false, notifyNewMail: true, displayName: "Alex", generation: 1,
  import_since: "2026-10-01T00:00:00Z", last_sync_at: null, retry_at: null, last_error: null,
};
const route = "/api/email/accounts/secondary";

async function openSecondAccount(overrides: Partial<MailAccount> = {}) {
  const second = { ...account, ...overrides };
  const first = { ...account, id: "primary", email: "first@example.com", aiEnabled: true, chatSearchEnabled: false };
  const writes: { url: string; method: string; body?: unknown }[] = [];
  vi.stubGlobal("fetch", async (url: string, { method = "GET", body }: RequestInit = {}) => {
    if (method !== "GET") {
      const patch = body ? JSON.parse(String(body)) : undefined;
      writes.push({ url, method, body: patch });
      if (method === "PATCH" && url === route) {
        Object.assign(second, patch);
        if ("syncActions" in patch) second.sync_actions = patch.syncActions;
      }
      return Response.json({ ok: true });
    }
    if (url === "/api/email/accounts") return Response.json({
      enabled: true, providers: { gmail: { available: true } },
      accounts: [first, second], primaryAccountId: first.id,
    });
    return Response.json({ pending: false, recentTriage: null });
  });
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MailAccountsPanel />
    </NextIntlClientProvider>,
  );
  const address = await screen.findByText(second.email);
  fireEvent.click(address);
  const panel = within(address.closest("article")!);
  return { panel, writes };
}

afterEach(() => vi.unstubAllGlobals());

it("keeps analysis opt-in separate from live search on the second mailbox", async () => {
  const { panel, writes } = await openSecondAccount();
  for (const name of ["Alba", "Mailbox", "Sending"]) {
    expect(panel.getByRole("heading", { name })).toBeVisible();
  }
  const analysis = () => panel.getByRole("checkbox", { name: "Automatic email analysis" });
  const search = panel.getByRole("checkbox", { name: "Live mailbox search in chat" });
  expect(analysis()).not.toBeChecked();
  expect(search).toBeChecked();
  fireEvent.click(analysis());
  expect(panel.getByText("Pending")).toBeVisible();
  fireEvent.click(panel.getByRole("button", { name: "Cancel" }));
  expect(analysis()).not.toBeChecked();
  expect(writes).toEqual([]);

  fireEvent.click(analysis());
  const choice = panel.getByRole("combobox", { name: "Which emails should Alba sort?" });
  fireEvent.change(choice, { target: { value: "0" } });
  expect(writes).toEqual([]);
  fireEvent.click(panel.getByRole("button", { name: "Turn on" }));
  await waitFor(() => expect(analysis()).toBeChecked());
  expect(search).toBeChecked();
  expect(writes).toEqual([{ url: route, method: "PATCH", body: { aiEnabled: true, recentTriageDays: 0 } }]);
});

it.each([
  { name: "Live mailbox search in chat", key: "chatSearchEnabled", checked: false },
  { name: "Sync actions to Gmail", key: "syncActions", checked: true },
  { name: "New mail notifications", key: "notifyNewMail", checked: false },
  { name: "Account enabled", key: "enabled", checked: false },
])("saves only the selected setting for $name", async ({ name, key, checked }) => {
  const { panel, writes } = await openSecondAccount();
  const checkbox = panel.getByRole("checkbox", { name });
  fireEvent.click(checkbox);
  await screen.findByText("Saved.");
  await waitFor(() => expect(checkbox).toBeEnabled());
  expect(checkbox).toHaveProperty("checked", checked);
  expect(writes).toEqual([{ url: route, method: "PATCH", body: { [key]: checked } }]);
});

it.each([
  ["  Alex Smith  ", "Alex Smith"],
  ["  ", null],
])("saves a trimmed sender name or clears it with %j", async (input, displayName) => {
  const { panel, writes } = await openSecondAccount();
  const field = panel.getByRole("textbox", { name: "Name on sent mail" });
  expect(field).toHaveValue("Alex");
  fireEvent.change(field, { target: { value: input } });
  expect(writes).toEqual([]);
  fireEvent.click(panel.getByRole("button", { name: "Save name" }));
  await waitFor(() => expect(panel.getByRole("textbox", { name: "Name on sent mail" })).toHaveValue(displayName ?? ""));
  expect(writes).toEqual([{ url: route, method: "PATCH", body: { displayName } }]);
});

it("keeps one-off sync separate from requesting an older import range", async () => {
  const { panel, writes } = await openSecondAccount();
  fireEvent.click(panel.getByRole("button", { name: "Sync now" }));
  await screen.findByText(/Sync batch completed/);
  expect(writes).toEqual([{ url: route + "/sync", method: "POST" }]);
  fireEvent.click(panel.getByText("Import older mail"));
  const start = panel.getByRole("button", { name: "Start import" });
  expect(start).toBeDisabled();
  const date = panel.getByLabelText("Import older mail from");
  expect(date).toHaveAttribute("max", "2026-10-01");
  fireEvent.change(date, { target: { value: "2026-09-01" } });
  await waitFor(() => expect(start).toBeEnabled());
  fireEvent.click(start);
  await screen.findByText("Saved.");
  expect(writes).toHaveLength(2);
  expect(writes[1]).toEqual({ url: route, method: "PATCH", body: { importSince: "2026-09-01T00:00:00Z" } });
});

it("permits revocation, but no new search access, when the account is paused", async () => {
  const { panel, writes } = await openSecondAccount({ enabled: false });
  expect(panel.getByRole("button", { name: "Resume account" })).toBeVisible();
  const search = panel.getByRole("checkbox", { name: "Live mailbox search in chat" });
  expect(search).toBeEnabled();
  fireEvent.click(search);
  await waitFor(() => expect(search).not.toBeChecked());
  expect(search).toBeDisabled();
  expect(writes).toEqual([{ url: route, method: "PATCH", body: { chatSearchEnabled: false } }]);
});

it("offers Gmail reconnection instead of live controls for a legacy sender", async () => {
  const { panel } = await openSecondAccount({ transport: "legacy_smtp", chatSearchEnabled: false });
  expect(panel.queryByRole("checkbox", { name: "Live mailbox search in chat" })).not.toBeInTheDocument();
  expect(panel.getByRole("link", { name: "Reconnect account" })).toHaveAttribute(
    "href", "/api/email/accounts/oauth/authorize?provider=gmail&accountId=secondary",
  );
});

it("keeps inline help open for a delayed scroll and dismisses it when its anchor moves", async () => {
  const { panel, writes } = await openSecondAccount();
  const help = panel.getByRole("button", { name: "About automatic AI assistance" });
  fireEvent.click(help);
  fireEvent.scroll(window);
  expect(panel.getByRole("dialog")).toBeVisible();
  vi.spyOn(help, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 80, 24, 24));
  fireEvent.scroll(window);
  expect(panel.queryByRole("dialog")).toBeNull();
  expect(writes).toEqual([]);
});

function connect(initialProvider: "gmail" | "yahoo" | "imap") {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MailAccountConnectForm additional providers={{ [initialProvider]: { available: true } }} initialProvider={initialProvider}
        ai={{ permitted: true, available: true, reason: "ready" }} onConnected={async () => {}} />
    </NextIntlClientProvider>,
  );
}

it.each(["gmail", "yahoo"] as const)("says that sorting a first %s mailbox goes on with new mail", provider => {
  connect(provider);
  expect(screen.getByText(/your last 7 days of mail and (on )?new mail/)).toBeVisible();
});

it("opens the server settings again when a closed one still needs an answer", () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  connect("imap");
  fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "sam@example.com" } });
  fireEvent.change(screen.getByLabelText("Authorization code / app password"), { target: { value: "abcd" } });
  const servers = screen.getByLabelText("IMAP server").closest("details")!;
  servers.open = false;
  fireEvent.click(screen.getByRole("button", { name: "Just connect" }));
  expect(servers).toHaveAttribute("open");
  expect(fetch).not.toHaveBeenCalled();
});

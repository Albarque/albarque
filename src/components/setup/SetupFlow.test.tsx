import { useState } from "react";
import { NextIntlClientProvider } from "next-intl";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import en from "../../../messages/en.json";
import zh from "../../../messages/zh-CN.json";
import { navigateClient, startConnectorAuthorization } from "@/lib/client-navigation";
import { RELEASE_NOTES_SEEN_KEY } from "@/lib/hooks/useReleaseNotes";
import { SetupFlow } from "./SetupFlow";

vi.mock("@/lib/client-navigation", async load => ({ ...await load<typeof import("@/lib/client-navigation")>(), navigateClient: vi.fn(), startConnectorAuthorization: vi.fn() }));

const services = (...available: string[]) => Object.fromEntries(["gmail", "outlook", "qq", "imap"].map(id =>
  [id, available.includes(id) ? { available: true } : { available: false, reason: "not_configured" }]));
let accounts: () => Response;
let calendar: Record<string, unknown>;
let posted: unknown[];
beforeEach(() => {
  accounts = () => Response.json({ enabled: true, additionalProviders: true, accounts: [], providers: services("gmail", "qq", "imap") });
  calendar = { connected: false, reauthRequired: false };
  posted = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const { pathname } = new URL(String(input), "http://localhost");
    if (pathname === "/api/email/accounts") {
      if (init?.method === "POST") posted.push(JSON.parse(String(init.body)));
      return accounts();
    }
    if (pathname.startsWith("/api/calendar")) return Response.json(calendar);
    return Response.json({ pending: false, extensions: [] });
  }));
});
afterEach(() => {
  vi.unstubAllGlobals(); vi.clearAllMocks();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

const onFinish = vi.fn();
const onConnectEmail = vi.fn();
function Harness({ start }: { start: string }) {
  const [page, setPage] = useState(start);
  return <SetupFlow page={page} onPage={setPage} onSkip={() => setPage("ready")} onFinish={onFinish} name="Sam" emailConnected={false} onConnectEmail={onConnectEmail} />;
}
function open(start = "mail", locale = "en") {
  render(<NextIntlClientProvider locale={locale} messages={locale === "en" ? en : zh}><Harness start={start} /></NextIntlClientProvider>);
  return userEvent.setup();
}
const heading = (name: string) => screen.findByRole("heading", { level: 1, name });

it("connects a mailbox with an app password and opens the app", async () => {
  const user = open();
  await heading("Bring in your mail and calendar");
  await user.click(await screen.findByRole("button", { name: "QQ Mail" }));
  await heading("Connect QQ Mail");
  await user.type(screen.getByLabelText("Email address"), "sam@qq.com");
  await user.type(screen.getByLabelText(/^Authorization code/), "abcd");
  accounts = () => Response.json({ enabled: true, additionalProviders: true, accounts: [{ id: "one", provider: "qq", email: "sam@qq.com" }], providers: services("qq") });
  await user.click(screen.getByRole("button", { name: "Connect" }));
  expect(await screen.findByText("sam@qq.com")).toBeVisible();
  expect(posted).toEqual([expect.objectContaining({ provider: "qq", email: "sam@qq.com", password: "abcd", aiEnabled: false })]);
  await user.click(screen.getByRole("button", { name: "Continue" }));
  await heading("You’re all set, Sam.");
  await user.click(screen.getByRole("button", { name: "Open Albarque" }));
  expect(onFinish).toHaveBeenCalledWith(false);
  expect(navigateClient).not.toHaveBeenCalled();
});

it("lists services this copy can't sign in to last, and says so", async () => {
  open();
  const outlook = await screen.findByRole("button", { name: /Outlook/ });
  expect(outlook).toBeDisabled();
  expect(outlook).toHaveTextContent("Not set up here");
  expect(outlook.parentElement?.firstElementChild).toHaveTextContent("Gmail");
});

it("puts the mail services people use most first in Chinese", async () => {
  open("mail", "zh-CN");
  expect((await screen.findByRole("button", { name: "QQ 邮箱" })).parentElement?.firstElementChild).toHaveTextContent("QQ 邮箱");
});

it("explains a sign-in that failed, cleans the address and leaves the settings page at the end", async () => {
  window.history.replaceState(null, "", "/settings/email?mail_oauth=error&reason=denied");
  const user = open("mail-connect:gmail");
  await heading("Connect Gmail");
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not connect this email account");
  expect(window.location.search).toBe("");
  expect(screen.getByRole("link", { name: "Continue with Google" })).toHaveAttribute("href", expect.stringContaining("provider=gmail"));
  await user.click(screen.getByRole("button", { name: "Skip setup" }));
  await user.click(await screen.findByRole("button", { name: "Show me around" }));
  expect(onFinish).toHaveBeenCalledWith(true);
  expect(navigateClient).toHaveBeenCalledWith("/today", { replace: true });
});

it("returns to the list of accounts after a sign-in that worked", async () => {
  window.history.replaceState(null, "", "/settings/email?mail_oauth=connected");
  open("mail-connect:gmail");
  await heading("Bring in your mail and calendar");
});

it("offers the calendar, and says when its sign-in didn't finish", async () => {
  window.history.replaceState(null, "", "/?calendar_oauth=error");
  const user = open();
  expect(await screen.findByText(/calendar/i, { selector: "p[role=status]" })).toBeVisible();
  await user.click(await screen.findByRole("button", { name: "Connect Google Calendar" }));
  expect(startConnectorAuthorization).toHaveBeenCalledWith("calendarSetup");
});

it("offers another try when mail accounts can't be read", async () => {
  const working = accounts;
  accounts = () => new Response(null, { status: 500 });
  const user = open();
  const retry = await screen.findByRole("button", { name: "Try again" });
  accounts = working;
  await user.click(retry);
  expect(await screen.findByRole("button", { name: "Gmail" })).toBeEnabled();
});

it("keeps the older email setup where mail accounts aren't available", async () => {
  accounts = () => Response.json({ enabled: false, accounts: [], providers: {} });
  const user = open();
  await user.click(await screen.findByRole("button", { name: "Connect mail" }));
  expect(onConnectEmail).toHaveBeenCalled();
});

it("starts release notes with the next update for someone new, and leaves an earlier place alone", async () => {
  const user = open("ready");
  await user.click(await screen.findByRole("button", { name: "Open Albarque" }));
  const seen = window.localStorage.getItem(RELEASE_NOTES_SEEN_KEY);
  expect(seen).toBeTruthy();
  window.localStorage.setItem(RELEASE_NOTES_SEEN_KEY, "older");
  await user.click(screen.getByRole("button", { name: "Open Albarque" }));
  expect(window.localStorage.getItem(RELEASE_NOTES_SEEN_KEY)).toBe("older");
});

it("sums up what is connected, with a way back to each", async () => {
  calendar = { connected: true, reauthRequired: false };
  const user = open("ready");
  const rows = await screen.findAllByRole("listitem");
  expect(rows.length).toBeGreaterThan(0);
  const change = await screen.findByRole("button", { name: "Change: Calendar" });
  expect(within(change.closest("li")!).getByText("Google Calendar")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Connect: Mail" }));
  await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "Bring in your mail and calendar" })).toBeVisible());
});

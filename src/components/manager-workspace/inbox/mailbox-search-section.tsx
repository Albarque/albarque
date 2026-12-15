"use client";
import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Search } from "lucide-react";
import type { Outcome } from "@/lib/api/outcome";
import type { MailAccount } from "@/lib/email-accounts";
import type { MailboxSearchPayload } from "@/lib/mail-accounts-client";
import type { InboxMessageListItem } from "@/lib/email-types";
const SEARCHABLE_TRANSPORTS = new Set(["gmail_api", "graph", "imap_smtp"]);
/**
 * The accounts that offer "Search all of <address>": connected and enabled mailboxes the
 * server can search (not legacy forwarding), limited to the account filter when one is set.
 */
export function mailboxSearchAccounts(accounts: MailAccount[], filterIds: string[]) {
  return accounts.filter((account) =>
    account.status === "connected" && account.enabled !== false && SEARCHABLE_TRANSPORTS.has(account.transport) &&
    (filterIds.length === 0 || filterIds.includes(account.id)));
}
type AccountSearchState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "done"; messages: InboxMessageListItem[]; imported: number }
  | { kind: "error"; busy: boolean };
/**
 * Per-account state of "Search all of <address>" for one query. Kept by the Inbox surface so
 * results survive the switch between the empty state and the result list. A new query clears it.
 */
export function useMailboxSearch(
  query: string,
  search: (accountId: string, query: string) => Promise<Outcome<MailboxSearchPayload>>,
  onImported?: () => void,
) {
  const [current, setCurrent] = useState<{ query: string; states: Record<string, AccountSearchState> }>({ query, states: {} });
  const states = current.query === query ? current.states : {};
  const update = (accountId: string, state: AccountSearchState) =>
    setCurrent((previous) => ({ query, states: { ...(previous.query === query ? previous.states : {}), [accountId]: state } }));
  async function run(accountId: string) {
    update(accountId, { kind: "loading" });
    const outcome = await search(accountId, query).catch(() => null);
    if (!outcome || !outcome.ok) {
      update(accountId, { kind: "error", busy: Boolean(outcome && outcome.status === 429) });
      return;
    }
    const imported = outcome.value.imported ?? 0;
    update(accountId, { kind: "done", messages: outcome.value.messages ?? [], imported });
    if (imported > 0) onImported?.();
  }
  return { query, states, run };
}
export type MailboxSearchState = ReturnType<typeof useMailboxSearch>;
/**
 * "Search all of <address>", one row per searchable account, shown at the end of the local
 * Inbox search results or in their empty state. Each search runs only on click, returns at
 * most 25 matches, and shows them with the regular Inbox row (`renderRow`), so they get the
 * same selection, right-click and reading-pane actions as other mail.
 */
export function MailboxSearchSection({
  accounts,
  state: { query, states, run },
  renderRow,
  shownIds,
}: {
  accounts: MailAccount[];
  state: MailboxSearchState;
  /** Messages already in the local results; they are not listed twice. */
  shownIds?: ReadonlySet<string>;
  renderRow: (message: InboxMessageListItem) => ReactNode;
}) {
  const t = useTranslations("mailboxSearch");
  if (!query.trim() || accounts.length === 0) return null;
  return (
    <section className="om-mailbox-search" aria-label={t("label")} data-testid="mailbox-search">
      {accounts.map((account) => {
        const state = states[account.id] ?? { kind: "idle" as const };
        const address = account.email;
        return (
          <div key={account.id} className="om-mailbox-search-account">
            {state.kind === "idle" || state.kind === "error" ? (
              <button
                type="button"
                className="om-button om-button-secondary om-mailbox-search-action"
                title={t("hint")}
                onClick={() => void run(account.id)}
              >
                <Search size={14} aria-hidden="true" />
                {t("action", { address })}
              </button>
            ) : null}
            {state.kind === "error" ? (
              <p role="alert" className="om-mailbox-search-status">{state.busy ? t("busy") : t("failed", { address })}</p>
            ) : null}
            {state.kind === "loading" ? (
              <p role="status" className="om-mailbox-search-status">{t("searching", { address })}</p>
            ) : null}
            {state.kind === "done" ? (
              state.messages.length && state.messages.every((message) => shownIds?.has(message.id)) ? (
                <p role="status" className="om-mailbox-search-status">{t("allShown", { address })}</p>
              ) : state.messages.length ? (
                <>
                  <div className="om-inbox-group-header" data-inbox-group-header="true">{t("results", { address })}</div>
                  <p role="status" className="om-mailbox-search-status">{t("imported", { count: state.imported })}</p>
                  {state.messages.filter((message) => !shownIds?.has(message.id)).map((message) => renderRow(message))}
                </>
              ) : (
                <p role="status" className="om-mailbox-search-status">{t("none", { address })}</p>
              )
            ) : null}
          </div>
        );
      })}
    </section>
  );
}

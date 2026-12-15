import { mergeAccountDraftingPreferences } from "@/lib/email-account-preferences";
import { useProductTransport } from "@/lib/product-transport/context";
import { normalizeEmailDraftingPreferences, normalizeEmailDraftSignature } from "@/lib/manual-email-drafting-preferences";
import type { EmailDraftSignature } from "@/lib/types";
import type { useMailAccounts } from "@/components/email/use-mail-accounts";
import type { useManagerWorkspace } from "../ManagerWorkspaceProvider";
type Manager = Pick<ReturnType<typeof useManagerWorkspace>, "workspace" | "patchWorkspaceSettings">;
type MailAccounts = ReturnType<typeof useMailAccounts>;
/**
 * How an email is drafted for the account it arrived on: that account's signature and drafting
 * preferences over the workspace's, saving a default signature, and which addresses are the
 * User's own and so never a reply recipient. Shared by the Inbox list and the Email reader.
 */
export function useAccountDrafting(manager: Manager, mailAccounts: MailAccounts) {
  const { mailDrafts } = useProductTransport();
  const forwardSignature = normalizeEmailDraftSignature(manager.workspace.emailDraftingPreferences);
  const accountOf = (accountId?: string) => mailAccounts.accounts.find(account => account.id === accountId);

  function signatureForAccount(accountId?: string) {
    const account = accountOf(accountId);
    return account?.draftingOverrides
      ? normalizeEmailDraftSignature(mergeAccountDraftingPreferences(normalizeEmailDraftingPreferences(manager.workspace.emailDraftingPreferences), account.draftingOverrides))
      : forwardSignature;
  }

  function preferencesForAccount(accountId?: string) {
    return mergeAccountDraftingPreferences(
      normalizeEmailDraftingPreferences(manager.workspace.emailDraftingPreferences),
      accountOf(accountId)?.draftingOverrides,
    );
  }

  async function saveDefaultSignature(accountId: string | undefined, signature: EmailDraftSignature, language?: string) {
    if (accountId) {
      const account = accountOf(accountId);
      if (!account) throw new Error("Email account settings are not available yet. Try again.");
      await mailDrafts.saveAccountSignature(accountId, signature, language ? { language, languageOverrides: account?.draftingOverrides?.languageOverrides } : undefined);
      await mailAccounts.refresh();
    } else {
      const preferences = normalizeEmailDraftingPreferences(manager.workspace.emailDraftingPreferences);
      await manager.patchWorkspaceSettings({ emailDraftingPreferences: language ? {
        ...preferences,
        languageOverrides: { ...preferences.languageOverrides, [language]: { ...preferences.languageOverrides?.[language], ...signature } },
      } : { ...preferences, ...signature } });
    }
  }

  const replyExcludedEmails = [
    manager.workspace.emailRoute?.agentEmail ?? "",
    ...manager.workspace.connectors
      .filter(connector => (connector.kind === "gmail" || connector.kind === "outlook") && connector.status === "connected")
      .map(connector => connector.email ?? ""),
  ];

  return { forwardSignature, signatureForAccount, preferencesForAccount, saveDefaultSignature, replyExcludedEmails };
}

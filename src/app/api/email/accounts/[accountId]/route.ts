import { NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { createSupabaseAdmin } from "@/lib/server/supabase-admin";
import { normalizeAccountDraftingOverrides } from "@/lib/email-account-preferences";
import { parseRecentTriageDays, requestRecentMailTriage } from "@/lib/server/email-recent-triage";
import { cleanDisplayName, disconnectMailAccount, loadMailAccount, mailAccountError, MailAccountError, requireMailAccounts } from "@/lib/server/mail-accounts";
export const runtime = "nodejs";
type Context = { params: Promise<{ accountId: string }> };
export const DELETE = withRouteAuth(
  async (user, request, context: Context) => {
    requireMailAccounts();
    const purgeData = request.nextUrl.searchParams.get("purge") === "true";
    const revocation = await disconnectMailAccount(user.id, (await context.params).accountId, { purgeData });
    return NextResponse.json({ ok: true, purged: purgeData, ...revocation });
  },
  {
    mappers: [mailAccountError],
    fallback: { message: "Unable to disconnect email account." },
  },
);
export const PATCH = withRouteAuth(
  async (user, request, context: Context) => {
    requireMailAccounts();
    const id = (await context.params).accountId;
    const account = await loadMailAccount(user.id, id);
    const body = await request.json();
    if (typeof body.importSince === "string") {
      if (account.enabled === false) throw new MailAccountError("Enable this account before importing history.", 409);
      if (!Number.isFinite(Date.parse(body.importSince)))
        throw new MailAccountError("Invalid import date.");
      const { error } = await createSupabaseAdmin().rpc(
        "om_extend_mail_history",
        { p_user_id: user.id, p_account_id: id, p_since: body.importSince },
      );
      if (error)
        throw new MailAccountError(
          "Choose an earlier date and retry when the account is idle.",
          409,
        );
      return NextResponse.json({ ok: true });
    }
    // A withdrawal must work even during an active provider request. Leave the
    // worker generation intact so its lease can still be released. Re-enabling
    // requires an idle account and advances the generation below.
    if (body.chatSearchEnabled === false && Object.keys(body).length === 1) {
      const { data, error } = await createSupabaseAdmin().from("email_accounts")
        .update({ chat_search_enabled: false, updated_at: new Date().toISOString() })
        .eq("user_id", user.id).eq("id", id).select("id");
      if (error || !data?.length) throw new MailAccountError("Could not disable chat search.", 409);
      return NextResponse.json({ ok: true });
    }
    const update: Record<string, unknown> = {};
    if ("chatSearchEnabled" in body) {
      if (body.chatSearchEnabled !== true || Object.keys(body).length !== 1)
        throw new MailAccountError("Change chat search separately.");
      if (!account.enabled || account.status !== "connected" || account.transport === "legacy_smtp")
        throw new MailAccountError("Connect and enable a searchable mailbox first.", 409);
      update.chat_search_enabled = true;
    }
    if (body.enabled === false) update.chat_search_enabled = false;
    if ("displayName" in body) {
      if (body.displayName !== null && typeof body.displayName !== "string") throw new MailAccountError("The name must be text.");
      update.display_name = cleanDisplayName(body.displayName);
    }
    for (const [input, column] of Object.entries({ syncActions: "sync_actions", enabled: "enabled", aiEnabled: "ai_enabled", learningSourceEnabled: "learning_source_enabled", notifyNewMail: "notify_new_mail" })) {
      if (!(input in body)) continue;
      if (typeof body[input] !== "boolean") throw new MailAccountError("Account switches must be true or false.");
      update[column] = body[input];
    }
    if ("draftingOverrides" in body) {
      try {
        const overrides = normalizeAccountDraftingOverrides(body.draftingOverrides);
        update.drafting_overrides = overrides === null ? null : { ...account.draftingOverrides, ...overrides };
      }
      catch { throw new MailAccountError("Invalid account drafting settings."); }
    }
    const recentTriageDays = "recentTriageDays" in body ? parseRecentTriageDays(body.recentTriageDays) : undefined;
    if ("recentTriageDays" in body && (recentTriageDays === undefined || body.aiEnabled !== true))
      throw new MailAccountError("Choose how much recent mail to sort when turning on Automatic AI.");
    if (!Object.keys(update).length) throw new MailAccountError("Choose an account setting to update.");
    if (body.enabled === true && account.status !== "connected") throw new MailAccountError("Reconnect this account before enabling it.", 409);
    if (account.lease_until && Date.parse(account.lease_until) > Date.now())
      throw new MailAccountError("Account is busy. Retry shortly.", 409);
    const { data, error } = await createSupabaseAdmin()
      .from("email_accounts")
      .update({
        ...update,
        generation: account.generation + 1,
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", user.id)
      .eq("id", id)
      .eq("generation", account.generation)
      .or(`lease_until.is.null,lease_until.lte.${new Date().toISOString()}`)
      .select("id");
    if (error || !data?.length)
      throw new MailAccountError("Account changed. Reload and retry.", 409);
    // Runs after the update so the request pins the new automation revision.
    if (recentTriageDays) {
      try {
        return NextResponse.json({ ok: true, recentTriage: await requestRecentMailTriage(user.id, id, recentTriageDays) });
      } catch {
        return NextResponse.json({ ok: true, recentTriage: "unavailable" });
      }
    }
    return NextResponse.json({ ok: true });
  },
  {
    mappers: [mailAccountError],
    fallback: { message: "Unable to update email account." },
  },
);

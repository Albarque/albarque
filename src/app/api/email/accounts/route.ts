import { NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { backfillLegacyMailAccounts, listMailAccounts, mailProviderAvailability, mailAccountError, MailAccountError, requireMailAccounts, saveMailAccount, validateMailProvider } from "@/lib/server/mail-accounts";
import { MAIL_PRESETS } from "@/lib/email-accounts";
import { getPrimaryMailAccountId } from "@/lib/server/mail-account-defaults";
import { verifyImapSmtp, MailVerificationError } from "@/lib/server/mail-adapters";
import { parseRecentTriageDays } from "@/lib/server/email-recent-triage";
export const runtime = "nodejs";
export const GET = withRouteAuth(
  async (user) => {
    if (process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL !== "true")
      return NextResponse.json({ enabled: false, accounts: [] });
    await backfillLegacyMailAccounts(user.id);
    const [accounts, primaryAccountId] = await Promise.all([listMailAccounts(user.id), getPrimaryMailAccountId(user.id)]);
    return NextResponse.json({
      enabled: true,
      ...(process.env.ALBARQUE_INDEPENDENT_SMTP === "true" ? { independentSmtp: true } : {}),
      additionalProviders:
        process.env.ALBARQUE_ADDITIONAL_EMAIL_PROVIDERS === "true",
      providers: mailProviderAvailability(),
      accounts,
      primaryAccountId,
    });
  },
  {
    mappers: [mailAccountError],
    fallback: { message: "Unable to load email accounts." },
  },
);
export const POST = withRouteAuth(
  async (user, request) => {
    const body = await request.json();
    for (const key of ["enabled", "aiEnabled"]) if (key in body && typeof body[key] !== "boolean") throw new MailAccountError("Account switches must be true or false.");
    const provider = validateMailProvider(body.provider);
    requireMailAccounts(provider);
    if (provider === "gmail" || provider === "outlook")
      throw new MailAccountError("Use OAuth to connect this provider.");
    const preset = provider === "imap" ? undefined : MAIL_PRESETS[provider];
    const credentials = {
      username: String(body.username || body.email || "").trim(),
      password: ["yahoo", "qq", "163", "126"].includes(provider) ? String(body.password ?? "").replace(/\s/g, "") : String(body.password ?? ""),
      imapHost: String(body.imapHost ?? preset?.imapHost ?? ""),
      imapPort: Number(body.imapPort ?? preset?.imapPort ?? 993),
      smtpHost: String(body.smtpHost ?? preset?.smtpHost ?? ""),
      smtpPort: Number(body.smtpPort ?? preset?.smtpPort ?? 465),
    };
    if (
      !credentials.username ||
      !credentials.password ||
      credentials.password.length > 4096
    )
      throw new MailAccountError("Account credentials are required.");
    try {
      await verifyImapSmtp(credentials);
    } catch (error) {
      throw new MailAccountError(
        "Unable to verify mailbox access. Check the provider password, IMAP/SMTP access, and server settings.",
        400, 120000, error instanceof MailVerificationError ? error.code : "connection",
      );
    }
    const recentTriageDays = parseRecentTriageDays(body.recentTriageDays);
    const importDays = body.importDays === 7 || body.importDays === 14 || body.importDays === 30 ? body.importDays : undefined;
    const id = await saveMailAccount(
      user.id,
      provider,
      String(body.email ?? ""),
      credentials,
      typeof body.accountId === "string" ? body.accountId : undefined,
      { enabled: body.enabled !== false, aiEnabled: body.aiEnabled === true, ...(importDays ? { importDays } : {}), ...(recentTriageDays !== undefined ? { recentTriageDays } : {}) },
    );
    return NextResponse.json({ id });
  },
  {
    mappers: [mailAccountError],
    fallback: { status: 400, message: "Unable to connect this email account." },
  },
);

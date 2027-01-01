"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { useRef, useState } from "react";
import { DEFAULT_RECENT_TRIAGE_DAYS, type RecentTriageDays } from "@/lib/email-recent-triage";
import { useLocale } from "next-intl";
import { MAIL_PRESETS, type MailProvider, type MailProviderAvailability } from "@/lib/email-accounts";
import { mailProviderSetup, mailAvailabilityMessage } from "@/lib/email-provider-setup";

export type MailConnectAccount = { id: string; provider: MailProvider; email: string; enabled?: boolean; capabilities?: { send: boolean } };
/** What a connect form holds and sends. Settings and first-run setup share it. */
export function useMailConnect({ providers, initialProvider = "gmail", account, onConnected, onBusyChange }: {
  providers: Partial<Record<MailProvider, MailProviderAvailability>>;
  initialProvider?: MailProvider;
  account?: MailConnectAccount;
  onConnected: (enabled?: boolean) => Promise<void>;
  onBusyChange?: (busy: boolean) => void;
}) {
  const { mailAccounts: mailApi } = useProductTransport();
  const pending = useRef(false);
  const locale = useLocale();
  const text = (en: string, cn: string, ja: string) => locale === "ja" ? ja : locale === "zh-CN" ? cn : en;
  const [provider, setProvider] = useState(
    account?.provider ?? initialProvider,
  );
  const preset =
    provider === "gmail" || provider === "outlook" || provider === "imap"
      ? undefined
      : MAIL_PRESETS[provider];
  const [email, setEmail] = useState(account?.email ?? "");
  const [password, setPassword] = useState("");
  const [accountEnabled, setAccountEnabled] = useState(true);
  const [aiEnabled, setAiEnabled] = useState(false);
  const [importDays, setImportDays] = useState<7 | 14 | 30>(30);
  const [recentTriageDays, setRecentTriageDays] = useState<RecentTriageDays>(DEFAULT_RECENT_TRIAGE_DAYS);
  // A reconnect starts from the account's stored choice.
  const [outlookReadOnly, setOutlookReadOnly] = useState(account?.capabilities?.send === false);
  const [overrides, setOverrides] = useState({
    username: "",
    imapHost: "",
    smtpHost: "",
    imapPort: 993,
    smtpPort: 465,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const setup = mailProviderSetup(provider, locale);
  const availability = providers[provider];
  const unavailable = mailAvailabilityMessage(availability, locale);
  const oauth = provider === "gmail" || provider === "outlook";
  function oauthHref(withAi: boolean, days?: RecentTriageDays) {
    const oauthProvider = provider === "outlook" ? "outlook" : "gmail";
    const params = new URLSearchParams({ provider: oauthProvider });
    if (account) {
      params.set("accountId", account.id);
    } else {
      params.set("enabled", String(accountEnabled));
      params.set("aiEnabled", String(withAi));
      params.set("importDays", String(importDays));
      if (withAi && days !== undefined) params.set("recentTriageDays", String(days));
    }
    if (oauthProvider === "outlook") params.set("readOnly", String(outlookReadOnly));
    return `/api/email/accounts/oauth/authorize?${params.toString()}`;
  }
  /** Checks the sign-in and saves the account. `days` is how much older mail AI sorts first. */
  async function connect(withAi: boolean, days: RecentTriageDays) {
    if (pending.current || !availability?.available) return;
    pending.current = true;
    setBusy(true);
    onBusyChange?.(true);
    setError("");
    try {
      const response = await mailApi.connect({
          provider,
          email,
          password,
          enabled: accountEnabled,
          aiEnabled: withAi,
          importDays,
          ...(withAi && !account ? { recentTriageDays: days } : {}),
          ...(account ? { accountId: account.id } : {}),
          username: overrides.username.trim() || email.trim(),
          imapHost: overrides.imapHost || preset?.imapHost || "",
          smtpHost: overrides.smtpHost || preset?.smtpHost || "",
          imapPort: overrides.imapPort,
          smtpPort: overrides.smtpPort,
      });
      const code = response.ok ? undefined : response.code;
      if (!response.ok) {
        const messages: Record<string, string> = {
          receiving_auth: text(
            "Your provider rejected receiving access. Check the password and enable IMAP in its settings.",
            "服务商拒绝了收件访问，请检查密码并在邮箱设置中启用 IMAP。", "メールサービスが受信アクセスを拒否しました。パスワードを確認し、サービス側でIMAPを有効にしてください。",
          ),
          sending_auth: text(
            "Receiving access worked, but sending authentication failed. The SMTP server rejected sign-in. If SMTP is already enabled, check the provider password or authorization code and any provider access restrictions.",
            "收件验证成功，但 SMTP 服务器拒绝了发件登录。如果已启用 SMTP，请核对服务商要求的密码或授权码，并检查服务商的访问限制。", "受信には接続できましたが、SMTPサーバーが認証を拒否しました。SMTPが有効な場合は、パスワードや認証コード、アクセス制限をご確認ください。",
          ),
          sending_temporary: text(
            "Receiving access worked, but the SMTP server temporarily rejected sending verification. Wait before retrying and check for provider security notices. This does not mean SMTP is disabled or the password is incorrect.",
            "收件验证成功，但 SMTP 服务器暂时拒绝了发件验证。请稍后重试，并检查邮箱服务商的安全通知；这不代表 SMTP 未开启或密码错误。", "受信には接続できましたが、SMTPサーバーが送信の確認を一時的に拒否しました。時間をおいて再試行し、メールサービスからのセキュリティ通知をご確認ください。",
          ),
        };
        throw new Error(
          messages[code ?? ""] ??
            text(
              "Could not verify the mailbox. Check your provider's required password, external access, and advanced server settings, then retry.",
              "无法验证邮箱，请检查服务商要求的密码、外部访问权限和高级服务器设置，然后重试。", "メールボックスを確認できませんでした。メールサービス側で指定されたパスワード、外部アクセス、サーバーの詳細設定を確認して再試行してください。",
            ),
        );
      }
      setPassword("");
      await onConnected(account ? account.enabled !== false : accountEnabled);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : text("Connection failed. Please retry.", "连接失败，请重试。", "接続できませんでした。再試行してください。"),
      );
    } finally {
      pending.current = false;
      setBusy(false);
      onBusyChange?.(false);
    }
  }
  function changeProvider(next: MailProvider) {
    setProvider(next);
    setPassword("");
    setError("");
    setOverrides({
      username: "",
      imapHost: "",
      smtpHost: "",
      imapPort: 993,
      smtpPort: 465,
    });
  }
  return {
    provider, changeProvider, preset, setup, availability, unavailable, oauth, oauthHref, connect, busy, error,
    email, setEmail, password, setPassword, accountEnabled, setAccountEnabled, aiEnabled, setAiEnabled,
    importDays, setImportDays, recentTriageDays, setRecentTriageDays, outlookReadOnly, setOutlookReadOnly, overrides, setOverrides,
  };
}

"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { useState, useRef, useId } from "react";
import { MailboxHelp } from "./AccountHelp";
import { RecentTriageChoice } from "./RecentTriageChoice";
import { DEFAULT_RECENT_TRIAGE_DAYS, type RecentTriageDays } from "@/lib/manual-email-recent-triage";
import { useLocale } from "next-intl";
import type { AiCapabilities } from "@/lib/ai-capabilities";
import { MAIL_PRESETS, MAIL_PROVIDERS, type MailProvider, type MailProviderAvailability } from "@/lib/email-accounts";
import { mailProviderSetup, mailAvailabilityMessage } from "@/lib/email-provider-setup";
type Props = {
  additional: boolean;
  providers: Partial<Record<MailProvider, MailProviderAvailability>>;
  initialProvider?: MailProvider;
  account?: { id: string; provider: MailProvider; email: string; enabled?: boolean; capabilities?: { send: boolean } };
  onConnected: (enabled?: boolean) => Promise<void>;
  onBusyChange?: (busy: boolean) => void;
  inAddAccountDialog?: boolean;
  /** Inline setup can offer an AI-first action when AI is permitted. */
  ai?: AiCapabilities;
};
/** Days of older mail the main first-connect action sorts. */
export const FIRST_SORT_DAYS = 7 satisfies RecentTriageDays;
export function MailAccountConnectForm({
  additional,
  providers,
  initialProvider = "gmail",
  account,
  onConnected,
  onBusyChange,
  inAddAccountDialog = false,
  ai,
}: Props) {
  const { mailAccounts: mailApi } = useProductTransport();
  const pending = useRef(false);
  const helpId = useId();
  const locale = useLocale();
  const aiHintId = useId();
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
  const sortChoice = !inAddAccountDialog && !account && ai?.permitted === true;
  const submitMode = useRef<"sort" | "connect">("sort");
  const [error, setError] = useState("");
  const setup = mailProviderSetup(provider, locale);
  const availability = providers[provider];
  const unavailable = mailAvailabilityMessage(availability, locale);
  const oauth = provider === "gmail" || provider === "outlook";
  const fields = [
    [
      "username",
      text("Login name (defaults to email)", "登录名（默认使用邮箱地址）", "ログイン名（既定はメールアドレス）"),
    ],
    ["imapHost", text("IMAP server", "IMAP 服务器", "IMAPサーバー")],
    ["smtpHost", text("SMTP server", "SMTP 服务器", "SMTPサーバー")],
  ] as const;
  const sortLabel = text("Sort my last 7 days", "整理最近 7 天的邮件", "過去7日分を整理する");
  const justConnectLabel = text("Just connect", "仅连接", "接続だけする");
  const checkingLabel = text("Checking receiving and sending access…", "正在验证收件和发件权限…", "受信と送信の接続を確認中…");
  const sortHint = (name: string) => text(
    `Both sign in with ${name}. Sorting reads your last 7 days of mail with AI and puts what needs you on Today. Just connect syncs mail without AI; you can turn it on later.`,
    `两种方式都会通过 ${name} 登录。整理会用 AI 阅读最近 7 天的邮件，并把需要你处理的事项放到“今天”。仅连接只同步邮件，不使用 AI，之后可以再开启。`,
    `どちらも${name}でログインします。整理を選ぶと、AIが過去7日分のメールを読み、対応が必要なものを「今日」に表示します。接続だけの場合はAIを使わずに同期し、後から有効にできます。`,
  );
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
  async function connect(event: React.FormEvent) {
    event.preventDefault();
    if (pending.current || !availability?.available) return;
    pending.current = true;
    setBusy(true);
    onBusyChange?.(true);
    setError("");
    const sorting = sortChoice && submitMode.current === "sort";
    const withAi = sortChoice ? sorting : aiEnabled;
    const triageDays = sortChoice ? FIRST_SORT_DAYS : recentTriageDays;
    try {
      const response = await mailApi.connect({
          provider,
          email,
          password,
          enabled: accountEnabled,
          aiEnabled: withAi,
          importDays,
          ...(withAi && !account ? { recentTriageDays: triageDays } : {}),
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
  const importLabel = inAddAccountDialog
    ? text("Import mail from", "导入邮件范围", "メールの取り込み期間")
    : text("Initial import window", "首次导入范围", "初回インポート期間");
  const providerField = (
    <label>
      {text("Provider", "服务商", "メールサービス")}
      <select
        name="provider"
        aria-label={text("Provider", "服务商", "メールサービス")}
        value={provider}
        disabled={busy || Boolean(account)}
        onChange={(event) => {
          const next = event.target.value as MailProvider;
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
        }}
      >
        {MAIL_PROVIDERS.filter(
          (value) => additional || value === "gmail",
        ).map((value) => (
          <option key={value} value={value}>
            {mailProviderSetup(value, locale).name}
          </option>
        ))}
      </select>
    </label>
  );
  const importField = (
    <label>
      {importLabel}
      <select
        name="importDays"
        value={importDays}
        disabled={busy}
        onChange={(event) => setImportDays(Number(event.target.value) as 7 | 14 | 30)}
      >
        <option value={7}>{inAddAccountDialog ? text("Last 7 days", "最近 7 天", "過去 7 日間") : text("Last 7 days (work-safe)", "最近 7 天（工作安全）", "過去 7 日間（仕事向け）")}</option>
        <option value={14}>{text("Last 14 days", "最近 14 天", "過去 14 日間")}</option>
        <option value={30}>{text("Last 30 days", "最近 30 天", "過去 30 日間")}</option>
      </select>
    </label>
  );
  const enabledField = (
    <div className="om-mail-connect-enabled">
      <label>
        <input type="checkbox" checked={accountEnabled} disabled={busy} onChange={event => setAccountEnabled(event.target.checked)} />
        {text("Account enabled", "启用邮箱", "アカウントを有効にする")}
      </label>
      <MailboxHelp topic="availability" />
    </div>
  );
  const oauthLabel = provider === "gmail"
    ? text("Continue with Google", "使用 Google 继续", "Googleで続ける")
    : text("Continue with Microsoft", "使用 Microsoft 继续", "Microsoftで続ける");
  const oauthAction = availability?.available ? (
    <a className="om-button om-button-primary" href={oauthHref(aiEnabled, aiEnabled ? recentTriageDays : undefined)}>
      {oauthLabel}
    </a>
  ) : (
    <button type="button" className="om-button om-button-primary" disabled>{oauthLabel}</button>
  );
  const passwordAction = (
    <button className="om-button om-button-primary" disabled={busy || !availability?.available}>
      {busy ? checkingLabel : text("Verify and connect", "验证并连接", "確認して接続")}
    </button>
  );
  const verifyHint = (
    <p className="om-hint">
      {text("Checks sign-in only. No test email is sent.", "仅验证登录，不发送测试邮件。", "ログイン情報のみを確認します。テストメールは送信しません。")}
    </p>
  );
  return (
    <form
      onSubmit={connect}
      className="om-object-form om-mail-connect-form"
      aria-busy={busy}
    >
      {inAddAccountDialog ? (
        <>
          <div className="om-mail-connect-fields">
            {providerField}
            {importField}
          </div>
          <div className="om-mail-connect-ai" data-enabled={aiEnabled}>
            <label className="om-mail-connect-ai-check">
              <input type="checkbox" checked={aiEnabled} disabled={busy} aria-describedby={aiHintId} onChange={event => setAiEnabled(event.target.checked)} />
              <span>{text("Automatic AI assistance", "自动 AI 辅助", "AIによる自動支援")}</span>
            </label>
            <p id={aiHintId} className="om-hint">
              {text(
                "Use AI to sort incoming mail and surface what needs your attention in Today.",
                "使用 AI 整理收到的邮件，并在「今天」显示需要你处理的事项。",
                "AIが受信メールを整理し、対応が必要なものを「今日」に表示します。",
              )}
            </p>
            {aiEnabled ? (
              <label className="om-mail-connect-lookback">
                {text("Sort existing mail", "整理已有邮件", "既存メールの整理")}
                <select name="recentTriageDays" value={recentTriageDays} disabled={busy} onChange={event => setRecentTriageDays(Number(event.target.value) as RecentTriageDays)}>
                  <option value={7}>{text("Last 7 days", "最近 7 天", "過去 7 日間")}</option>
                  <option value={0}>{text("New mail only", "仅整理新邮件", "新着メールのみ")}</option>
                </select>
              </label>
            ) : null}
          </div>
          <details className="om-mail-connect-settings">
            <summary>{text("Connection settings", "连接设置", "接続設定")}</summary>
            {enabledField}
            <p className="om-hint">
              {text("Automatic archiving is off when you connect.", "连接时默认关闭自动归档。", "接続時は自動アーカイブがオフです。")}
            </p>
          </details>
        </>
      ) : !account ? <fieldset className="om-account-setup-options"><legend>{text("Account preferences", "邮箱偏好", "アカウント設定")}</legend>
        {enabledField}
        {sortChoice ? null : <>
        <div><label><input type="checkbox" checked={aiEnabled} onChange={event => setAiEnabled(event.target.checked)} />{text("Automatic AI assistance", "自动 AI 辅助", "AIによる自動支援")}</label><MailboxHelp topic="automaticAi" /></div>
        {aiEnabled ? <RecentTriageChoice value={recentTriageDays} onChange={setRecentTriageDays} disabled={busy} /> : null}
        </>}
        {importField}
        <p className="om-hint">
          {text(
            "New accounts start read-only toward your mailbox (no automatic archiving or cross-user learning).",
            "新连接的邮箱默认对原邮箱只读（不会自动归档或用于跨用户学习）。",
            "新しく接続したアカウントは元のメールボックスに対して読み取り専用で開始します（自動アーカイブや他ユーザー学習は行いません）。",
          )}
        </p>
      </fieldset> : null}
      {!inAddAccountDialog ? providerField : null}
      {unavailable ? (
        <p role="status" className="om-hint">
          {unavailable}
        </p>
      ) : null}
      {oauth ? (
        <>
          {!inAddAccountDialog ? <p className="om-hint">
            {text(
              "Sign in with your provider and approve mailbox access. No app password is needed.",
              "使用服务商账号登录并授权邮箱访问，无需应用密码。", "メールサービスにログインし、メールボックスへのアクセスを許可してください。アプリパスワードは不要です。",
            )}
          </p> : null}
          {provider === "outlook" && availability?.available ? (
            <label style={{ display: "flex", alignItems: "center", gap: "0.4rem", marginBottom: "0.5rem" }}>
              <input type="checkbox" checked={outlookReadOnly} onChange={(event) => setOutlookReadOnly(event.target.checked)} />
              <span>{text("Read-only access (Mail.Read only, no sending)", "仅只读权限（仅 Mail.Read，不申请发信）", "読み取り専用アクセス（Mail.Read のみ、送信なし）")}</span>
            </label>
          ) : null}
          {availability?.available && sortChoice ? (
            <div className="om-mail-connect-actions">
              <a className="om-button om-button-primary" href={oauthHref(true, FIRST_SORT_DAYS)}>{sortLabel}</a>
              <a className="om-button om-button-secondary" href={oauthHref(false)}>{justConnectLabel}</a>
              <p className="om-hint">{sortHint(provider === "gmail" ? "Google" : "Microsoft")}</p>
            </div>
          ) : !inAddAccountDialog ? oauthAction : null}
          {provider === "outlook" ? (
            <p className="om-hint">
              {text(
                "Work or school accounts may require approval from your organization.",
                "工作或学校账号可能需要所在组织批准。", "職場や学校のアカウントでは、所属組織の承認が必要な場合があります。",
              )}
            </p>
          ) : null}
        </>
      ) : (
        <>
          {setup.credentialIntro ? <p className="om-hint">{setup.credentialIntro}</p> : null}
          <ol className="om-hint">
            {setup.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          {setup.helpUrl ? (
            <a href={setup.helpUrl} target="_blank" rel="noopener noreferrer">
              {setup.helpLabel ?? text(
                `Open ${setup.name} setup help`,
                `打开 ${setup.name} 设置帮助`, `${setup.name}の設定ガイドを開く`,
              )}
            </a>
          ) : null}
          {setup.helpHint ? <p className="om-hint">{setup.helpHint}</p> : null}
          <label>
            {text("Email address", "邮箱地址", "メールアドレス")}
            <input
              type="email"
              autoComplete="email"
              required
              readOnly={Boolean(account)}
              disabled={busy}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <label>
            {setup.credentialLabel}
            <input
              type="password"
              autoComplete="new-password"
              required
              disabled={busy}
              value={password}
              aria-describedby={helpId}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          <p id={helpId} className="om-hint">
            {setup.credentialHelp}
          </p>
          <details key={provider} open={provider === "imap"}>
            <summary>{text("Advanced settings", "高级设置", "詳細設定")}</summary>
            {fields.map(([key, label]) => (
              <label key={key}>
                {label}
                <input
                  type="text"
                  disabled={busy}
                  autoComplete="off"
                  required={provider === "imap" && key !== "username"}
                  value={
                    overrides[key] ||
                    (key === "username" ? "" : (preset?.[key] ?? ""))
                  }
                  placeholder={key === "username" ? email : undefined}
                  onChange={(event) =>
                    setOverrides((current) => ({
                      ...current,
                      [key]: event.target.value,
                    }))
                  }
                />
              </label>
            ))}
            <label>
              {text("IMAP TLS port", "IMAP 加密端口", "IMAPのTLSポート")}
              <select
                aria-label={text("IMAP TLS port", "IMAP 加密端口", "IMAPのTLSポート")}
                disabled={busy}
                value={overrides.imapPort}
                onChange={(event) =>
                  setOverrides((current) => ({
                    ...current,
                    imapPort: Number(event.target.value),
                  }))
                }
              >
                <option value={993}>993 TLS</option>
                <option value={143}>143 STARTTLS</option>
              </select>
            </label>
            <label>
              {text("SMTP TLS port", "SMTP 加密端口", "SMTPのTLSポート")}
              <select
                aria-label={text("SMTP TLS port", "SMTP 加密端口", "SMTPのTLSポート")}
                disabled={busy}
                value={overrides.smtpPort}
                onChange={(event) =>
                  setOverrides((current) => ({
                    ...current,
                    smtpPort: Number(event.target.value),
                  }))
                }
              >
                <option value={465}>465 TLS</option>
                <option value={587}>587 STARTTLS</option>
              </select>
            </label>
          </details>
          {sortChoice ? (
            <div className="om-mail-connect-actions">
              <button className="om-button om-button-primary" disabled={busy || !availability?.available} onClick={() => { submitMode.current = "sort"; }}>
                {busy ? checkingLabel : sortLabel}
              </button>
              <button className="om-button om-button-secondary" disabled={busy || !availability?.available} onClick={() => { submitMode.current = "connect"; }}>
                {justConnectLabel}
              </button>
              <p className="om-hint">{text("Both check your sign-in first.", "两种方式都会先验证登录。", "どちらも先にログイン情報を確認します。")}</p>
            </div>
          ) : !inAddAccountDialog ? passwordAction : null}
          {!inAddAccountDialog ? verifyHint : null}
        </>
      )}
      {error ? <p role="alert">{error}</p> : null}
      {inAddAccountDialog ? (
        <div className="om-mail-connect-footer">
          {oauth ? (
            <p className="om-hint">
              {text("Review mailbox access when you sign in.", "登录时请确认邮箱访问权限。", "ログイン時にメールボックスへのアクセス権を確認してください。")}
            </p>
          ) : verifyHint}
          {oauth ? oauthAction : passwordAction}
        </div>
      ) : null}
    </form>
  );
}

"use client";
import { useRef, useId } from "react";
import { MailboxHelp } from "./AccountHelp";
import { RecentTriageChoice } from "./RecentTriageChoice";
import type { RecentTriageDays } from "@/lib/email-recent-triage";
import { useLocale } from "next-intl";
import type { AiCapabilities } from "@/lib/ai-capabilities";
import { MAIL_PROVIDERS, type MailProvider, type MailProviderAvailability } from "@/lib/email-accounts";
import { mailProviderSetup } from "@/lib/email-provider-setup";
import { useMailConnect, type MailConnectAccount } from "./use-mail-connect";
type Props = {
  additional: boolean;
  providers: Partial<Record<MailProvider, MailProviderAvailability>>;
  initialProvider?: MailProvider;
  account?: MailConnectAccount;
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
  const helpId = useId();
  const locale = useLocale();
  const aiHintId = useId();
  const text = (en: string, cn: string, ja: string) => locale === "ja" ? ja : locale === "zh-CN" ? cn : en;
  const {
    provider, changeProvider, preset, setup, availability, unavailable, oauth, oauthHref, connect, busy, error,
    email, setEmail, password, setPassword, accountEnabled, setAccountEnabled, aiEnabled, setAiEnabled,
    importDays, setImportDays, recentTriageDays, setRecentTriageDays, outlookReadOnly, setOutlookReadOnly, overrides, setOverrides,
  } = useMailConnect({ providers, initialProvider, account, onConnected, onBusyChange });
  const sortChoice = !inAddAccountDialog && !account && ai?.permitted === true;
  const submitMode = useRef<"sort" | "connect">("sort");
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
    `Both sign in with ${name}. Sorting reads your last 7 days of mail and new mail with AI and puts what needs you on Today. Just connect syncs mail without AI; you can turn it on later.`,
    `两种方式都会通过 ${name} 登录。整理会用 AI 阅读最近 7 天的邮件和新邮件，并把需要你处理的事项放到“今天”。仅连接只同步邮件，不使用 AI，之后可以再开启。`,
    `どちらも${name}でログインします。整理を選ぶと、AIが過去7日分のメールと新着メールを読み、対応が必要なものを「今日」に表示します。接続だけの場合はAIを使わずに同期し、後から有効にできます。`,
  );
  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (sortChoice) void connect(submitMode.current === "sort", FIRST_SORT_DAYS);
    else void connect(aiEnabled, recentTriageDays);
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
        onChange={(event) => changeProvider(event.target.value as MailProvider)}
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
      onSubmit={submit}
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
          <details key={provider} open={provider === "imap"} onInvalidCapture={event => { event.currentTarget.open = true; }}>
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
              <p className="om-hint">{text(
                "Both check your sign-in first. Sorting uses AI on your last 7 days of mail and on new mail.",
                "两种方式都会先验证登录。整理会用 AI 处理最近 7 天的邮件和新邮件。",
                "どちらも先にログイン情報を確認します。整理を選ぶと、AIが過去7日分のメールと新着メールを整理します。",
              )}</p>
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

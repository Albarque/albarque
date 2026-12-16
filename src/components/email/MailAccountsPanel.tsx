"use client";
import { navigateClient } from "@/lib/client-navigation";
import type { Outcome } from "@/lib/api/outcome";
import { useProductTransport } from "@/lib/product-transport/context";
import { startBackoffPolling } from "@/lib/visible-polling";
import Link from "next/link";
import type { Route } from "next";
import { useState, useEffect, useRef, type ReactNode } from "react";
import "./mail-accounts.css";
import { ChevronDown } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type { MailProvider } from "@/lib/email-accounts";
import { mailProviderSetup, mailAvailabilityMessage } from "@/lib/email-provider-setup";
import { AccountActionsMenu } from "./AccountActionsMenu";
import { OutgoingMailSettingsPanel } from "./OutgoingMailSettingsPanel";
import { MailboxHelp } from "./AccountHelp";
import { AccountAutomaticAi } from "./AccountAutomaticAi";
import { MailOAuthAddressForm } from "./MailOAuthAddressForm";
import { MailAccountConnectDialog } from "./MailAccountConnectDialog";
import { MailAccountConnectForm } from "./MailAccountConnectForm";
import { useMailAccounts } from "./use-mail-accounts";
import { useAiCapabilities } from "@/components/manager-workspace/AiFeatureNotice";
import { mailAccountFailureReason, mailAccountHealth, mailAccountHealthLabel, mailStatusDate, mailSyncFailureReasonText } from "@/lib/mail-account-health";
/** Reads AI capabilities only while a connect form is open, so the closed panel makes no extra request. */
function WithAiCapabilities({ children }: { children: (ai: ReturnType<typeof useAiCapabilities>) => ReactNode }) {
  return <>{children(useAiCapabilities())}</>;
}
export function MailAccountsPanel({
  initiallyAdding = false,
  initialProvider = "gmail",
  accountState,
}: {
  initiallyAdding?: boolean;
  initialProvider?: MailProvider;
  accountState?: Omit<ReturnType<typeof useMailAccounts>, "independentSmtp"> & { independentSmtp?: boolean };
} = {}) {
  const { mailAccounts: mailApi } = useProductTransport();
  const locale = useLocale();
  const tPanel = useTranslations("mailAccountsPanel");
  const zh = locale === "zh-CN";
  const healthLanguage = locale === "ja" ? "ja" : zh;
  const ownAccountState = useMailAccounts(!accountState);
  const { providers, accounts, primaryAccountId, enabled, additional, independentSmtp, error, refresh } =
    accountState ?? ownAccountState;
  const [pendingActions, setPendingActions] = useState<Record<string, boolean>>(
    {},
  );
  const [historyDates, setHistoryDates] = useState<Record<string, string>>({});
  const [adding, setAdding] = useState(initiallyAdding);
  const [addingInDialog, setAddingInDialog] = useState(false);
  const addAccountButton = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const operationPending = useRef(false);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [reconnecting, setReconnecting] = useState<
    (typeof accounts)[number] | undefined
  >();
  const text = (en: string, cn: string, ja: string) => locale === "ja" ? ja : zh ? cn : en;
  // Microsoft has no per-app revocation Albarque can call, so the person removes consent themselves.
  const outlookConsentNote = (provider: MailProvider) => provider === "outlook" ? `\n\n${tPanel("outlookConsent")}` : "";
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const update = () => { if (document.visibilityState === "visible") void refresh(controller.signal); };
    const stopPolling = startBackoffPolling(15000, update);
    document.addEventListener("visibilitychange", update);
    return () => { controller.abort(); stopPolling(); document.removeEventListener("visibilitychange", update); };
  }, [enabled, refresh]);
  const [addressState, setAddressState] = useState<"checking" | "none" | "pending">("checking");
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void mailApi.oauthAddress.status(controller.signal)
      .then(response => {
        if (!response.ok) throw new Error();
        if (!controller.signal.aborted) setAddressState(response.value.pending ? "pending" : "none");
      }).catch(() => {
        if (!controller.signal.aborted) setAddressState("none");
      });
    return () => controller.abort();
  }, [enabled, mailApi]);
  async function mutate(run: () => Promise<Outcome<unknown>>, kind?: "sync") {
    if (operationPending.current) return false;
    operationPending.current = true;
    setBusy(true);
    setNotice("");
    try {
      const response = await run();
      if (!response.ok)
        throw new Error(
          text("Account operation failed. Refresh the status and check the recovery action below.", "邮箱操作未完成，请刷新状态并查看下方的恢复操作。", "アカウント操作に失敗しました。状態を更新し、下に表示される復旧手順をご確認ください。"),
        );
      if (response.value && typeof response.value === "object" && "googleRevocationUnconfirmed" in response.value && response.value.googleRevocationUnconfirmed) {
        setNotice(text("Disconnected on this device. Google revocation could not be confirmed. Remove Albarque in your Google Account connections.", "已在本设备断开。未能确认 Google 已撤销授权，请在 Google 账号的关联应用中移除 Albarque。", "この端末で接続を解除しました。Google 側の権限取り消しを確認できませんでした。Google アカウントの接続から Albarque を削除してください。"));
      } else setNotice(kind === "sync"
        ? text("Sync batch completed. Larger mailboxes may need more batches; refresh to see the latest status.", "本批邮件同步完成，较大的邮箱可能仍需继续同步；可刷新查看最新状态。", "今回の同期が完了しました。メールが多い場合は同期が続くことがあります。最新の状態を確認するには画面を更新してください。")
        : text("Saved.", "已保存。", "保存しました。"));
      await refresh();
      return true;
    } catch (e) {
      setNotice(
        e instanceof Error
          ? e.message
          : text("Unable to connect.", "无法连接。", "接続できませんでした。"),
      );
      await refresh();
      return false;
    } finally {
      operationPending.current = false;
      setBusy(false);
    }
  }
  async function syncAccount(id: string) {
    if (operationPending.current) return;
    setSyncingId(id);
    try { await mutate(() => mailApi.sync(id), "sync"); }
    finally { setSyncingId(null); }
  }
  if (!enabled)
    return error ? (
      <p role="status">
        {text("Email accounts could not be loaded.", "无法加载邮箱账户。", "メールアカウントを読み込めませんでした。")}
      </p>
    ) : null;
  const ConnectionForm = reconnecting || !addingInDialog ? MailAccountConnectForm : MailAccountConnectDialog;
  return (
    <div className="om-email-connector-sections">
    <section
      className="om-card om-mail-accounts"
      aria-label={text("Email accounts", "邮箱账户", "メールアカウント")}
    >
      <div className="om-settings-card-head">
        <h3>{text("Email accounts", "邮箱账户", "メールアカウント")}</h3>
        <button
          className="om-button om-button-secondary"
          ref={addAccountButton}
          onClick={() => {
            setReconnecting(undefined);
            setAdding(true);
            setAddingInDialog(true);
          }}
          disabled={addressState !== "none"}
          aria-haspopup="dialog"
        >
          {text("Add account", "添加邮箱", "アカウントを追加")}
        </button>
      </div>
      <div className="om-mail-accounts-intro">
        <p className="om-hint">{text(
          "Connect an account to import its latest 30 days of mail. Saved mail stays after disconnecting.",
          "连接邮箱后会导入最近 30 天的邮件。断开连接后仍保留已保存的邮件。",
          "接続すると直近30日分のメールを取り込みます。接続解除後も保存済みメールは残ります。",
        )}</p>
        <button type="button" className="om-button om-button-quiet" disabled={busy} onClick={() => void refresh()}>
          {text("Refresh account status", "刷新邮箱状态", "アカウントの状態を更新")}
        </button>
      </div>
      {error ? <p role="status">{text("Could not refresh account status. Previously loaded information may be out of date.", "邮箱状态刷新失败，当前显示的信息可能已过期。", "状態を更新できませんでした。表示されている情報が古い可能性があります。")}</p> : null}
      {addressState === "pending" ? (
        <MailOAuthAddressForm
          onConnected={() => {
            setAddressState("none");
            void refresh();
            navigateClient("/settings/email?mail_oauth=connected", { replace: true, preserveState: true });
          }}
          onCancelled={() => {
            setAddressState("none");
            navigateClient("/settings/email", { replace: true, preserveState: true });
          }}
        />
      ) : null}
      {accounts.map((account) => (
        <article className="om-mail-account-row" key={account.id}>
          <details className="om-account-details">
            <summary className="om-account-summary">
              <span className="om-account-summary-content">
                <strong>{account.email}</strong>
                <span className="om-badge">{mailProviderSetup(account.provider, locale).name}</span>
                {primaryAccountId === account.id && <span className="om-badge">{text("Primary", "主邮箱", "既定")}</span>}
                {account.enabled !== false && account.aiEnabled === false && <span className="om-account-state">{text("Automatic AI off", "自动 AI 已关闭", "AI自動支援はオフ")}</span>}
                <span className="om-account-sync-status" role="status">{syncingId === account.id ? text("Syncing mail…", "正在同步邮件…", "メールを同期中…") : mailAccountHealthLabel(mailAccountHealth(account), healthLanguage)}</span>
                {syncingId !== account.id && mailAccountFailureReason(account) ? <span className="om-account-sync-reason">{mailSyncFailureReasonText(mailAccountFailureReason(account)!, healthLanguage)}</span> : null}
              </span>
              <span className="om-account-summary-affordance">
                {text("Details", "详情", "詳細")}
                <ChevronDown size={16} aria-hidden="true" />
              </span>
            </summary>
            <div className="om-account-expanded">
              <div className="om-account-health">
                <h4>{text("Sync and import", "同步与导入", "同期と取り込み")}</h4>
                <dl>
                  <div><dt>{text("Last successful sync", "最近成功同步", "前回の同期成功")}</dt><dd>{mailStatusDate(account.last_sync_at, healthLanguage)}</dd></div>
                  <div><dt>{text("Import from", "邮件导入起点", "取り込み開始日")}</dt><dd>{mailStatusDate(account.import_since, healthLanguage)}</dd></div>
                  {mailAccountHealth(account) === "retry_wait" ? <div><dt>{text("Retry after", "可重试时间", "再試行可能な時刻")}</dt><dd>{mailStatusDate(account.retry_at, healthLanguage)}</dd></div> : null}
                </dl>
              </div>
              <details className="om-account-history">
                <summary className="om-account-history-summary">{text("Import older history", "导入历史邮件", "過去のメールを取り込む")}</summary>
                <p className="om-hint">{text("Sync runs in batches. The import start date is a requested range, not proof that all historical mail has been imported.", "邮件分批同步，导入起点表示请求的范围，不代表该范围内的历史邮件已全部导入。", "メールは数回に分けて同期します。取り込み開始日は指定した範囲を示します。その範囲のメールがすべて取り込まれたかどうかは、同期の状態をご確認ください。")}</p>
                <label>
                  {text("Import older mail from", "导入更早邮件，开始日期", "取り込みの開始日")}
                  <input
                    className="om-input"
                    type="date"
                    value={historyDates[account.id] ?? ""}
                    max={account.import_since.slice(0, 10)}
                    onChange={(event) =>
                      setHistoryDates((current) => ({
                        ...current,
                        [account.id]: event.target.value,
                      }))
                    }
                  />
                </label>
                <button
                  className="om-button om-button-secondary"
                  disabled={busy || account.enabled === false || !historyDates[account.id]}
                  onClick={() =>
                    void mutate(() => mailApi.update(account.id, {
                      importSince: historyDates[account.id] + "T00:00:00Z",
                    }))
                  }
                >
                  {text("Import older history", "导入历史邮件", "過去のメールを取り込む")}
                </button>
              </details>
              <div className="om-account-preferences">
                <h4>{text("Account preferences", "邮箱偏好设置", "アカウント設定")}</h4>
                {account.capabilities?.send === false ? <p className="om-hint">{tPanel("readOnly")}</p> : null}
                <p className="om-hint">{text("When viewing several accounts, new mail uses the primary account by default. Replies use the receiving account.", "查看多个邮箱时，新邮件默认使用主邮箱发送。回复使用原收件邮箱。", "複数のアカウントを表示中は、新規メールの送信元に既定のアカウントを使います。返信は受信したアカウントから送信します。")}</p>
                <button type="button" className="om-button om-button-secondary" disabled={busy || primaryAccountId === account.id || account.status !== "connected" || account.enabled === false}
                  aria-label={text(`Make ${account.email} primary`, `设 ${account.email} 为主邮箱`, `${account.email} を既定にする`)}
                  onClick={() => void mutate(() => mailApi.setPrimary(account.id))}>
                  {primaryAccountId === account.id ? text("Primary account", "主邮箱", "既定のアカウント") : text("Make primary", "设为主邮箱", "既定にする")}
                </button>
                <div className="om-account-switch"><label className="om-mailbox-action-toggle"><input type="checkbox" checked={account.enabled !== false} disabled={busy || account.status !== "connected"} onChange={event => void mutate(() => mailApi.update(account.id, { enabled: event.target.checked }))} />{text("Account enabled", "启用邮箱", "アカウントを有効にする")}</label><MailboxHelp topic="availability" /></div>
                <AccountAutomaticAi account={account} busy={busy} mutate={run => mutate(run)} />
                {account.transport !== "legacy_smtp" && <div>
                  <label className="om-mailbox-action-toggle">
                    <input type="checkbox" checked={account.chatSearchEnabled === true}
                      disabled={busy || (!account.chatSearchEnabled && (account.enabled === false || account.status !== "connected"))}
                      aria-describedby={`chat-search-${account.id}`}
                      onChange={event => {
                        const chatSearchEnabled = event.target.checked;
                        void mutate(() => mailApi.update(account.id, { chatSearchEnabled }));
                      }} />
                    {text("Let Alba search this mailbox in chat", "允许 Alba 在聊天中搜索此邮箱", "チャットで Alba にこのメールボックスの検索を許可")}
                  </label>
                  <p className="om-hint" id={`chat-search-${account.id}`}>{text(
                    "Alba can send words from your question to this mail provider and share matching excerpts with your selected model. Search does not import messages.",
                    "Alba 可将问题中的关键词发送给此邮箱服务商，并将匹配的邮件摘录提供给所选模型。搜索不会导入邮件。",
                    "質問中の語句をメール事業者に送り、一致したメールの抜粋を選択中のモデルと共有できます。検索でメールは取り込まれません。"
                  )}</p>
                </div>}
                <div className="om-account-switch"><label className="om-mailbox-action-toggle">
                  <input
                    type="checkbox"
                    checked={pendingActions[account.id] ?? account.sync_actions}
                    disabled={busy || account.status !== "connected"}
                    onChange={(event) => {
                      const enabled = event.target.checked;
                      setPendingActions((current) => ({
                        ...current,
                        [account.id]: enabled,
                      }));
                      void mutate(() => mailApi.update(account.id, {
                        syncActions: enabled,
                      })).finally(() =>
                        setPendingActions((current) => {
                          const next = { ...current };
                          delete next[account.id];
                          return next;
                        }),
                      );
                    }}
                  />
                  {account.transport === "graph" ? tPanel("outlookSyncActions") : text(
                    "Sync read/unread, archive and trash actions to this mailbox",
                    "将已读、未读、归档及移至垃圾箱操作同步到此邮箱", "既読・未読、アーカイブ、ゴミ箱の操作をこのメールボックスに同期する",
                  )}
                </label><MailboxHelp topic="sync" /></div>
                <div className="om-account-switch"><label className="om-mailbox-action-toggle">
                  <input type="checkbox" checked={account.notifyNewMail !== false} disabled={busy || account.status !== "connected"}
                    onChange={event => void mutate(() => mailApi.update(account.id, { notifyNewMail: event.target.checked }))} />
                  {text("Notify me about new mail", "有新邮件时通知我", "新着メールを通知する")}
                </label></div>
                <form className="om-account-display-name" onSubmit={event => {
                  event.preventDefault();
                  const value = String(new FormData(event.currentTarget).get("displayName") ?? "").trim();
                  if (value === (account.displayName ?? "")) return;
                  void mutate(() => mailApi.update(account.id, { displayName: value || null }));
                }}>
                  <label>
                    <span>{text("Name on sent mail", "发件人名称", "送信者名")}</span>
                    <input name="displayName" type="text" maxLength={120} defaultValue={account.displayName ?? ""} key={account.displayName ?? ""}
                      placeholder={text("Your name", "你的名字", "あなたの名前")} disabled={busy} />
                  </label>
                  <button type="submit" className="om-button om-button-secondary" disabled={busy}>{text("Save", "保存", "保存")}</button>
                </form>
                <Link href={`/settings/email/drafting?account=${account.id}` as Route}>{text("Learning and drafting settings", "学习及草稿设置", "学習と下書きの設定")}</Link>
              </div>
            </div>
          </details>
          {account.provider === "gmail" && account.status === "disconnected" ? <p className="om-hint"><a href="https://myaccount.google.com/connections" target="_blank" rel="noopener noreferrer">{text("Review access in your Google Account", "在 Google 账号中检查授权", "Google アカウントの接続を確認")}</a></p> : null}
          {account.provider === "outlook" && account.status === "disconnected" ? <p className="om-hint">{tPanel("outlookConsent")}</p> : null}
          <div className="om-account-quick-action">
            {account.enabled === false ? <button type="button" className="om-button om-button-secondary" disabled={busy} onClick={() => void mutate(() => mailApi.update(account.id, { enabled: true }))}>{text("Resume account", "恢复邮箱", "アカウントを再開")}</button>
              : account.status !== "connected" || account.transport === "legacy_smtp" ? (
                account.provider === "gmail" || account.provider === "outlook" ? (
                  providers[account.provider]?.available ? <a className="om-button om-button-secondary" href={`/api/email/accounts/oauth/authorize?provider=${account.provider}&accountId=${account.id}`}>{text("Reconnect account", "重新连接邮箱", "アカウントを再接続")}</a>
                    : <p className="om-hint">{mailAvailabilityMessage(providers[account.provider], zh)}</p>
                ) : <button type="button" className="om-button om-button-secondary" disabled={busy} onClick={() => { setReconnecting(account); setAdding(true); }}>{text("Reconnect account", "重新连接邮箱", "アカウントを再接続")}</button>
              ) : <button type="button" className="om-button om-button-secondary" disabled={busy || mailAccountHealth(account) === "retry_wait"} onClick={() => void syncAccount(account.id)}>{syncingId === account.id ? text("Syncing…", "同步中…", "同期中…") : text("Sync this account", "同步此邮箱", "このアカウントを同期")}</button>}
          </div>
          <AccountActionsMenu label={text(`Actions for ${account.email}`, `${account.email} 的操作`, `${account.email}の操作`)}>
            <button
              role="menuitem" className="om-button om-button-secondary"
              disabled={
                busy ||
                account.status !== "connected" ||
                account.enabled === false ||
                mailAccountHealth(account) === "retry_wait" ||
                account.transport === "legacy_smtp"
              }
              onClick={() =>
                void syncAccount(account.id)
              }
            >
              {text("Sync now / Retry", "立即同步 / 重试", "今すぐ同期・再試行")}
            </button>
            {account.provider === "gmail" || account.provider === "outlook" ? (
              providers[account.provider]?.available ? (
                <a
                  role="menuitem" className="om-button om-button-secondary"
                  href={`/api/email/accounts/oauth/authorize?provider=${account.provider}&accountId=${account.id}`}
                >
                  {text("Reconnect", "重新连接", "再接続")}
                </a>
              ) : (
                <span>
                  <button role="menuitem" className="om-button om-button-secondary" disabled>
                    {text("Reconnect", "重新连接", "再接続")}
                  </button>
                  <span className="om-hint">
                    {mailAvailabilityMessage(providers[account.provider], zh)}
                  </span>
                </span>
              )
            ) : (
              <button
                role="menuitem" className="om-button om-button-secondary"
                onClick={() => {
                  setReconnecting(account);
                  setAdding(true);
                }}
              >
                {text("Reconnect", "重新连接", "再接続")}
              </button>
            )}
            <button
              role="menuitem" className="om-button om-button-secondary"
              disabled={busy || account.status === "disconnected"}
              onClick={() =>
                window.confirm(text("Disconnect this account? Saved mail stays, but reconnecting will require provider sign-in.", "断开此邮箱？已存邮件将保留，重新连接需要服务商登录。", "このアカウントの接続を解除しますか？保存済みメールは残ります。再接続にはメールサービスへのログインが必要です。") + outlookConsentNote(account.provider)) && void mutate(() => mailApi.disconnect(account.id))
              }
            >
              {text("Disconnect", "断开连接", "接続を解除")}
            </button>
            <button
              role="menuitem" className="om-button om-button-secondary"
              disabled={busy}
              onClick={() =>
                window.confirm(text("Disconnect this account and permanently delete all emails and drafts imported from it? Other accounts and your workspace notes stay intact.", "断开此邮箱并永久删除从该邮箱导入的所有邮件和草稿？其他邮箱与工作区笔记将保留。", "このアカウントの接続を解除し、取り込んだメールと下書きをすべて完全削除しますか？他のアカウントやワークスペースのノートは保持されます。") + outlookConsentNote(account.provider)) && void mutate(() => mailApi.disconnect(account.id, { purge: true }))
              }
            >
              {text("Disconnect & delete imported data", "断开并删除导入数据", "接続解除して取り込みデータを削除")}
            </button>
          </AccountActionsMenu>
        </article>
      ))}
      {adding && addressState === "none" ? (
        <WithAiCapabilities>{ai => <ConnectionForm
          key={reconnecting?.id ?? "new"}
          onClose={() => setAdding(false)}
          returnFocusRef={addAccountButton}
          additional={additional}
          providers={providers}
          initialProvider={initialProvider}
          account={reconnecting}
          ai={ai}
          onConnected={async (accountEnabled = true) => {
            setAdding(false);
            setReconnecting(undefined);
            setNotice(
              text(
                accountEnabled ? "Email account connected. Initial mail sync is queued." : "Email account connected and paused. Enable it when ready.",
                accountEnabled ? "邮箱已连接，首次邮件同步已排队。" : "邮箱已连接并暂停，可随时启用。", accountEnabled ? "メールアカウントを接続しました。初回同期は待機中です。" : "メールアカウントを接続し、一時停止にしました。準備ができたら有効にしてください。",
              ),
            );
            await refresh();
          }}
        />}</WithAiCapabilities>
      ) : null}
      {notice ? <p role="status">{notice}</p> : null}
    </section>
    {independentSmtp && <OutgoingMailSettingsPanel accounts={accounts} />}
    </div>
  );
}

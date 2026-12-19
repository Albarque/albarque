"use client";
import { navigateClient } from "@/lib/client-navigation";
import type { Outcome } from "@/lib/api/outcome";
import { useProductTransport } from "@/lib/product-transport/context";
import { startBackoffPolling } from "@/lib/visible-polling";
import Link from "next/link";
import type { Route } from "next";
import { useState, useEffect, useRef, type ReactNode } from "react";
import "./mail-accounts.css";
import { ChevronDown, ChevronRight, CircleCheck, Inbox, Mail, RefreshCw, Send, Sparkles } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type { MailProvider } from "@/lib/email-accounts";
import { mailProviderSetup, mailAvailabilityMessage } from "@/lib/email-provider-setup";
import { AccountActionsMenu } from "./AccountActionsMenu";
import { OutgoingMailSettingsPanel } from "./OutgoingMailSettingsPanel";
import { MailboxHelp } from "./AccountHelp";
import { AccountDisplayName, AccountSwitch } from "./AccountPreference";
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
      {accounts.map(account => {
        const provider = mailProviderSetup(account.provider, locale).name;
        const health = mailAccountHealth(account);
        const syncing = syncingId === account.id;
        const reason = mailAccountFailureReason(account);
        const primary = primaryAccountId === account.id;
        const lastSync = mailStatusDate(account.last_sync_at, healthLanguage);
        const synced = account.last_sync_at && new Date(account.last_sync_at);
        const today = synced && synced.toDateString() === new Date().toDateString();
        const time = today ? synced.toLocaleTimeString(locale, { timeStyle: "short" }) : lastSync;
        return (
          <article className="om-mail-account-row" key={account.id}>
            <details className="om-account-details">
              <summary className="om-account-summary">
                <span className="om-account-summary-content">
                  <span className="om-account-mark"><Mail size={25} aria-hidden="true" /></span>
                  <span className="om-account-identity">
                    <strong>{account.email}</strong>
                    <span className="om-account-meta">
                      <span className="om-account-provider">{provider}</span>
                      <span className="om-account-sync-status" role="status" data-synced={!syncing && health === "synced"}>
                        {syncing ? text("Syncing mail…", "正在同步邮件…", "メールを同期中…") : health === "synced" ? (
                          <><CircleCheck size={14} aria-hidden="true" />
                            {today ? text(`Synced today at ${time}`, `今天 ${time} 已同步`, `今日 ${time} に同期済み`)
                              : text(`Synced ${time}`, `已同步于 ${time}`, `${time} に同期済み`)}
                          </>
                        ) : mailAccountHealthLabel(health, healthLanguage)}
                      </span>
                      {primary && <span className="om-badge">{text("Primary", "主邮箱", "既定")}</span>}
                      {account.enabled !== false && account.aiEnabled === false && <span>{text("Automatic AI off", "自动 AI 已关闭", "AI自動支援はオフ")}</span>}
                      {!syncing && reason && <span className="om-account-sync-reason">{mailSyncFailureReasonText(reason, healthLanguage)}</span>}
                    </span>
                  </span>
                </span>
                <span className="om-account-summary-affordance">
                  <ChevronDown size={18} aria-hidden="true" />
                </span>
              </summary>
              <div className="om-account-expanded">
                <section className="om-account-group">
                  <h4><Sparkles aria-hidden="true" size={20} />Alba</h4>
                  <div className="om-account-options">
                    <AccountAutomaticAi account={account} busy={busy} mutate={mutate} />
                    {account.transport !== "legacy_smtp" && (
                      <AccountSwitch
                        label={text("Live mailbox search in chat", "在聊天中实时搜索邮箱", "チャットでメールを検索")}
                        hint={text(
                          `${provider} receives search terms from your question. Your selected AI model can see matching excerpts. Search doesn’t import messages.`,
                          `${provider} 会收到你问题中的搜索词。所选 AI 模型可以查看匹配的邮件摘录。搜索不会导入邮件。`,
                          `質問中の検索語が ${provider} に送られ、一致したメールの抜粋が選択中の AI モデルに共有されます。検索でメールは取り込まれません。`,
                        )}
                        checked={account.chatSearchEnabled === true}
                        disabled={busy || (!account.chatSearchEnabled && (account.enabled === false || account.status !== "connected"))}
                        onChange={chatSearchEnabled => void mutate(() => mailApi.update(account.id, { chatSearchEnabled }))}
                      />
                    )}
                    <Link className="om-account-link" href={`/settings/email/drafting?account=${account.id}` as Route}>
                      {text("Learning and drafting settings", "学习及草稿设置", "学習と下書きの設定")}
                      <ChevronRight aria-hidden="true" size={15} />
                    </Link>
                  </div>
                </section>
                <section className="om-account-group">
                  <h4><Inbox aria-hidden="true" size={20} />{text("Mailbox", "邮箱", "メールボックス")}</h4>
                  <div className="om-account-options">
                    {account.last_sync_at && health !== "synced" && <p className="om-account-hint">{text(`Last successful sync on ${lastSync}`, `上次成功同步于 ${lastSync}`, `前回の同期成功日時は ${lastSync} です`)}</p>}
                    {health === "retry_wait" && <p className="om-account-hint"><span>{text("Retry after", "可重试时间", "再試行可能な時刻")}</span> {mailStatusDate(account.retry_at, healthLanguage)}</p>}
                    <AccountSwitch
                      label={text("Account enabled", "启用邮箱", "アカウントを有効にする")}
                      help={<MailboxHelp topic="availability" />}
                      checked={account.enabled !== false}
                      disabled={busy || account.status !== "connected"}
                      onChange={enabled => void mutate(() => mailApi.update(account.id, { enabled }))}
                    />
                    <AccountSwitch
                      label={text(`Sync actions to ${provider}`, `将操作同步到 ${provider}`, `操作を ${provider} に同期`)}
                      help={<MailboxHelp topic="sync" />}
                      hint={account.transport === "graph" ? tPanel("outlookSyncActions") : text(
                        `Mark messages as read or unread, archive them or move them to trash in ${provider}.`,
                        `在 ${provider} 中将邮件标为已读或未读、归档或移至垃圾箱。`,
                        `${provider} で既読・未読の変更、アーカイブ、ゴミ箱への移動を反映します。`,
                      )}
                      checked={pendingActions[account.id] ?? account.sync_actions}
                      disabled={busy || account.status !== "connected"}
                      onChange={syncActions => {
                        setPendingActions(current => ({ ...current, [account.id]: syncActions }));
                        void mutate(() => mailApi.update(account.id, { syncActions })).finally(() =>
                          setPendingActions(current => {
                            const next = { ...current };
                            delete next[account.id];
                            return next;
                          }),
                        );
                      }}
                    />
                    <AccountSwitch
                      label={text("New mail notifications", "新邮件通知", "新着メールを通知")}
                      checked={account.notifyNewMail !== false}
                      disabled={busy || account.status !== "connected"}
                      onChange={notifyNewMail => void mutate(() => mailApi.update(account.id, { notifyNewMail }))}
                    />
                    <details className="om-account-history">
                      <summary className="om-account-history-summary">
                        <span><span>{text("Import from", "邮件导入起点", "取り込み開始日")}</span> {Number.isFinite(Date.parse(account.import_since))
                          ? new Date(account.import_since).toLocaleDateString(locale, { dateStyle: "medium", timeZone: "UTC" })
                          : mailStatusDate(account.import_since, healthLanguage)}</span>
                        <span className="om-account-link">
                          {text("Import older mail", "导入更早邮件", "過去のメールを取り込む")}
                          <ChevronRight aria-hidden="true" size={15} />
                        </span>
                      </summary>
                      <p className="om-hint">{text("Sync runs in batches. The import start date is a requested range, not proof that all historical mail has been imported.", "邮件分批同步，导入起点表示请求的范围，不代表该范围内的历史邮件已全部导入。", "メールは数回に分けて同期します。取り込み開始日は指定した範囲を示します。その範囲のメールがすべて取り込まれたかどうかは、同期の状態をご確認ください。")}</p>
                      <label>
                        {text("Import older mail from", "导入更早邮件，开始日期", "取り込みの開始日")}
                        <input
                          className="om-input"
                          type="date"
                          value={historyDates[account.id] ?? ""}
                          max={account.import_since.slice(0, 10)}
                          onChange={event => {
                            const date = event.target.value;
                            setHistoryDates((current) => ({
                              ...current,
                              [account.id]: date,
                            }));
                          }}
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
                        {text("Start import", "开始导入", "取り込みを開始")}
                      </button>
                    </details>
                  </div>
                </section>
                <section className="om-account-group">
                  <h4><Send aria-hidden="true" size={19} />{text("Sending", "发件", "送信")}</h4>
                  <div className="om-account-options">
                    {account.capabilities?.send === false && <p className="om-account-hint">{tPanel("readOnly")}</p>}
                    <div className="om-account-primary">
                      <div>
                        <span className="om-account-setting-title">{text("Primary account", "主邮箱", "既定のアカウント")}</span>
                        <p className="om-account-hint">{text(
                          "New messages use the primary account. Replies use the receiving account.",
                          "新邮件默认使用主邮箱发送。回复使用原收件邮箱。",
                          "新規メールには既定のアカウントを使います。返信は受信したアカウントから送信します。",
                        )}</p>
                      </div>
                      <button type="button" className="om-button om-button-secondary" disabled={busy || primary || account.status !== "connected" || account.enabled === false}
                        aria-label={text(`Make ${account.email} primary`, `设 ${account.email} 为主邮箱`, `${account.email} を既定にする`)}
                        onClick={() => void mutate(() => mailApi.setPrimary(account.id))}>
                        {primary ? <><CircleCheck size={16} aria-hidden="true" />{text("Current", "使用中", "設定済み")}</>
                          : text("Make primary", "设为主邮箱", "既定にする")}
                      </button>
                    </div>
                    <AccountDisplayName key={account.displayName ?? ""} saved={account.displayName ?? ""} busy={busy}
                      onSave={displayName => void mutate(() => mailApi.update(account.id, { displayName }))} />
                  </div>
                </section>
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
                ) : <button type="button" className="om-button om-button-secondary" disabled={busy || mailAccountHealth(account) === "retry_wait"} onClick={() => void syncAccount(account.id)}><RefreshCw size={15} aria-hidden="true" />{syncingId === account.id ? text("Syncing…", "同步中…", "同期中…") : text("Sync now", "立即同步", "今すぐ同期")}</button>}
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
        );
      })}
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

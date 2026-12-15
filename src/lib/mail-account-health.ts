import type { MailAccount } from "./email-accounts";
export function mailAccountHealth(account: MailAccount, now = Date.now()) {
  if (account.enabled === false) return "paused";
  if (account.status !== "connected") return account.status;
  if (account.transport === "legacy_smtp") return "send_only";
  if (account.last_error) {
    return account.retry_at && Date.parse(account.retry_at) > now ? "retry_wait" : "sync_failed";
  }
  return account.last_sync_at ? "synced" : "pending";
}
export function mailAccountHealthLabel(health: ReturnType<typeof mailAccountHealth>, language: boolean | "ja") {
  const labels = {
    paused: ["Paused", "已暂停", "一時停止中"],
    disconnected: ["Disconnected", "已断开", "未接続"],
    reauth_required: ["Reconnect required", "需要重新连接", "再接続が必要"],
    setup_required: ["Setup required", "需要设置", "設定が必要"],
    send_only: ["Sending only — reconnect to import mail", "仅支持发信，请重新连接以导入邮件", "送信のみ。受信メールを取り込むには再接続が必要です"],
    retry_wait: ["Sync interrupted — waiting to retry", "同步中断，等待重试", "同期が中断しました。再試行を待機中"],
    sync_failed: ["Sync interrupted — retry available", "同步中断，可以重试", "同期が中断しました。再試行できます"],
    synced: ["Last sync succeeded", "最近一次同步成功", "前回の同期は成功しました"],
    pending: ["Waiting for first sync", "等待首次同步", "初回同期を待機中"],
  };
  return labels[health][language === "ja" ? 2 : language ? 1 : 0];
}
/**
 * Why the last sync stopped, as a fixed category. The server stores only this,
 * never provider or mailbox text, so the panel can say what happened and what to do.
 */
export const MAIL_SYNC_FAILURE_REASONS = [
  "reauth",
  "permission_missing",
  "rate_limited",
  "daily_limit",
  "api_disabled",
  "provider_unavailable",
  "sign_in_refresh",
  "app_setup",
  "network",
  "timeout",
  "disk_full",
  "storage",
  "message_too_large",
  "message_import",
  "busy",
  "internal",
] as const;
export type MailSyncFailureReason = (typeof MAIL_SYNC_FAILURE_REASONS)[number];
export function isMailSyncFailureReason(value: unknown): value is MailSyncFailureReason {
  return typeof value === "string" && (MAIL_SYNC_FAILURE_REASONS as readonly string[]).includes(value);
}
/** What went wrong and what, if anything, the person should do. */
export function mailSyncFailureReasonText(reason: MailSyncFailureReason, language: boolean | "ja") {
  const texts: Record<MailSyncFailureReason, [string, string, string]> = {
    reauth: [
      "The sign-in for this account expired or was revoked. Reconnect the account.",
      "此邮箱的登录已过期或被撤销。请重新连接此邮箱。",
      "このアカウントのサインインが期限切れか、取り消されました。アカウントを再接続してください。",
    ],
    permission_missing: [
      "Albarque doesn't have permission to read this mailbox. Reconnect the account and allow every permission on the sign-in page.",
      "Albarque 没有读取此邮箱的权限。请重新连接此邮箱，并在登录页面勾选所有权限。",
      "このメールボックスを読み取る権限がありません。アカウントを再接続し、サインイン画面ですべての権限を許可してください。",
    ],
    rate_limited: [
      "The mail provider is limiting how fast Albarque can read mail. Nothing to do: sync continues on its own.",
      "邮件服务商限制了读取速度。无需操作，同步会自动继续。",
      "メールサービスが読み取り速度を制限しています。操作は不要です。同期は自動で再開します。",
    ],
    daily_limit: [
      "This account reached the mail provider's daily limit. Sync continues on its own once the limit resets.",
      "此邮箱已达到服务商的每日上限。上限重置后同步会自动继续。",
      "このアカウントはメールサービスの1日の上限に達しました。上限がリセットされると同期は自動で再開します。",
    ],
    api_disabled: [
      "The mail provider refused this version of Albarque. Update Albarque; retrying won't fix it.",
      "邮件服务商拒绝了此版本的 Albarque。请更新 Albarque，重试无法解决。",
      "メールサービスがこのバージョンの Albarque を拒否しました。Albarque を更新してください。再試行では解決しません。",
    ],
    sign_in_refresh: [
      "The mail provider didn't renew Albarque's access. Albarque will retry on its own; if this keeps happening, reconnect the account.",
      "邮件服务商没有续期 Albarque 的访问权限。Albarque 会自动重试；如果一直这样，请重新连接该账户。",
      "メールサービスが Albarque のアクセスを更新しませんでした。自動で再試行します。続く場合はアカウントを再接続してください。",
    ],
    app_setup: [
      "This copy of Albarque is missing its sign-in setup for this provider. Install the latest version of Albarque.",
      "此 Albarque 缺少该服务商的登录设置。请安装最新版本的 Albarque。",
      "この Albarque にはこのサービスのサインイン設定がありません。最新版の Albarque をインストールしてください。",
    ],
    provider_unavailable: [
      "The mail provider had a temporary problem. Albarque will retry on its own.",
      "邮件服务商出现临时问题。Albarque 会自动重试。",
      "メールサービスで一時的な問題が発生しました。自動で再試行します。",
    ],
    network: [
      "Albarque couldn't reach the mail server. Check your internet connection; it will retry on its own.",
      "无法连接邮件服务器。请检查网络连接，Albarque 会自动重试。",
      "メールサーバーに接続できませんでした。インターネット接続を確認してください。自動で再試行します。",
    ],
    timeout: [
      "The mail server took too long to answer. Albarque will retry on its own.",
      "邮件服务器响应超时。Albarque 会自动重试。",
      "メールサーバーの応答がタイムアウトしました。自動で再試行します。",
    ],
    disk_full: [
      "The disk with Albarque's data is full, so new mail couldn't be saved. Free up space on that drive, then sync again.",
      "存放 Albarque 数据的磁盘已满，无法保存新邮件。请清理该磁盘后再同步。",
      "Albarque のデータがあるディスクがいっぱいで、新しいメールを保存できませんでした。ディスクの空き容量を増やしてから再同期してください。",
    ],
    storage: [
      "Albarque couldn't save mail to its local database. It will retry on its own; if this keeps happening, restart Albarque.",
      "Albarque 无法将邮件保存到本地数据库。会自动重试；如果反复出现，请重启 Albarque。",
      "ローカルのデータベースにメールを保存できませんでした。自動で再試行します。繰り返す場合は Albarque を再起動してください。",
    ],
    message_too_large: [
      "A message was too large to import. It stays in your mailbox; sync continues with the rest.",
      "有一封邮件过大，无法导入。它仍保留在邮箱中，其余邮件会继续同步。",
      "取り込めないほど大きなメールがありました。メールボックスには残っています。他のメールの同期は続行します。",
    ],
    message_import: [
      "A message couldn't be imported. Albarque will retry on its own.",
      "有一封邮件无法导入。Albarque 会自动重试。",
      "メールを取り込めませんでした。自動で再試行します。",
    ],
    busy: [
      "Another mail task was using this account. Albarque will retry on its own.",
      "此邮箱正在执行其他任务。Albarque 会自动重试。",
      "このアカウントで別のメール処理が実行中でした。自動で再試行します。",
    ],
    internal: [
      "Albarque hit an unexpected error. It will retry on its own.",
      "Albarque 遇到意外错误，会自动重试。",
      "予期しないエラーが発生しました。自動で再試行します。",
    ],
  };
  return texts[reason][language === "ja" ? 2 : language ? 1 : 0];
}
/** The reason to show for an account whose last sync failed, or null when there is nothing to explain. */
export function mailAccountFailureReason(account: MailAccount, now = Date.now()): MailSyncFailureReason | null {
  const health = mailAccountHealth(account, now);
  if (health !== "retry_wait" && health !== "sync_failed") return null;
  return isMailSyncFailureReason(account.last_error_reason) ? account.last_error_reason : null;
}
export function mailStatusDate(value: string | null, language: boolean | "ja") {
  if (!value || !Number.isFinite(Date.parse(value))) return language === "ja" ? "記録なし" : language ? "暂无记录" : "Not recorded";
  return new Intl.DateTimeFormat(language === "ja" ? "ja" : language ? "zh-CN" : "en", { dateStyle: "short", timeStyle: "short" }).format(new Date(value));
}

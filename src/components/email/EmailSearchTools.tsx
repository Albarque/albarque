"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import type { SavedSearch } from "@/lib/email-tools-client";
import { bodyOf } from "@/lib/api/outcome";
import { useProductTransport } from "@/lib/product-transport/context";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, X } from "lucide-react";
import { useLocale } from "next-intl";
import Link from "next/link";
import type { Route } from "next";
import { decodeEmailSearch, encodeEmailSearch, EMAIL_FILE_TYPES, localDateBoundary, localDateValue, type EmailSearchSpec } from "@/lib/email-search";
import { inboxAccountIds, inboxAccountScope, normalizeSavedInboxQuery, type InboxQuery, type SavedInboxQuery } from "@/lib/inbox-query";
import type { MailAccount } from "@/lib/email-accounts";
import { folderPath, useMailFolders } from "@/lib/mail-folders-client";
import styles from "./EmailSearchTools.module.css";
type SearchAvailability = "loading" | "available" | "unsupported" | "failed";
type Props = {
  userId: string;
  query: InboxQuery;
  accounts: MailAccount[];
  accountsLoaded: boolean;
  advancedTarget: HTMLElement | null;
  directAdvancedSearch?: boolean;
  statusSelection?: string[];
  onApply: (query: SavedInboxQuery, source?: "advanced") => void;
};
/** Search for Drafts and Sent. It uses the same field as the Inbox search, so the toolbar looks the same. */
export function MailboxSearch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const locale = useLocale(), zh = locale === "zh-CN";
  const label = (cn: string, en: string, ja: string) => locale === "ja" ? ja : zh ? cn : en;
  const [text, setText] = useState(value);
  return (
    <section className={styles.compactRoot} aria-label={label("邮件搜索工具", "Email search tools", "メール検索ツール")}>
      <form className={styles.bar} onSubmit={event => { event.preventDefault(); onChange(text.trim()); }}>
        <div className={styles.searchField}>
          <input type="search" aria-label={label("搜索邮件", "Search mail", "メールを検索")} placeholder={label("搜索邮件", "Search mail", "メールを検索")}
            value={text} onChange={event => { setText(event.target.value); if (!event.target.value) onChange(""); }} />
          <div className={styles.searchFieldActions}>
            {value ? <button type="button" aria-label={label("清除搜索", "Clear search", "検索をクリア")}
              onClick={() => { setText(""); onChange(""); }}><X size={14} aria-hidden="true" /></button> : null}
            <button type="submit" aria-label={label("搜索", "Search", "検索")}>
              <span className={styles.enterHint}>{label("回车搜索", "Enter to search", "Enterで検索")}</span>
              <span aria-hidden="true">↵</span>
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}
export function EmailSearchTools(props: Props) {
  // Remount the editor when navigation changes the applied query or signed-in owner.
  return <SearchEditor key={`${props.userId}:${JSON.stringify(props.query)}`} {...props} />;
}
function SearchEditor({ userId, query, accounts, accountsLoaded, advancedTarget, directAdvancedSearch, statusSelection, onApply }: Props) {
  const { emailTools } = useProductTransport();
  const locale = useLocale();
  const zh = locale === "zh-CN";
  const label = (cn: string, en: string, ja: string) => locale === "ja" ? ja : zh ? cn : en;
  const applied = decodeEmailSearch(query.q);
  const [spec, setSpec] = useState<EmailSearchSpec>(applied?.spec ?? { text: "" });
  const [after, setAfter] = useState(localDateValue(spec.after));
  const [before, setBefore] = useState(localDateValue(spec.before, true));
  const [accountIds, setAccountIds] = useState(inboxAccountIds(query));
  const [unread, setUnread] = useState(query.unread);
  const [priority, setPriority] = useState(query.priority);
  // A mailbox folder picked in the sidebar is shown in the summary but doesn't open the editor.
  const hasAdvancedCriteria = Boolean(applied?.structured && Object.keys(applied.spec).filter(key => key !== "folder").length > 1);
  const folderList = useMailFolders(Boolean(applied?.spec.folder));
  const folderName = applied?.spec.folder ? (() => { const folder = folderList.find(entry => entry.id === applied.spec.folder); return folder ? folderPath(folder) : null; })() : null;
  const [open, setOpen] = useState(hasAdvancedCriteria);
  const showAdvanced = directAdvancedSearch || open;
  const [availability, setAvailability] = useState<SearchAvailability>("loading");
  const [attempt, setAttempt] = useState(0);
  const [saved, setSaved] = useState<SavedSearch[]>([]);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const enabled = availability === "available";
  const canUseStructuredSearch = enabled || Boolean(applied?.structured && availability !== "unsupported");

  if (useInputsChanged(advancedTarget, attempt, showAdvanced, userId, emailTools)) {
    if (showAdvanced && advancedTarget) setAvailability("loading");
  }
  useEffect(() => {
    if (!showAdvanced || !advancedTarget) return;
    const controller = new AbortController();
    emailTools.searches.list(controller.signal).then(async response => {
      if (!response.ok) throw new Error("Search capability request failed");
      const payload = response.value;
      if (controller.signal.aborted) return;
      setSaved((payload.searches ?? []).flatMap((entry: SavedSearch) => {
        try {
          const normalized = normalizeSavedInboxQuery(entry.query);
          return normalized ? [{ ...entry, query: normalized }] : [];
        } catch {
          return [];
        }
      }));
      setAvailability(payload.enabled === true ? "available" : "unsupported");
    }).catch(() => {
      if (!controller.signal.aborted) setAvailability("failed");
    });
    return () => controller.abort();
  }, [advancedTarget, attempt, showAdvanced, userId, emailTools]);

  function buildQuery(override?: EmailSearchSpec): InboxQuery | null {
    // Reopening a saved range in another timezone must not silently move its instants.
    const next = override ?? {
      ...spec,
      after: after ? (after === localDateValue(spec.after) ? spec.after : localDateBoundary(after)) : undefined,
      before: before ? (before === localDateValue(spec.before, true) ? spec.before : localDateBoundary(before, true)) : undefined,
    };
    if ((!override && ((after && !next.after) || (before && !next.before))) || (next.after && next.before && next.after >= next.before)) {
      setError(label("请检查日期范围，结束日期不能早于开始日期。", "Check the date range. End date must not precede start date.", "日付の範囲をご確認ください。終了日は開始日以降にしてください。"));
      return null;
    }
    try {
      return { ...query, accountId: undefined, accountIds: undefined, ...inboxAccountScope(accountIds), unread, priority, q: encodeEmailSearch(next) };
    } catch {
      setError(label("搜索条件无效，请检查后重试。", "Check the search conditions and try again.", "検索条件を確認してから再試行してください。"));
      return null;
    }
  }

  function apply(override?: EmailSearchSpec) {
    setError("");
    const next = buildQuery(override);
    if (next) onApply(next, "advanced");
  }

  function applyKeyword() {
    const q = canUseStructuredSearch
      ? encodeEmailSearch({ ...applied?.spec, text: spec.text })
      : spec.text.trim().slice(0, 120);
    onApply({ ...query, q });
  }

  async function save() {
    setError("");
    const next = buildQuery();
    if (!next || !name.trim()) return;
    const savedQuery: SavedInboxQuery = { ...next, statusSelection };
    setBusy(true);
    try {
      const response = await emailTools.searches.save({ name, query: savedQuery, expectedOwnerId: userId });
      if (!response.ok) throw new Error(bodyOf(response).error);
      const payload = response.value;
      setSaved(current => [...current, { id: payload.search.id, name: payload.search.name, query: savedQuery }]);
      setName("");
    } catch (reason) {
      setError(reason instanceof Error && reason.message ? reason.message : label("保存失败，请重试。", "Unable to save. Try again.", "保存できませんでした。再試行してください。"));
    } finally {
      setBusy(false);
    }
  }

  async function remove(searchId: string) {
    setBusy(true);
    setError("");
    try {
      const response = await emailTools.searches.remove(searchId, userId);
      if (!response.ok) throw new Error();
      setSaved(current => current.filter(entry => entry.id !== searchId));
    } catch {
      setError(label("删除失败，请重试。", "Unable to delete. Try again.", "削除できませんでした。再試行してください。"));
    } finally {
      setBusy(false);
    }
  }

  const fileNames = locale === "ja" ? ["すべての種類", "PDF", "文書", "表計算", "プレゼンテーション", "画像", "テキスト", "圧縮ファイル"] : zh ? ["全部类型", "PDF", "文档", "电子表格", "演示文稿", "图片", "文本", "压缩包"] : ["Any type", "PDF", "Documents", "Spreadsheets", "Presentations", "Images", "Text", "Archives"];
  const scopedAccounts = accounts.filter(account => !accountIds.length || accountIds.includes(account.id));
  const searchInput = <input aria-label={label("搜索邮件", "Search mail", "メールを検索")} type="search"
    maxLength={canUseStructuredSearch ? 300 : 120}
    placeholder={directAdvancedSearch
      ? label("搜索邮件", "Search mail", "メールを検索")
      : label("搜索发件人、主题、正文或附件名", "Sender, subject, body, or attachment name", "送信者、件名、本文、添付ファイル名を検索")}
    value={spec.text} onChange={event => setSpec(current => ({ ...current, text: event.target.value }))} />;
  const priorityField = (value: InboxQuery["priority"], change: (next: InboxQuery["priority"]) => void) => (
    <label>{label("优先级", "Priority", "優先度")}
      <select value={value} onChange={event => change(event.target.value as InboxQuery["priority"])}>
        <option value="all">{label("所有优先级", "Any priority", "すべての優先度")}</option>
        <option value="high">{label("高", "High", "高")}</option>
        <option value="medium">{label("中", "Medium", "中")}</option>
        <option value="low">{label("低", "Low", "低")}</option>
      </select>
    </label>
  );
  const advancedBody = showAdvanced ? <div className={styles.advancedBody}>
        {directAdvancedSearch && !enabled && priorityField(query.priority, next => onApply({ ...query, priority: next }))}
        {!enabled ? <div className={styles.notice}>
          <p role="status">{availability === "unsupported"
            ? label("此服务器尚未启用高级搜索。仍可使用关键词搜索。", "Advanced search isn’t enabled on this server. Keyword search is still available.", "このサーバーでは詳細検索を利用できません。キーワード検索は引き続き使えます。")
            : availability === "failed"
              ? label("无法加载高级搜索。仍可使用关键词搜索。", "Couldn’t load advanced search. Keyword search is still available.", "詳細検索を読み込めませんでした。キーワード検索は引き続き使えます。")
              : label("正在检查高级搜索…", "Checking advanced search…", "詳細検索の利用可否を確認中…")}</p>
          {availability === "failed" && <button type="button" onClick={() => setAttempt(value => value + 1)}>{label("重试", "Retry", "再試行")}</button>}
        </div> : <>
          <form className={styles.advancedForm} onSubmit={event => { event.preventDefault(); apply(); }}>
            <fieldset disabled={busy} className={styles.grid}>
              <legend>{label("搜索条件", "Search conditions", "検索条件")}</legend>
              <label>{label("关键词", "Keyword", "キーワード")}<input type="search" maxLength={300} value={spec.text} onChange={event => setSpec({ ...spec, text: event.target.value })} /></label>
              <label>{label("发件人", "From", "送信者")}<input value={spec.from ?? ""} maxLength={160} placeholder="name@example.com" onChange={event => setSpec({ ...spec, from: event.target.value })} /></label>
              <label>{label("主题包含", "Subject contains", "件名に含まれる文字")}<input value={spec.subject ?? ""} maxLength={160} onChange={event => setSpec({ ...spec, subject: event.target.value })} /></label>
              <label>{label("附件类型", "Attachment type", "添付ファイルの種類")}<select value={spec.fileType ?? "all"} onChange={event => setSpec({ ...spec, fileType: event.target.value as EmailSearchSpec["fileType"] })}>
                {EMAIL_FILE_TYPES.map((type, index) => <option key={type} value={type}>{fileNames[index]}</option>)}
              </select></label>
              <label>{label("开始日期", "From date", "開始日")}<input type="date" value={after} onChange={event => setAfter(event.target.value)} /></label>
              <label>{label("结束日期（含当天）", "Through date (inclusive)", "終了日（当日を含む）")}<input type="date" value={before} onChange={event => setBefore(event.target.value)} /></label>
              <label>{label("附件名包含", "Attachment name contains", "添付ファイル名に含まれる文字")}<input value={spec.filename ?? ""} maxLength={160} onChange={event => setSpec({ ...spec, filename: event.target.value })} /></label>
              {directAdvancedSearch && priorityField(priority, setPriority)}
              <div className={styles.checks}>
                <label><input type="checkbox" checked={spec.hasAttachment === true} onChange={event => setSpec({ ...spec, hasAttachment: event.target.checked })} />{label("包含附件", "Has attachment", "添付ファイルあり")}</label>
                <label><input type="checkbox" checked={unread} onChange={event => setUnread(event.target.checked)} />{label("仅未读", "Unread only", "未読のみ")}</label>
              </div>
            </fieldset>
            <details className={styles.scope}>
              <summary>{label("邮箱与导入范围", "Mailboxes and import scope", "アカウントと取り込み範囲")}</summary>
              <fieldset disabled={!accountsLoaded || busy} className={styles.checks}>
                <label><input type="checkbox" checked={!accountIds.length} onChange={() => setAccountIds([])} />{label("所有邮箱（包括后续新增）", "All mailboxes (including future accounts)", "すべてのアカウント（今後追加するものを含む）")}</label>
                {accounts.map(account => <label key={account.id}><input type="checkbox" checked={accountIds.includes(account.id)} onChange={event => setAccountIds(event.target.checked ? [...accountIds, account.id] : accountIds.filter(value => value !== account.id))} />{account.email}</label>)}
                {accountIds.filter(value => !accounts.some(account => account.id === value)).map(value => <p key={value}>{label("已移除邮箱", "Removed mailbox", "削除済みのアカウント")} · {value}</p>)}
              </fieldset>
              <p>{label("仅搜索已导入的收件。附件按文件名和类型匹配。", "Search covers imported incoming mail. Attachments match by name and type.", "取り込み済みの受信メールを検索します。添付ファイルは名前と種類で検索できます。")} <Link href={"/settings/email" as Route}>{label("管理导入范围", "Manage import range", "取り込み範囲を管理")}</Link></p>
              {!accountsLoaded ? <p>{label("邮箱范围尚未加载。", "Mailbox scope has not loaded yet.", "取り込み範囲がまだ読み込まれていません。")}</p> : scopedAccounts.map(account => <p key={account.id}>{account.email} · {label("请求导入起始", "Requested import start", "指定した取り込み開始日")} {localDateValue(account.import_since) || "—"} · {label("最近同步", "Last sync", "前回の同期")} {account.last_sync_at ? new Date(account.last_sync_at).toLocaleString() : label("尚未完成", "Not completed", "未完了")} {account.status !== "connected" && label("（连接需处理）", "(connection needs attention)", "（接続の確認が必要）")}</p>)}
            </details>
            <div className={styles.actions}>
              <button type="submit" className={styles.primary} disabled={busy}>{label("应用条件", "Apply search", "条件を適用")}</button>
              <button type="button" disabled={busy} onClick={() => {
                const now = new Date();
                const first = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
                const next = new Date(now.getFullYear(), now.getMonth() + 1, 1).toISOString();
                apply({ text: "", after: first, before: next, hasAttachment: true, fileType: "pdf" });
              }}>{label("本月 PDF", "This month’s PDFs", "今月のPDF")}</button>
            </div>
          </form>
          <section className={styles.savedSection}>
            <h3>{label("常用搜索", "Saved searches", "保存済みの検索")}</h3>
            {saved.length > 0 && <ul className={styles.saved}>{saved.map(entry => <li key={entry.id}>
              <button type="button" disabled={busy} onClick={() => onApply(entry.query, "advanced")}>{entry.name}</button>
              <button type="button" disabled={busy} aria-label={`${label("删除", "Delete", "削除")} ${entry.name}`} onClick={() => void remove(entry.id)}><X size={15} aria-hidden="true" /></button>
            </li>)}</ul>}
            <div className={styles.saveRow}>
              <input aria-label={label("常用搜索名称", "Saved search name", "検索の名前")} placeholder={label("为此搜索命名", "Name this search", "検索に名前を付ける")} maxLength={60} value={name} onChange={event => setName(event.target.value)} />
              <button type="button" disabled={busy || !name.trim() || saved.length >= 20} onClick={() => void save()}>{label("保存这些条件", "Save search", "この条件を保存")}</button>
            </div>
            <p>{saved.length >= 20
              ? label("最多保存 20 项搜索。请先删除一项。", "You can save up to 20 searches. Delete one to make room.", "検索は20件まで保存できます。先に1件削除してください。")
              : label("保存当前条件。日期范围保持固定。", "Save the current conditions. Date ranges stay fixed.", "現在の条件を保存します。日付の範囲は固定されます。")}</p>
          </section>
          {error && <p className={styles.error} role="alert">{error}</p>}
        </>}
      </div> : null;
  const advancedSearch = directAdvancedSearch
    ? <div className={styles.advanced}>{advancedBody}</div>
    : (
    <details className={styles.advanced} open={open} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>
        <span>{label("高级搜索", "Advanced search", "詳細検索")}</span>
        {hasAdvancedCriteria && <span className={styles.badge}>{label("已应用", "Active", "適用済み")}</span>}
        <ChevronDown size={16} aria-hidden="true" />
      </summary>
        {advancedBody}
      </details>
    );

  const clearSearch = (query.q || query.unread) ? (
    <button type="button" aria-label={label("清除搜索", "Clear search", "検索をクリア")}
      onClick={() => onApply({ ...query, q: "", unread: false })}>
      {directAdvancedSearch ? <X size={14} aria-hidden="true" /> : label("清除搜索", "Clear search", "検索をクリア")}
    </button>
  ) : null;

  return <section className={directAdvancedSearch ? styles.compactRoot : styles.root} aria-label={label("邮件搜索工具", "Email search tools", "メール検索ツール")}>
    <form className={styles.bar} onSubmit={event => { event.preventDefault(); applyKeyword(); }}>
      {directAdvancedSearch ? <div className={styles.searchField}>
        {searchInput}
        <div className={styles.searchFieldActions}>
          {clearSearch}
          <button type="submit" aria-label={label("搜索", "Search", "検索")}>
            <span className={styles.enterHint}>{label("回车搜索", "Enter to search", "Enterで検索")}</span>
            <span aria-hidden="true">↵</span>
          </button>
        </div>
      </div> : <>
        {searchInput}
        <button type="submit">{label("搜索", "Search", "検索")}</button>
        {clearSearch}
      </>}
    </form>
    {(hasAdvancedCriteria || folderName) && applied && <p className={styles.summary} aria-live="polite">
      {label("当前搜索", "Applied search", "現在の検索")} · {[folderName && `${label("文件夹", "Folder", "フォルダ")}: ${folderName}`, applied.spec.text, applied.spec.from && `${label("发件人", "From", "送信者")}: ${applied.spec.from}`, applied.spec.subject && `${label("主题", "Subject", "件名")}: ${applied.spec.subject}`, applied.spec.after && `≥ ${localDateValue(applied.spec.after)}`, applied.spec.before && `≤ ${localDateValue(applied.spec.before, true)}`, applied.spec.filename && `${label("附件名", "Filename", "添付ファイル名")}: ${applied.spec.filename}`, applied.spec.fileType && fileNames[EMAIL_FILE_TYPES.indexOf(applied.spec.fileType)], applied.spec.hasAttachment && label("有附件", "Has attachment", "添付ファイルあり")].filter(Boolean).join(" · ")}
    </p>}
    {advancedTarget && createPortal(advancedSearch, advancedTarget)}
  </section>;
}

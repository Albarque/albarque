"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useProductTransport } from "@/lib/product-transport/context";
import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown, RefreshCw } from "lucide-react";
import { useLocale } from "next-intl";
import type { MailAccount } from "@/lib/email-accounts";
import type { MailSenderGroup } from "@/lib/email-senders";
import styles from "./unified-from-picker.module.css";
type Props = { accounts: MailAccount[]; accountId: string; fromEmail: string; smtpIdentityId?: string; nativeTransportLocked?: boolean; lockedAccountId?: string; requiredSenderEmail?: string; disabled?: boolean;
  ownerId: string; onChange: (accountId: string, fromEmail: string, smtpIdentityId?: string) => void };
export function UnifiedFromPicker({ accounts, accountId, fromEmail, smtpIdentityId, nativeTransportLocked, lockedAccountId, requiredSenderEmail, disabled, ownerId, onChange }: Props) {
  const { mailAccounts: mailApi } = useProductTransport();
  const interfaceLocale = useLocale(), zh = interfaceLocale.startsWith("zh"), ja = interfaceLocale.startsWith("ja");
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<{ ownerId: string; groups: MailSenderGroup[] }>({ ownerId, groups: [] });
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const groups = state.ownerId === ownerId ? state.groups : [];
  const standalone = groups.find(group => !group.accountId);
  const displayAccounts = [
    ...accounts,
    ...(standalone?.senders.length ? [{ id: "", provider: "smtp", email: "", enabled: true, status: "connected" }] : []),
  ];
  const mailboxLabel = interfaceLocale === "ja" ? "メールボックス" : zh ? "邮箱" : "Mailbox";
  const smtpLabel = interfaceLocale === "ja" ? "独立SMTP" : zh ? "独立 SMTP" : "Independent SMTP";
  const selectedAccount = accounts.find(account => account.id === accountId);
  const currentEmail = fromEmail || selectedAccount?.email || "";
  const selected = groups.find(group => group.accountId === accountId)?.senders.find(sender => sender.email.toLowerCase() === currentEmail.toLowerCase() && sender.smtpIdentityId === smtpIdentityId);
  if (useInputsChanged(ownerId, revision, mailApi)) { setLoading(true); setFailed(false); }
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await mailApi.senders(controller.signal);
        if (!response.ok) throw new Error();
        const payload = response.value;
        if (!Array.isArray(payload.groups)) throw new Error();
        if (!controller.signal.aborted) setState({ ownerId, groups: payload.groups });
      } catch { if (!controller.signal.aborted) setFailed(true); }
      finally { if (!controller.signal.aborted) setLoading(false); }
    })();
    return () => controller.abort();
  }, [ownerId, revision, mailApi]);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);
  if (useInputsChanged(ownerId)) { setOpen(false); }
  function close() { setOpen(false); trigger.current?.focus(); }
  return <div className={styles.root} ref={root} onKeyDown={event => { if (event.key === "Escape" && open) { event.preventDefault(); close(); } }}>
    <span className="om-label" id={`${panelId}-label`}>{(interfaceLocale === "ja" ? "送信者" : zh ? "发件人" : "From")}</span>
    <button type="button" className={styles.trigger} ref={trigger} disabled={disabled} aria-labelledby={`${panelId}-label ${panelId}-value`} aria-haspopup="dialog" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
      <span id={`${panelId}-value`} className={styles.identity}><strong>{currentEmail || ((interfaceLocale === "ja" ? "送信者を選択" : zh ? "选择发件人" : "Choose a sender"))}</strong><small>{selected?.displayName}{selected?.displayName ? " · " : ""}{smtpIdentityId ? smtpLabel : selectedAccount && currentEmail.toLowerCase() !== selectedAccount.email.toLowerCase() ? `${(interfaceLocale === "ja" ? "経由" : zh ? "通过" : "via")} ${selectedAccount.email}` : ((interfaceLocale === "ja" ? "アカウントアドレス" : zh ? "邮箱地址" : "Account address"))}</small></span><ChevronDown size={17} aria-hidden="true" />
    </button>
    {open ? <section role="dialog" id={panelId} aria-label={(interfaceLocale === "ja" ? "送信者を選択" : zh ? "选择发件人" : "Choose a sender")} className={styles.panel}>
      {displayAccounts.filter(account => account.status === "connected" || account.id === accountId).map(account => {
        const group = groups.find(item => item.accountId === account.id);
        const choices = group?.senders ?? [{ email: account.email, displayName: "", isPrimary: true, isDefault: false, verified: true }];
        const missing = account.id === accountId && currentEmail && !choices.some(sender => sender.email.toLowerCase() === currentEmail.toLowerCase() && sender.smtpIdentityId === smtpIdentityId);
        return <div key={account.id}>
          <p className={styles.group}>{account.id ? mailboxLabel + " · " + account.email : smtpLabel}</p>
          {choices.map(sender => {
            const active = accountId === account.id && currentEmail.toLowerCase() === sender.email.toLowerCase() && sender.smtpIdentityId === smtpIdentityId;
            return <button type="button" className={sender.isPrimary ? styles.option : `${styles.option} ${styles.alias}`} key={sender.smtpIdentityId || sender.email} aria-pressed={active} disabled={disabled || Boolean(nativeTransportLocked && sender.smtpIdentityId) || !sender.verified || account.enabled === false || account.status !== "connected" || Boolean(lockedAccountId && lockedAccountId !== account.id) || Boolean(requiredSenderEmail && requiredSenderEmail.toLowerCase() !== sender.email.toLowerCase())} onClick={() => { if (sender.smtpIdentityId) onChange(account.id, sender.email, sender.smtpIdentityId); else onChange(account.id, sender.email); close(); }}>
              <span className={styles.avatar} aria-hidden="true">{(sender.displayName || sender.email).slice(0, 2).toUpperCase()}</span><span className={styles.identity}><strong>{sender.email}</strong><small>{sender.displayName ? `${sender.displayName} · ` : ""}{!sender.verified ? (sender.smtpIdentityId ? (interfaceLocale === "ja" ? "SMTP送信者を設定で確認してください" : zh ? "请在设置中验证 SMTP 发件人" : "Verify SMTP sender in Settings") : ((ja ? "Gmail での確認待ち" : zh ? "等待 Gmail 验证" : "Verification pending in Gmail"))) : sender.smtpIdentityId ? smtpLabel : sender.isPrimary ? ((ja ? "アカウントのアドレス" : zh ? "邮箱地址" : "Account address")) : ((ja ? "送信用エイリアス" : zh ? "发件别名" : "Send-as alias"))}{sender.isDefault && !sender.smtpIdentityId ? ((ja ? " · Gmail の既定" : zh ? " · Gmail 默认" : " · Gmail default")) : ""}</small></span>{active ? <Check size={16} aria-hidden="true" /> : null}
            </button>;
          })}
          {missing ? <p role="status" className={styles.notice}>{currentEmail} — {loading ? ((ja ? "確認中…" : zh ? "正在检查…" : "Checking…")) : ((ja ? "利用できません。更新するか、別の差出人を選んでください。" : zh ? "不可用，请刷新或选择其他发件人。" : "Unavailable. Refresh or choose another sender."))}</p> : null}
          {group?.error ? <p role="status" className={styles.notice}>{group.error === "reconnect" ? ((ja ? "エイリアスを読み込むには、設定で Gmail を再接続してください。" : zh ? "请在设置中重新连接 Gmail 以加载别名。" : "Reconnect Gmail in Settings to load aliases.")) : ((ja ? "エイリアスを読み込めませんでした。もう一度お試しください。" : zh ? "无法加载别名，请重试。" : "Could not load aliases. Try again."))}</p> : null}
        </div>;
      })}
      <footer className={styles.footer}><button type="button" className="om-button om-button-quiet" disabled={loading} onClick={() => setRevision(value => value + 1)}><RefreshCw size={14} aria-hidden="true" />{loading ? ((interfaceLocale === "ja" ? "読み込み中…" : zh ? "正在加载…" : "Loading…")) : ((interfaceLocale === "ja" ? "送信者を更新" : zh ? "刷新发件人" : "Refresh senders"))}</button><a href={`https://mail.google.com/mail/u/?authuser=${encodeURIComponent(selectedAccount?.email ?? "")}#settings/accounts`} target="_blank" rel="noreferrer" hidden={selectedAccount?.provider !== "gmail"}>{(interfaceLocale === "ja" ? "Gmailエイリアスを管理" : zh ? "管理 Gmail 别名" : "Manage Gmail aliases")}</a></footer>
      {failed ? <p role="alert" className={styles.notice}>{(interfaceLocale === "ja" ? "送信者の読み込みに失敗しました。再度試行してください。" : zh ? "无法加载发件人，请重试。" : "Could not load senders. Try again.")}</p> : null}
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- Full navigation resets workspace route state, matching the account picker. */}
      <a className={styles.settings} href="/settings/email">{(interfaceLocale === "ja" ? "メール設定" : zh ? "邮箱设置" : "Email settings")}</a>
    </section> : null}
  </div>;
}

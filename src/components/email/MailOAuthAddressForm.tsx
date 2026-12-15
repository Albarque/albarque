"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { useRef, useState } from "react";
import { useLocale } from "next-intl";
export function MailOAuthAddressForm({ onConnected, onCancelled }: {
  onConnected: () => void; onCancelled: () => void;
}) {
  const { mailAccounts: mailApi } = useProductTransport();
  const locale = useLocale();
  const text = (en: string, cn: string, ja: string) => locale === "ja" ? ja : locale === "zh-CN" ? cn : en;
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [expired, setExpired] = useState(false);
  const pending = useRef(false);
  async function submit(cancel = false) {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError("");
    try {
      const response = cancel ? await mailApi.oauthAddress.cancel() : await mailApi.oauthAddress.submit(email);
      const code = response.ok ? undefined : response.code;
      if (!response.ok) {
        const messages: Record<string, string> = {
          expired: text("This connection expired or was already completed. Cancel and start again with Microsoft.", "此次连接已过期或已完成。请取消后重新使用 Microsoft 登录。", "この接続は期限切れか、すでに完了しています。キャンセルしてから、Microsoftで接続し直してください。"),
          verification_failed: text("Microsoft could not match this address to the signed-in account. Check your Outlook address and try again.", "Microsoft 无法确认此邮箱地址属于已登录账号。请检查 Outlook 邮箱地址后重试。", "Microsoftでログイン中のアカウントとメールアドレスが一致しません。Outlookのアドレスを確認して再試行してください。"),
          invalid_address: text("Enter a valid Outlook email address.", "请输入有效的 Outlook 邮箱地址。", "有効なOutlookメールアドレスを入力してください。"),
        };
        if (code === "expired") setExpired(true);
        setError(messages[code ?? ""] ?? text("Could not finish connecting. Please retry.", "无法完成连接，请重试。", "接続を完了できませんでした。再試行してください。"));
        return;
      }
      if (cancel) onCancelled(); else onConnected();
    } catch {
      setError(text("Could not finish connecting. Please retry.", "无法完成连接，请重试。", "接続を完了できませんでした。再試行してください。"));
    } finally { pending.current = false; setBusy(false); }
  }
  return (
    <form className="om-object-form om-mail-connect-form" aria-busy={busy}
      onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <h4>{text("Finish connecting Outlook", "完成 Outlook 连接", "Outlookの接続を完了")}</h4>
      <p className="om-hint">{text(
        "You're signed in to Microsoft. It didn't return an email address. Enter your Outlook mailbox address to finish; you won't need to sign in again.",
        "您已登录 Microsoft，但 Microsoft 未返回邮箱地址。请输入 Outlook 邮箱地址以完成连接，无需再次登录。",
        "Microsoftへのログインは完了しています。メールアドレスを取得できなかったため、Outlookのメールアドレスを入力してください。再ログインは不要です。",
      )}</p>
      <label>{text("Outlook email address", "Outlook 邮箱地址", "Outlookメールアドレス")}
        <input type="email" autoComplete="email" required maxLength={254}
          value={email} disabled={busy || expired} onChange={(event) => setEmail(event.target.value)} />
      </label>
      <div className="om-actions-row">
        <button type="submit" className="om-button om-button-primary" disabled={busy || expired}>
          {busy ? text("Checking mailbox…", "正在验证邮箱…", "メールボックスを確認中…") : text("Connect mailbox", "连接邮箱", "メールボックスを接続")}
        </button>
        <button type="button" className="om-button" disabled={busy} onClick={() => void submit(true)}>{text("Cancel", "取消", "キャンセル")}</button>
      </div>
      {error ? <p role="alert">{error}</p> : null}
    </form>
  );
}

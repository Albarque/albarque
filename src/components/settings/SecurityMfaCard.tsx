"use client";
import Image from "next/image";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useEffect, useState } from "react";
import { ShieldCheck, Smartphone, LogOut } from "lucide-react";
import { useLocale } from "next-intl";
import { useAuthSession, type MfaEnrollResult, type MfaFactorSummary } from "@/components/auth/auth-session-context";
import { useToast } from "@/components/primitives/Toast";
export function SecurityMfaCard() {
  const { signOutOtherSessions, mfa } = useAuthSession();
  const locale = useLocale();
  const { toast } = useToast();
  const text = (en: string, cn: string, ja: string) =>
    locale === "ja" ? ja : locale === "zh-CN" ? cn : en;

  const [factors, setFactors] = useState<MfaFactorSummary[]>([]);
  const [loadingFactors, setLoadingFactors] = useState(Boolean(mfa));
  const [pendingEnroll, setPendingEnroll] = useState<MfaEnrollResult | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (useInputsChanged(mfa)) { setLoadingFactors(Boolean(mfa)); setFactors([]); }
  useEffect(() => {
    if (!mfa) return;
    let active = true;
    void (async () => {
      try {
        const list = await mfa.listFactors();
        if (active) setFactors(list.filter((f) => f.status === "verified"));
      } catch {
        // Ignore initial factor load error; actions remain available.
      } finally {
        if (active) setLoadingFactors(false);
      }
    })();
    return () => { active = false; };
  }, [mfa]);

  async function startEnroll() {
    if (!mfa) return;
    setBusy(true);
    setError(null);
    try {
      const enrolled = await mfa.enrollTotp("Albarque");
      setPendingEnroll(enrolled);
      setTotpCode("");
    } catch (err) {
      setError(err instanceof Error ? err.message : text("Unable to start two-factor setup.", "无法启动双重验证设置。", "二要素認証の開始に失敗しました。"));
    } finally {
      setBusy(false);
    }
  }

  async function confirmEnroll() {
    if (!mfa || !pendingEnroll) return;
    setBusy(true);
    setError(null);
    try {
      await mfa.verifyTotp({ factorId: pendingEnroll.factorId, code: totpCode.trim() });
      const list = await mfa.listFactors();
      setFactors(list.filter((f) => f.status === "verified"));
      setPendingEnroll(null);
      setTotpCode("");
      toast({ tone: "success", body: text("Two-factor authentication enabled.", "双重验证已启用。", "二要素認証を有効にしました。") });
    } catch (err) {
      setError(err instanceof Error ? err.message : text("Invalid verification code.", "验证码无效。", "確認コードが正しくありません。"));
    } finally {
      setBusy(false);
    }
  }

  async function disableFactor(factorId: string) {
    if (!mfa) return;
    setBusy(true);
    setError(null);
    try {
      await mfa.unenrollFactor(factorId);
      setFactors((current) => current.filter((f) => f.id !== factorId));
      toast({ tone: "success", body: text("Two-factor authentication disabled.", "双重验证已停用。", "二要素認証を無効にしました。") });
    } catch (err) {
      setError(err instanceof Error ? err.message : text("Unable to disable two-factor authentication.", "无法停用双重验证。", "二要素認証を無効にできませんでした。"));
    } finally {
      setBusy(false);
    }
  }

  async function revokeOthers() {
    if (!signOutOtherSessions) return;
    setBusy(true);
    setError(null);
    try {
      await signOutOtherSessions();
      toast({ tone: "success", body: text("Signed out all other devices.", "已退出其他所有设备的登录。", "他のすべての端末からサインアウトしました。") });
    } catch (err) {
      setError(err instanceof Error ? err.message : text("Unable to sign out other devices.", "无法退出其他设备。", "他の端末からサインアウトできませんでした。"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="om-card" aria-labelledby="account-security-title">
      <h3 className="om-card-title" id="account-security-title" style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", marginTop: 0 }}>
        <ShieldCheck aria-hidden size={16} />
        {text("Security & sessions", "安全与会话", "セキュリティとセッション")}
      </h3>
      <p className="om-hint" style={{ marginTop: 0 }}>
        {text(
          "Protect your connected work accounts with an authenticator app and revoke other active sessions.",
          "使用身份验证器应用保护已连接的工作账号，并随时注销其他活跃会话。",
          "認証アプリで接続済みの仕事用アカウントを保護し、他のアクティブなセッションを無効化できます。",
        )}
      </p>

      {mfa ? (
        <div style={{ marginBottom: "var(--space-3)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", fontWeight: 500, marginBottom: "var(--space-2)" }}>
            <Smartphone aria-hidden size={15} />
            {text("Two-factor authentication (TOTP)", "双重验证 (TOTP)", "二要素認証 (TOTP)")}
          </div>
          {loadingFactors ? (
            <p className="om-hint">{text("Checking status...", "正在检查状态...", "状態を確認中...")}</p>
          ) : factors.length > 0 ? (
            <div style={{ display: "grid", gap: "var(--space-2)" }}>
              {factors.map((factor) => (
                <div key={factor.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--space-2)" }}>
                  <span className="om-hint">
                    {factor.friendlyName || "Authenticator"} — {text("Enabled", "已启用", "有効")}
                  </span>
                  <button
                    type="button"
                    className="om-button om-button-secondary"
                    disabled={busy}
                    onClick={() => void disableFactor(factor.id)}
                  >
                    {text("Disable 2FA", "停用双重验证", "2要素認証を無効化")}
                  </button>
                </div>
              ))}
            </div>
          ) : pendingEnroll ? (
            <div style={{ display: "grid", gap: "var(--space-2)" }}>
              <p className="om-hint">
                {text(
                  "Scan this QR code in your authenticator app or enter the setup key, then enter the 6-digit code.",
                  "请使用身份验证器应用扫描二维码或输入密钥，然后输入 6 位验证码。",
                  "認証アプリでQRコードをスキャンするかセットアップキーを入力し、6桁の確認コードを入力してください。",
                )}
              </p>
              {pendingEnroll.qrCode ? (
                <Image unoptimized
                  src={pendingEnroll.qrCode}
                  alt={text("Two-factor authentication QR code", "双重验证二维码", "二要素認証QRコード")}
                  width={160}
                  height={160}
                  style={{ borderRadius: "var(--radius-md)", background: "#fff", padding: 8 }}
                />
              ) : null}
              <code style={{ fontSize: "0.8125rem", wordBreak: "break-all" }}>{pendingEnroll.secret}</code>
              <label className="om-field">
                <span className="om-label">{text("6-digit verification code", "6 位验证码", "6桁の確認コード")}</span>
                <input
                  className="om-input"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="123456"
                  value={totpCode}
                  disabled={busy}
                  onChange={(event) => setTotpCode(event.target.value)}
                />
              </label>
              <div className="om-actions-row">
                <button
                  type="button"
                  className="om-button om-button-primary"
                  disabled={busy || totpCode.trim().length < 6}
                  onClick={() => void confirmEnroll()}
                >
                  {text("Verify & enable", "验证并启用", "確認して有効化")}
                </button>
                <button
                  type="button"
                  className="om-button om-button-secondary"
                  disabled={busy}
                  onClick={() => { setPendingEnroll(null); setTotpCode(""); }}
                >
                  {text("Cancel", "取消", "キャンセル")}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="om-button om-button-secondary"
              disabled={busy}
              onClick={() => void startEnroll()}
            >
              {text("Enable 2FA", "启用双重验证", "2要素認証を有効化")}
            </button>
          )}
        </div>
      ) : null}

      {error ? <p className="om-hint" role="alert">{error}</p> : null}

      {signOutOtherSessions ? (
        <div className="om-actions-row">
          <button
            type="button"
            className="om-button om-button-secondary"
            disabled={busy}
            onClick={() => void revokeOthers()}
          >
            <LogOut size={14} />
            {text("Sign out all other devices", "退出其他所有设备", "他のすべての端末からサインアウト")}
          </button>
        </div>
      ) : null}
    </section>
  );
}

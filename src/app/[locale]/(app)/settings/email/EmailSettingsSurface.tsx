"use client";
import { ReadWithAiSenders } from "@/components/email/ReadWithAiSenders";
import { SenderImageExceptions } from "@/components/email/SenderImageExceptions";
import { useProductTransport } from "@/lib/product-transport/context";
import Link from "next/link";
import { mergeAccountDraftingPreferences } from "@/lib/email-account-preferences";
import { MailboxHelp } from "@/components/email/AccountHelp";
import { mailOAuthMessage } from "@/lib/email-provider-setup";
import { useMailAccounts } from "@/components/email/use-mail-accounts";
import { MailAccountsPanel } from "@/components/email/MailAccountsPanel";
import { Copy, Mail, RefreshCw, RotateCw, Save, Unplug } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { Route } from "next";
import { Suspense, useEffect, useId, useMemo, useState } from "react";
import type { EmailDraftingFontFamily, EmailDraftingPreferences, EmailDraftingTone, EmailProvider } from "@/lib/types";
import { EMAIL_DRAFTING_FONT_FAMILIES, EMAIL_DRAFTING_TONES, MAX_EMAIL_SIGNATURE_LENGTH, emailDraftSignatureText, emailDraftingFontLabel, emailDraftingToneLabel, normalizeEmailDraftingPreferences, resolveReplyStyle } from "@/lib/manual-email-drafting-preferences";
import { useManagerWorkspace } from "@/components/manager-workspace/ManagerWorkspaceProvider";
import { CategoryManager } from "@/components/email/CategoryManager";
import { SavedRepliesSettingsCard } from "@/components/email/SavedRepliesSettingsCard";
import { NestedBackLink } from "@/components/primitives/NestedBack";
import { draftingLanguageChoices, languageLabel, matchLanguageChoice, SettingsLanguageField } from "@/components/settings/SettingsLanguageField";
function formatRuleToken(value: string) {
  return value.replaceAll("_", " ");
}
function connectorStatusText(status: string, t: (key: string) => string) {
  if (status === "connected") return t("connector.status.connected");
  if (status === "needs_review") return t("connector.status.needsReview");
  if (status === "not_connected") return t("connector.status.notConnected");
  if (status === "coming_soon") return t("connector.status.comingSoon");
  return formatRuleToken(status);
}
export type EmailSettingsSection = "connector" | "drafting" | "categories";
export function EmailSettingsSurface({ section = "connector" }: { section?: EmailSettingsSection }) {
  return (
    <Suspense fallback={null}>
      <EmailSettingsSurfaceInner section={section} />
    </Suspense>
  );
}
const GMAIL_OAUTH_ERROR_REASONS = new Set(["auth", "config", "state", "denied", "google", "exchange", "user_mismatch"]);
function EmailSettingsSurfaceInner({ section = "connector" }: { section?: EmailSettingsSection }) {
  const { app } = useProductTransport();
  const manager = useManagerWorkspace();
  const mailAccounts=useMailAccounts();
  const t = useTranslations("settings.email");
  const locale = useLocale();
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const [gmailOAuthOutcome, setGmailOAuthOutcome] = useState<{ outcome: "connected" | "error"; reason?: string } | null>(null);
  const [mailOAuthOutcome,setMailOAuthOutcome]=useState<string|null>(null);
  const [gmailSyncActionsBack, setGmailSyncActionsBack] = useState(false);
  const [gmailPushFallback, setGmailPushFallback] = useState(false);
  const [gmailSyncToggleBusy, setGmailSyncToggleBusy] = useState(false);
  const showConnector = section === "connector";
  const gmailConnector = manager.workspace.connectors.find((connector) => connector.kind === "gmail");
  const usesGmailApi = gmailConnector?.emailAuthMethod === "oauth";
  const emailRoute = manager.workspace.emailRoute;
  const showLegacyConnector = showConnector && mailAccounts.loaded && !mailAccounts.error && !mailAccounts.enabled;
  const showForwardingCard = showLegacyConnector && Boolean(emailRoute) && !usesGmailApi;
  const showDrafting = section === "drafting";
  const titleKey = section === "drafting" ? "drafting.title" : "title";
  const descriptionKey = section === "drafting" ? "drafting.description" : "description";
  const emailConnectors = manager.workspace.connectors.filter((connector) => connector.kind === "gmail" || connector.kind === "outlook");
  const [rotateBusy, setRotateBusy] = useState(false);
  const [rotateStatus, setRotateStatus] = useState<"success" | "error" | "">("");
  const [tokenCopied, setTokenCopied] = useState(false);
  const [draftingPreferences, setDraftingPreferences] = useState<EmailDraftingPreferences>(() =>
    normalizeEmailDraftingPreferences(manager.workspace.emailDraftingPreferences)
  );
  const [draftingAccountId, setDraftingAccountId] = useState(searchParams.get("account") ?? "shared");
  const draftingAccount = mailAccounts.accounts.find(account => account.id === draftingAccountId);
  const text = (en: string, cn: string) => locale === "zh-CN" ? cn : en;
  const [selectedProfile, setSelectedProfile] = useState("default");
  const [newOverrideLanguage, setNewOverrideLanguage] = useState("");
  const languageInput = newOverrideLanguage.trim();
  const newLanguage = matchLanguageChoice(languageInput, draftingLanguageChoices, locale)
    ?? (/^[a-z]{2,3}(?:-[a-z]{2})?$/i.test(languageInput) ? languageInput.toLowerCase() : undefined);
  const selectedStyle = selectedProfile === "default"
    ? resolveReplyStyle({ ...draftingPreferences, languageOverrides: undefined }, "en")
    : resolveReplyStyle(draftingPreferences, selectedProfile);

  const signatureId = useId();
  const signatureText = selectedStyle.signatureText ?? emailDraftSignatureText(selectedStyle);

  function addLanguageProfile() {
    if (!newLanguage) return;
    setDraftingPreferences(current => ({
      ...current,
      languageOverrides: {
        ...current.languageOverrides,
        [newLanguage]: current.languageOverrides?.[newLanguage] ?? {
          closingPhrase: resolveReplyStyle(current, newLanguage).closingPhrase,
          signatureName: current.signatureName,
          ...(current.signatureText !== undefined ? { signatureText: current.signatureText } : {}),
        }
      }
    }));
    setSelectedProfile(newLanguage);
    setNewOverrideLanguage("");
  }

  function removeLanguageProfile() {
    setDraftingPreferences(current => {
      const languageOverrides = { ...current.languageOverrides };
      delete languageOverrides[selectedProfile];
      return { ...current, languageOverrides };
    });
    setSelectedProfile("default");
  }
  function setProfileField(field: "signatureText" | "greetingTemplate", value: string) {
    setDraftingPreferences(current => selectedProfile === "default"
      ? { ...current, [field]: value }
      : { ...current, languageOverrides: { ...current.languageOverrides, [selectedProfile]: { ...current.languageOverrides?.[selectedProfile], [field]: value } } });
  }
  const [draftingStatus, setDraftingStatus] = useState<"success" | "error" | "">("");
  const [draftingBusy, setDraftingBusy] = useState(false);
  const draftingPreview = useMemo(
    () =>
      [
        selectedStyle.greetingTemplate.replaceAll("{name}", selectedProfile === "ja" ? "宛先" : "Recipient"),
        "",
        selectedProfile === "ja" ? "ご連絡ありがとうございます。確認のうえ、改めてご返信いたします。" : selectedProfile === "zh" ? "感谢您的来信，我会确认后回复您。" : t("drafting.previewBody"),
        "",
        signatureText
      ]
        .filter((line) => line !== undefined)
        .join("\n"),
    [selectedProfile, selectedStyle.greetingTemplate, signatureText, t]
  );

  useEffect(() => {
    setDraftingPreferences(mergeAccountDraftingPreferences(normalizeEmailDraftingPreferences(manager.workspace.emailDraftingPreferences), draftingAccount?.draftingOverrides));
    setSelectedProfile("default");
  }, [manager.workspace.emailDraftingPreferences, draftingAccount]);

  useEffect(() => {
    const mailOutcome=searchParams.get("mail_oauth");
    // mailOAuthMessage maps unknown values to fixed copy; never render query text.
    if (mailOutcome) {
      setMailOAuthOutcome(mailOutcome);router.replace(pathname as Route);if(mailOutcome === "connected")void manager.refreshEmailSetupState();return;
    }
    const outcome = searchParams.get("gmail_oauth");
    if (outcome !== "connected" && outcome !== "error") {
      return;
    }
    const reasonParam = searchParams.get("reason") ?? undefined;
    const reason = reasonParam && GMAIL_OAUTH_ERROR_REASONS.has(reasonParam) ? reasonParam : undefined;
    setGmailOAuthOutcome({ outcome, reason });
    router.replace(pathname as Route);
    if (outcome === "connected") {
      void manager.refreshEmailSetupState();
      // Gmail and Outlook sign-in replace the app-password and forwarding
      // flow, so neither reopens the setup wizard after connecting.
    }
    // Run once when the OAuth redirect lands; the params are stripped immediately after.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const gmailConnector = manager.workspace.connectors.find((connector) => connector.kind === "gmail");
    if (!gmailConnector?.email) return;
    let cancelled = false;
    void app.emailSettings.connectors()
      .then((response) => (response.ok ? response.json() : null))
      .then((payload: { connectors?: Array<{ provider: string; gmailSyncActionsBack?: boolean; lastError?: string }> } | null) => {
        if (cancelled) return;
        const gmail = payload?.connectors?.find((connector) => connector.provider === "gmail");
        if (gmail && typeof gmail.gmailSyncActionsBack === "boolean") {
          setGmailSyncActionsBack(gmail.gmailSyncActionsBack);
        }
        setGmailPushFallback(Boolean(gmail?.lastError?.startsWith("gmail_push_")));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [manager.workspace.connectors, app]);

  async function toggleGmailSyncActionsBack(enabled: boolean) {
    if (gmailSyncToggleBusy) return;
    setGmailSyncToggleBusy(true);
    try {
      const response = await app.emailSettings.toggleGmailActions({ enabled });
      if (!response.ok) {
        setGmailSyncActionsBack((current) => !current);
        return;
      }
      setGmailSyncActionsBack(enabled);
    } catch {
      setGmailSyncActionsBack((current) => !current);
    } finally {
      setGmailSyncToggleBusy(false);
    }
  }

  async function handleRotateToken() {
    setRotateBusy(true);
    setRotateStatus("");
    try {
      await manager.rotateVerificationToken();
      setRotateStatus("success");
    } catch {
      setRotateStatus("error");
    } finally {
      setRotateBusy(false);
    }
  }

  function handleCopyToken(token: string) {
    void navigator.clipboard.writeText(token).then(() => {
      setTokenCopied(true);
      window.setTimeout(() => setTokenCopied(false), 2000);
    });
  }

  async function saveDraftingPreferences() {
    if (draftingAccountId !== "shared" && !draftingAccount) {
      setDraftingStatus("error");
      return;
    }
    setDraftingBusy(true);
    setDraftingStatus("");
    try {
      const normalized = normalizeEmailDraftingPreferences(draftingPreferences);
      if (draftingAccount) {
        const existingProfiles = draftingAccount.draftingOverrides?.languageOverrides ?? {};
        const inheritedProfiles = normalizeEmailDraftingPreferences(mergeAccountDraftingPreferences(
          normalizeEmailDraftingPreferences(manager.workspace.emailDraftingPreferences), draftingAccount.draftingOverrides,
        )).languageOverrides;
        // An inherited profile only becomes account-specific when edited.
        const languageOverrides = Object.fromEntries(Object.entries(normalized.languageOverrides ?? {}).filter(
          ([language, profile]) => existingProfiles[language] || JSON.stringify(profile) !== JSON.stringify(inheritedProfiles?.[language]),
        ));
        const response = await app.emailSettings.patchAccount(draftingAccount.id, {
          draftingOverrides: { ...normalized, languageOverrides, senderOverrides: undefined },
        });
        if (!response.ok) throw new Error("Could not save account settings.");
        await mailAccounts.refresh();
      } else await manager.patchWorkspaceSettings({ emailDraftingPreferences: normalized });
      setDraftingPreferences(normalized);
      setDraftingStatus("success");
    } catch {
      setDraftingStatus("error");
    } finally {
      setDraftingBusy(false);
    }
  }

  if (section === "categories") {
    return <><CategoryManager variant="page" /><ReadWithAiSenders /></>;
  }

  return (
    <div>
      {showConnector ? <NestedBackLink destination="settingsEmail" style={{ marginBottom: "var(--space-3)" }} /> : null}
      <h2 className="om-section-title">{t(titleKey)}</h2>
      <p className="om-hint" style={{ marginBottom: "var(--space-4)" }}>
        {t(descriptionKey)}
      </p>

      {showConnector && mailOAuthOutcome ? <p role="status" className={mailOAuthOutcome === "connected" ? "om-banner" : "om-banner om-banner-warning"}>{mailOAuthMessage(mailOAuthOutcome, manager.workspace.localePreference ?? false)}</p> : null}
      {showConnector && !mailAccounts.loaded ? (
        <p role="status" className="om-hint">
          {locale === "ja" ? "メールアカウントを読み込み中…" : text("Loading email accounts…", "正在加载邮箱账户…")}
        </p>
      ) : null}
      {showConnector ? <MailAccountsPanel accountState={mailAccounts} /> : null}
      {showConnector ? <SenderImageExceptions /> : null}
      {showConnector ? <p><Link href={"/settings/email/drafting" as Route}>{text("Manage sent-email learning and drafting defaults", "管理发件学习及草稿默认设置")}</Link></p> : null}
      {showDrafting ? <>
        <label className="om-field"><span className="om-label">{text("Settings for", "设置范围")}</span><select className="om-input" value={draftingAccountId} onChange={event => setDraftingAccountId(event.target.value)}><option value="shared">{text("Shared defaults", "共享默认设置")}</option>{mailAccounts.accounts.map(account => <option key={account.id} value={account.id}>{account.email}</option>)}</select></label>
        {draftingAccount ? <div className="om-card-soft"><p>{draftingAccount.draftingOverrides ? text("This account has custom drafting settings.", "此邮箱使用自定义草稿设置。") : text("This account inherits shared drafting defaults until you save a customization.", "此邮箱继承共享草稿默认设置，保存后可使用自定义设置。")}</p><button type="button" className="om-button om-button-secondary" disabled={draftingBusy || !draftingAccount.draftingOverrides} onClick={async () => { setDraftingBusy(true); try { const response = await app.emailSettings.patchAccount(draftingAccount.id, { draftingOverrides: null }); if (!response.ok) throw new Error(); await mailAccounts.refresh(); setDraftingStatus("success"); } catch { setDraftingStatus("error"); } finally { setDraftingBusy(false); } }}>{text("Use shared defaults", "使用共享默认设置")}</button></div> : null}
        <EmailLearningSettingsCard />
        {draftingAccountId === "shared" || draftingAccount ? (
          <SavedRepliesSettingsCard userId={manager.userId} accountId={draftingAccount?.id ?? null} accountEmail={draftingAccount?.email} />
        ) : null}
      </> : null}
      {showConnector && gmailOAuthOutcome ? (
        <div
          className={`om-banner ${gmailOAuthOutcome.outcome === "connected" ? "om-banner-info" : "om-banner-warning"}`}
          style={{ marginBottom: "var(--space-3)" }}
        >
          {gmailOAuthOutcome.outcome === "connected"
            ? t("connector.oauthConnected")
            : t(`connector.oauthError.${gmailOAuthOutcome.reason ?? "unknown"}`)}
        </div>
      ) : null}

      {showConnector && manager.emailStatus ? <div className="om-banner om-banner-warning" style={{ marginBottom: "var(--space-3)" }}>{manager.emailStatus}</div> : null}

      {showForwardingCard && emailRoute ? (
        <div className="om-card-soft" style={{ marginBottom: "var(--space-3)" }}>
          <div className="om-object-row-body">
            <div className="om-object-row-title">{t("forwarding.title")}</div>
            <div className="om-object-row-meta">{emailRoute.agentEmail}</div>
          </div>
          <span className={`om-badge ${emailRoute.forwardingVerified ? "om-badge-green" : "om-badge-amber"}`}>
            {emailRoute.forwardingVerified ? t("forwarding.verified") : t("forwarding.verificationNeeded")}
          </span>
        </div>
      ) : null}

      {showConnector && rotateStatus ? (
        <div
          className={`om-banner ${rotateStatus === "success" ? "om-banner-info" : "om-banner-warning"}`}
          style={{ marginBottom: "var(--space-3)" }}
        >
          {rotateStatus === "success" ? t("forwarding.rotateSuccess") : t("forwarding.rotateError")}
        </div>
      ) : null}

      {showForwardingCard && emailRoute && !emailRoute.forwardingVerified ? (
        <article className="om-card" style={{ marginBottom: "var(--space-3)" }}>
          <div className="om-settings-card-head">
            <div className="om-object-row-body">
              <div className="om-object-row-title">{t("forwarding.verificationToken")}</div>
              <div className="om-object-row-meta">
                <code>{emailRoute.verificationToken}</code>
              </div>
            </div>
            <div className="om-actions-row">
              <button
                type="button"
                className="om-button om-button-secondary"
                onClick={() => handleCopyToken(manager.workspace.emailRoute!.verificationToken)}
              >
                <Copy size={14} />
                {tokenCopied ? t("forwarding.copied") : t("forwarding.copyToken")}
              </button>
              <button
                type="button"
                className="om-button om-button-primary"
                disabled={rotateBusy}
                onClick={() => {
                  void handleRotateToken();
                }}
              >
                <RotateCw size={14} />
                {t("forwarding.rotateToken")}
              </button>
            </div>
          </div>
        </article>
      ) : null}

      {showDrafting ? <article className="om-card" style={{ marginBottom: "var(--space-3)" }}>
        <h3 className="om-section-title">{t("drafting.signatureProfiles")}</h3>
        {draftingStatus ? (
          <div
            role={draftingStatus === "success" ? "status" : "alert"}
            className={`om-banner ${draftingStatus === "success" ? "om-banner-info" : "om-banner-warning"}`}
            style={{ marginTop: "var(--space-3)" }}
          >
            {draftingStatus === "success" ? t("drafting.saved") : t("drafting.saveError")}
          </div>
        ) : null}
        <div className="om-object-form" style={{ marginTop: "var(--space-3)" }}>
          <label className="om-field">
            <span className="om-label">{t("drafting.signatureProfile")}</span>
            <select className="om-input" value={selectedProfile} onChange={event => setSelectedProfile(event.target.value)}>
              <option value="default">{t("drafting.defaultProfile")}</option>
              {Object.keys(draftingPreferences.languageOverrides ?? {}).map(language =>
                <option key={language} value={language}>{languageLabel(language, locale)}</option>
              )}
            </select>
          </label>
          <p className="om-hint">{t("drafting.profileHint")}</p>
          <div className="om-settings-language-add">
            <SettingsLanguageField label={t("drafting.profileLanguage")} value={newOverrideLanguage}
              onChange={setNewOverrideLanguage} choices={draftingLanguageChoices} disabled={draftingBusy}
              describedBy="drafting-language-help" />
            <button className="om-button om-button-secondary" type="button"
              disabled={draftingBusy || !newLanguage} onClick={addLanguageProfile}>
              {t("drafting.addLanguage")}
            </button>
            {selectedProfile !== "default" ? (
              <button className="om-button om-button-secondary" type="button"
                disabled={draftingBusy} onClick={removeLanguageProfile}>
                {t("drafting.removeLanguage")}
              </button>
            ) : null}
          </div>
          <p className="om-hint" id="drafting-language-help">{t("drafting.languageHint")}</p>
          {selectedProfile !== "default" ? <p className="om-hint">{t("drafting.sharedFormatting")}</p> : null}
          <div className="om-field">
            <label className="om-label" htmlFor={signatureId}>{t("drafting.signatureText")}</label>
            <textarea id={signatureId} className="om-input" rows={5} maxLength={MAX_EMAIL_SIGNATURE_LENGTH}
              aria-describedby={signatureId + "-hint"}
              value={signatureText} onChange={event => setProfileField("signatureText", event.target.value)} />
            <span className="om-hint" id={signatureId + "-hint"}>{t("drafting.signatureTextHint")}</span>
          </div>
          <div className="om-object-form-grid">
            <label className="om-field">
              <span className="om-label">{t("drafting.tone")}</span>
              <select
                className="om-input"
                value={draftingPreferences.tone}
                onChange={(event) =>
                  setDraftingPreferences((current) => ({ ...current, tone: event.target.value as EmailDraftingTone }))
                }
              >
                {EMAIL_DRAFTING_TONES.map((tone) => (
                  <option value={tone} key={tone}>
                    {t(`drafting.tones.${tone}`, { fallback: emailDraftingToneLabel(tone) })}
                  </option>
                ))}
              </select>
            </label>
            <label className="om-field">
              <span className="om-label">{t("drafting.fontFamily")}</span>
              <select
                className="om-input"
                value={draftingPreferences.fontFamily}
                onChange={(event) =>
                  setDraftingPreferences((current) => ({ ...current, fontFamily: event.target.value as EmailDraftingFontFamily }))
                }
              >
                {EMAIL_DRAFTING_FONT_FAMILIES.map((fontFamily) => (
                  <option value={fontFamily} key={fontFamily}>
                    {t(`drafting.fonts.${fontFamily}`, { fallback: emailDraftingFontLabel(fontFamily) })}
                  </option>
                ))}
              </select>
            </label>
            <label className="om-field">
              <span className="om-label">{t("drafting.fontSize")}</span>
              <input
                className="om-input"
                type="number"
                min={12}
                max={18}
                value={draftingPreferences.fontSizePx}
                onChange={(event) => setDraftingPreferences((current) => ({ ...current, fontSizePx: Number(event.target.value) }))}
              />
            </label>
          </div>
          {selectedProfile !== "default" ? (
            <label className="om-field">
              <span className="om-label">{t("drafting.greetingLabel")}</span>
              <input className="om-input" value={draftingPreferences.languageOverrides?.[selectedProfile]?.greetingTemplate ?? selectedStyle.greetingTemplate} onChange={event => setProfileField("greetingTemplate", event.target.value)} />
              <span className="om-hint">{t("drafting.greetingHint", { name: "{name}" })}</span>
            </label>
          ) : null}
          <div className="om-email-signature-preview">
            <span className="om-label">{t("drafting.previewTitle")}</span>
            <pre
              style={{
                fontFamily:
                  draftingPreferences.fontFamily === "system"
                    ? "inherit"
                    : draftingPreferences.fontFamily === "times_new_roman"
                      ? "'Times New Roman', Times, serif"
                      : draftingPreferences.fontFamily,
                fontSize: `${draftingPreferences.fontSizePx}px`
              }}
            >
              {draftingPreview}
            </pre>
          </div>
          <div className="om-actions-row">
            <button
              type="button"
              className="om-button om-button-primary"
              disabled={draftingBusy || (draftingAccountId !== "shared" && !draftingAccount)}
              onClick={() => {
                void saveDraftingPreferences();
              }}
            >
              <Save size={14} />
              {t("drafting.save")}
            </button>
          </div>
        </div>
      </article> : null}

      {showLegacyConnector ? <div className="om-object-list">
        {emailConnectors.map((connector) => {
          const provider = connector.kind as EmailProvider;
          const form = manager.emailForms[provider];
          const connected = connector.status === "connected";
          return (
            <article className="om-card" key={connector.id}>
              <div className="om-settings-card-head">
                <div className="om-brand-mark-icon"><Mail size={18} /></div>
                <div className="om-object-row-body">
                  <div className="om-object-row-title">{connector.label}</div>
                  <div className="om-object-row-meta">{connector.description}</div>
                </div>
                <span className={`om-badge ${connected ? "om-badge-green" : connector.status === "needs_review" ? "om-badge-red" : "om-badge-muted"}`}>
                  {connectorStatusText(connector.status, t)}
                </span>
              </div>

              {connected ? (
                provider === "gmail" ? (
                  <div className="om-object-form" style={{ marginTop: "var(--space-3)" }}>
                    {connector.email ? (
                      <div className="om-object-row-meta">{t("connector.connectedAs", { email: connector.email })}</div>
                    ) : null}
                    {gmailPushFallback ? (
                      <div className="om-banner om-banner-warning" style={{ marginTop: "var(--space-3)" }}>
                        {t("connector.pushFallback")}
                      </div>
                    ) : null}
                    <label className="om-field om-field-inline" style={{ marginTop: "var(--space-3)" }}>
                      <input
                        type="checkbox"
                        checked={gmailSyncActionsBack}
                        disabled={gmailSyncToggleBusy}
                        onChange={(event) => toggleGmailSyncActionsBack(event.target.checked)}
                      />
                      <span className="om-label">{t("connector.syncActionsBack")}</span>
                      <MailboxHelp topic="gmailSync" />
                    </label>
                    <div className="om-actions-row">
                      <button
                        type="button"
                        className="om-button om-button-secondary"
                        disabled={manager.emailBusy}
                        onClick={() => window.location.assign("/api/email/connectors/gmail/oauth/authorize")}
                      >
                        <RefreshCw size={14} />
                        {t("connector.reconnectGoogle")}
                      </button>
                      <button
                        type="button"
                        className="om-button om-button-secondary"
                        disabled={manager.emailBusy}
                        onClick={() => manager.disconnectEmailConnector(provider)}
                      >
                        <Unplug size={14} />
                        {t("connector.disconnect")}
                      </button>
                    </div>
                  </div>
                ) : (
                <div className="om-object-form" style={{ marginTop: "var(--space-3)" }}>
                  <p className="om-hint" style={{ margin: "0 0 var(--space-3)" }}>
                    {t("connector.forwardingActionsLocalOnly")}
                  </p>
                  <label className="om-field">
                    <span className="om-label">{t("connector.fromEmail")}</span>
                    <input className="om-input" value={form.fromEmail} onChange={(event) => manager.updateEmailForm(provider, "fromEmail", event.target.value)} />
                  </label>
                  <label className="om-field">
                    <span className="om-label">{t("connector.smtpUsername")}</span>
                    <input className="om-input" value={form.smtpUsername} onChange={(event) => manager.updateEmailForm(provider, "smtpUsername", event.target.value)} />
                  </label>
                  <label className="om-field">
                    <span className="om-label">{t("connector.appPassword")}</span>
                    <input className="om-input" type="password" value={form.smtpPassword} onChange={(event) => manager.updateEmailForm(provider, "smtpPassword", event.target.value)} />
                  </label>
                  <div className="om-actions-row">
                    <button
                      type="button"
                      className="om-button om-button-primary"
                      disabled={manager.emailBusy || !form.fromEmail || !form.smtpUsername || !form.smtpPassword}
                      onClick={() => manager.saveEmailConnector(provider)}
                    >
                      <RefreshCw size={14} />
                      {t("connector.verifySmtp")}
                    </button>
                    <button
                      type="button"
                      className="om-button om-button-secondary"
                      disabled={manager.emailBusy}
                      onClick={() => manager.disconnectEmailConnector(provider)}
                    >
                      <Unplug size={14} />
                      {t("connector.disconnect")}
                    </button>
                  </div>
                </div>
                )
              ) : (
                <div className="om-actions-row" style={{ marginTop: "var(--space-3)" }}>
                  <button type="button" className="om-button om-button-primary" disabled={manager.emailBusy} onClick={() => manager.openEmailWizard(provider)}>
                    {t("connector.setUp", { label: connector.label })}
                  </button>
                </div>
              )}
            </article>
          );
        })}
      </div> : null}

    </div>
  );
}
type EmailLearningDashboard = {
  settings: { enabled: boolean; style_enabled: boolean; policy_accepted_at: string | null };
  profiles: Array<{ language: string; guidance: string; sample_count: number }>;
  activities: Array<{ id: string; summary: string; occurred_at: string }>;
  observationCount: number;
  evidence: Array<{ id: string; source_kind: string; email_message_id: string | null; draft_id: string | null; source_sent_at: string }>;
};
function EmailLearningSettingsCard() {
  const { app } = useProductTransport();
  const locale = useLocale();
  const accounts = useMailAccounts();
  const [pendingSources, setPendingSources] = useState<Record<string, boolean>>({});
  const text = (en: string, cn: string) => locale === "zh-CN" ? cn : en;
  async function setSource(id: string, enabled: boolean) {
    setPendingSources(current => ({ ...current, [id]: enabled }));
    setBusy(true); setError("");
    try { const response = await app.emailSettings.patchAccount(id, { learningSourceEnabled: enabled }); if (!response.ok) throw new Error(text("Could not update learning source. Retry when the account is idle.", "无法更新学习来源，请在邮箱空闲时重试。")); await accounts.refresh(); } catch (error) { setError(error instanceof Error ? error.message : text("Could not save.", "无法保存。")); } finally { setBusy(false); setPendingSources(current => { const next = { ...current }; delete next[id]; return next; }); }
  }
  const [dashboard, setDashboard] = useState<EmailLearningDashboard | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editingProfile, setEditingProfile] = useState<{ language: string; guidance: string } | null>(null);

  const load = async () => {
    const response = await app.emailSettings.learning.read();
    const payload = await response.json().catch(() => ({})) as EmailLearningDashboard & { error?: string };
    if (!response.ok) throw new Error(payload.error ?? "Could not load sent-email learning.");
    setDashboard(payload);
  };

  function loadDashboard() {
    setError("");
    void load().catch(cause => setError(cause instanceof Error ? cause.message : String(cause)));
  }

  useEffect(loadDashboard, []);

  async function patch(input: Record<string, unknown>) {
    setBusy(true); setError("");
    try {
      const response = await app.emailSettings.learning.patch(input);
      const payload = await response.json().catch(() => ({})) as EmailLearningDashboard & { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Could not update sent-email learning.");
      setDashboard(payload);
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return false;
    } finally { setBusy(false); }
  }

  async function saveProfile() {
    if (!editingProfile) return;
    if (await patch({ profile: editingProfile })) setEditingProfile(null);
  }
  async function forget(language?: string) {
    if (!language && !window.confirm("Forget all derived sent-email activity and writing profiles? Your original emails stay in Inbox.")) return;
    setBusy(true); setError("");
    try {
      const response = await app.emailSettings.learning.forget(language);
      const payload = await response.json().catch(() => ({})) as EmailLearningDashboard & { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Could not forget sent-email learning.");
      setDashboard(payload);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }

  return <article className="om-card" style={{ marginBottom: "var(--space-3)" }}>
    <div className="om-settings-card-head"><div className="om-object-row-body"><div className="om-object-row-title">{text("Learn from sent email", "从已发送邮件学习")}</div><div className="om-object-row-meta">{text("Share learned writing style across accounts. Only selected, enabled accounts with automatic AI assistance contribute. Turning learning off keeps existing derived data; Forget removes it.", "跨邮箱共享学到的写作风格。仅选中的、已启用且开启自动 AI 辅助的邮箱提供学习数据。关闭学习会保留现有衍生数据；忘记会删除数据。")}</div></div></div>
    {error ? <div className="om-banner om-banner-warning" role="alert" style={{ marginTop: "var(--space-3)" }}>{error}</div> : null}
    {!dashboard ? error ? (
      <button type="button" className="om-button om-button-secondary" onClick={loadDashboard}>
        {locale === "ja" ? "再試行" : text("Try again", "重试")}
      </button>
    ) : <div className="om-object-row-meta" role="status" style={{ marginTop: "var(--space-3)" }}>{text("Loading sent-email learning…", "正在加载发件学习…")}</div> : <div style={{ marginTop: "var(--space-3)" }}>
      {!dashboard.settings.policy_accepted_at ? <div className="om-banner om-banner-info">{text("Choose which accounts may contribute sent mail, then enable learning. Derived context can help across your workspace; writing profiles apply to email drafts. Historical mail is not automatically processed.", "选择允许提供已发送邮件的邮箱，再启用学习。衍生信息可用于工作区，写作风格用于邮件草稿。不会自动处理历史邮件。")}<div style={{ marginTop: "var(--space-2)" }}><button type="button" className="om-button om-button-primary" disabled={busy} onClick={() => void patch({ acceptPolicy: true, enabled: true, styleEnabled: true })}>{text("Turn on sent-email learning", "启用发件学习")}</button></div></div> : <>
        <label className="om-field" style={{ marginBottom: "var(--space-2)" }}><span className="om-label">{text("Sent-email context", "发件上下文")}</span><select className="om-input" value={dashboard.settings.enabled ? "on" : "off"} disabled={busy} onChange={(event) => void patch({ enabled: event.target.value === "on" })}><option value="on">{text("On — remember safe details and recent activity", "开启 — 记住安全信息及近期活动")}</option><option value="off">{text("Off — stop new learning", "关闭 — 停止新学习")}</option></select></label>
        <label className="om-field"><span className="om-label">{text("Language-aware writing profiles", "按语言应用写作风格")}</span><select className="om-input" value={dashboard.settings.style_enabled ? "on" : "off"} disabled={busy} onChange={(event) => void patch({ styleEnabled: event.target.value === "on" })}><option value="on">{text("On — use profiles in matching-language email drafts", "开启 — 在对应语言的草稿中应用风格")}</option><option value="off">{text("Off — keep profiles but do not apply them", "关闭 — 保留风格但不应用")}</option></select></label>
      </>}
      <fieldset className="om-account-learning-sources"><legend>{text("Accounts to learn from", "学习来源邮箱")} <MailboxHelp topic="learningSources" /></legend>{accounts.accounts.map(account => <label key={account.id} className="om-mailbox-action-toggle"><input type="checkbox" checked={pendingSources[account.id] ?? account.learningSourceEnabled === true} disabled={busy} onChange={event => void setSource(account.id, event.target.checked)} />{account.email}{account.enabled === false || account.aiEnabled === false || account.status !== "connected" ? <span className="quiet"> · {text("Learning paused", "学习已暂停")}</span> : null}</label>)}</fieldset>
      <div className="om-object-row-meta" style={{ marginTop: "var(--space-3)" }}>{text(`${dashboard.observationCount} sent messages observed. Recent activity expires after 90 days.`, `已观察 ${dashboard.observationCount} 封已发送邮件，近期活动将在 90 天后过期。`)}</div>
      {dashboard.evidence.length ? <details style={{ marginTop: "var(--space-2)" }}><summary className="om-object-row-meta">{text("Inspect source evidence", "查看来源证据")}</summary><ul className="om-object-row-meta" style={{ margin: "var(--space-2) 0 0", paddingInlineStart: "var(--space-4)" }}>{dashboard.evidence.map((item) => <li key={item.id}>{item.source_kind === "gmail_sent" ? "Gmail SENT" : item.source_kind === "provider_sent" ? text("Provider sent mail", "服务商已发邮件") : text("Albarque sent draft", "Albarque 已发草稿")} · {new Date(item.source_sent_at).toLocaleDateString()}</li>)}</ul></details> : null}
      {dashboard.profiles.map((profile) => <div key={profile.language} className="om-card-soft" style={{ marginTop: "var(--space-2)" }}><div className="om-object-row-title">{languageLabel(profile.language, locale)} {text("writing profile", "写作风格")}</div>{editingProfile?.language === profile.language ? <><textarea className="om-input" aria-label={`${profile.language} writing profile guidance`} value={editingProfile.guidance} disabled={busy} style={{ marginTop: "var(--space-2)", minHeight: 88 }} onChange={(event) => setEditingProfile({ ...editingProfile, guidance: event.target.value })} /><div className="om-actions-row" style={{ marginTop: "var(--space-2)" }}><button type="button" className="om-button om-button-primary om-button-small" disabled={busy} onClick={() => void saveProfile()}>{text("Save", "保存")}</button><button type="button" className="om-button om-button-secondary om-button-small" disabled={busy} onClick={() => setEditingProfile(null)}>{text("Cancel", "取消")}</button></div></> : <><div className="om-object-row-meta">{profile.guidance}</div><div className="om-actions-row" style={{ marginTop: "var(--space-2)" }}><button type="button" className="om-button om-button-secondary om-button-small" disabled={busy} onClick={() => setEditingProfile({ language: profile.language, guidance: profile.guidance })}>{text("Edit", "编辑")}</button><button type="button" className="om-button om-button-secondary om-button-small" disabled={busy} onClick={() => void forget(profile.language)}>{text("Reset", "重置")} {languageLabel(profile.language, locale)}</button></div></>}</div>)}
      <button type="button" className="om-button om-button-secondary" disabled={busy} style={{ marginTop: "var(--space-3)" }} onClick={() => void forget()}>{text("Forget all derived sent-email data", "忘记所有发件学习衍生数据")}</button>
    </div>}
  </article>;
}

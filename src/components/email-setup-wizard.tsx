"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { useEffect, useState } from "react";
import { CheckCircle2, ChevronDown, Copy, ExternalLink, Mail, RefreshCw } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { MailAccountsPanel } from "./email/MailAccountsPanel";
import { useMailAccounts } from "./email/use-mail-accounts";
import { mailAvailabilityMessage } from "@/lib/email-provider-setup";
import type { EmailForwardingConfirmationSummary, EmailProvider, EmailSettingsSummary } from "@/lib/types";
import { detectProviderFromEmail, isInfluencerOrWorkEmail } from "@/lib/email-provider-detection";
import { getAlbarquePublicOrigin } from "@/lib/host-routing";
type EmailSetupWizardProps = {
  open: boolean;
  busy: boolean;
  forwardingConfirmation?: EmailForwardingConfirmationSummary | null;
  initialProvider?: EmailProvider;
  initialStep?: EmailSetupWizardStep;
  connectorAuthMethod?: "smtp" | "oauth";
  refreshing?: boolean;
  status: string;
  authEmail?: string;
  onClose: () => void;
  onRefreshForwardingConfirmation?: () => void;
  onSave: (provider: EmailProvider, fromEmail: string, appPassword: string) => void;
  onSendTestEmail: () => void | Promise<void>;
  route?: EmailSettingsSummary["route"];
};
const STEP_KEYS = ["choose", "credentials", "verify", "forward"] as const;
export type EmailSetupWizardStep = 0 | 1 | 2 | 3;
export function EmailSetupWizard({
  open,
  busy,
  forwardingConfirmation,
  initialProvider,
  initialStep,
  connectorAuthMethod,
  status,
  authEmail,
  onClose,
  onRefreshForwardingConfirmation,
  onSendTestEmail,
  route
}: EmailSetupWizardProps) {
  const { emailTools } = useProductTransport();
  const t = useTranslations("emailSetupWizard");
  const locale = useLocale();
  const privacyPolicyUrl = new URL("/privacy", getAlbarquePublicOrigin()).toString();
  const detected = detectProviderFromEmail(authEmail);
  const isWorkEmail = isInfluencerOrWorkEmail(authEmail);
  const [step, setStep] = useState<EmailSetupWizardStep>(initialStep ?? 0);
  const [provider, setProvider] = useState<EmailProvider>(initialProvider ?? detected ?? "gmail");
  const [confirmedUseAuthEmail, setConfirmedUseAuthEmail] = useState(true);
  const [fromEmail, setFromEmail] = useState(authEmail ?? "");
  const mailAccounts = useMailAccounts(open);
  const [copyState, setCopyState] = useState<"idle" | "copied">("idle");
  const [lastCheckedAt, setLastCheckedAt] = useState<Date | null>(null);
  const [openCards, setOpenCards] = useState<Set<number>>(new Set([0]));
  const [manualFallback, setManualFallback] = useState(false);
  const [testEmailSentAt, setTestEmailSentAt] = useState<Date | null>(null);
  const [forwardingAddressSelected, setForwardingAddressSelected] = useState(false);
  const [gmailSettingsSaved, setGmailSettingsSaved] = useState(false);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [inboundMessages, setInboundMessages] = useState<Array<{ id: string; sender: string; subject: string; received_at: string }>>([]);
  const [diagnosticsLoading, setDiagnosticsLoading] = useState(false);
  // Gmail OAuth connectors read the inbox directly via the Gmail API; they
  // do not depend on forwarding being verified. SMTP-based gmail still
  // needs the forwarding step, so the wizard derives this from the active
  // connector's auth method rather than from the provider name alone.
  const useGmailApi = provider === "gmail" && connectorAuthMethod === "oauth";

  useEffect(() => {
    if (open) {
      setStep(initialStep ?? 0);
      setProvider(initialProvider ?? detected ?? "gmail");
      setFromEmail(authEmail ?? "");
      setConfirmedUseAuthEmail(true);
      setLastCheckedAt(null);
      setOpenCards(new Set((initialStep ?? 0) === 3 ? [1] : [0]));
      setManualFallback(false);
      setTestEmailSentAt(null);
      setForwardingAddressSelected(false);
      setGmailSettingsSaved(false);
      return;
    }

    if (!open) {
      setStep(0);
      setLastCheckedAt(null);
      setOpenCards(new Set([0]));
      setManualFallback(false);
      setTestEmailSentAt(null);
      setForwardingAddressSelected(false);
      setGmailSettingsSaved(false);
    }
  }, [authEmail, detected, initialProvider, initialStep, open]);

  useEffect(() => {
    if (!open || !route?.forwardingVerified) {
      return;
    }
    const seenKey = `albarque.welcome.seen.${route.agentEmail ?? ""}`;
    if (typeof window !== "undefined" && window.localStorage.getItem(seenKey)) {
      return;
    }
    let cancelled = false;
    emailTools.setup.welcome()
      .then((outcome) => (outcome.ok ? outcome.value : null))
      .then((payload: { ok?: boolean } | null) => {
        if (cancelled) return;
        if (payload?.ok && typeof window !== "undefined") {
          window.localStorage.setItem(seenKey, new Date().toISOString());
        }
      })
      .catch(() => {
        // Welcome is best-effort; failures are non-fatal.
      });
    return () => {
      cancelled = true;
    };
  }, [open, route?.agentEmail, route?.forwardingVerified, emailTools]);



  if (!open) {
    return null;
  }

  if (mailAccounts.enabled && step < 2) {
    return <div className="wizard-modal-overlay" onClick={event => { if (event.target === event.currentTarget) onClose(); }}><div className="wizard-modal" role="dialog" aria-modal="true" aria-label={t("title")}>
      <div className="brand-header"><h2>{t("title")}</h2><button type="button" className="secondary-button" onClick={onClose}>{locale.startsWith("zh") ? "关闭" : "Close"}</button></div>
      <MailAccountsPanel initiallyAdding initialProvider={initialProvider ?? detected ?? "gmail"} accountState={mailAccounts} />
    </div></div>;
  }

  const usingAuthEmail = confirmedUseAuthEmail && authEmail;
  const canGoToCredentials = !!fromEmail && (usingAuthEmail || step >= 0);
  const canVerifyForwarding = forwardingAddressSelected && gmailSettingsSaved;

  function goNext() {
    if (step === 0) {
      if (confirmedUseAuthEmail && authEmail) {
        setFromEmail(authEmail);
      }
      setStep(1);
    } else if (step === 1) {
      if (provider === "gmail") {
        window.location.assign("/api/email/connectors/gmail/oauth/authorize");
        return;
      }
      if (mailAccounts.providers.outlook?.available) {
        window.location.assign("/api/email/accounts/oauth/authorize?provider=outlook");
      }
    } else if (step === 2) {
      setOpenCards(new Set([1]));
      setStep(3);
    }
  }

  function goBack() {
    if (step === 0) {
      return;
    }
    setStep((step - 1) as EmailSetupWizardStep);
  }

  function copyToClipboard(text: string) {
    void navigator.clipboard.writeText(text).then(() => {
      setCopyState("copied");
      setTimeout(() => setCopyState("idle"), 2000);
    });
  }

  function closeWizard() {
    setStep(0);
    setLastCheckedAt(null);
    setOpenCards(new Set([0]));
    setTestEmailSentAt(null);
    setForwardingAddressSelected(false);
    setGmailSettingsSaved(false);
    onClose();
  }

  function toggleCard(index: number) {
    setOpenCards((prev) => {
      const next = new Set(prev);
      if (next.has(index)) {
        next.delete(index);
      } else {
        next.add(index);
      }
      return next;
    });
  }

  function formatLastChecked(date: Date | null): string {
    if (!date) return "";
    const seconds = Math.floor((Date.now() - date.getTime()) / 1000);
    if (seconds < 5) return t("lastCheckedJustNow");
    if (seconds < 60) return t("lastCheckedSecondsAgo", { seconds });
    return t("lastCheckedMinutesAgo", { minutes: Math.floor(seconds / 60) });
  }

  async function loadInboundMessages() {
    setDiagnosticsLoading(true);
    try {
      const response = await emailTools.setup.inboundLog();
      if (!response.ok) throw new Error();
      const data = response.value;
      setInboundMessages(data.messages);
    } catch {
      setInboundMessages([]);
    } finally {
      setDiagnosticsLoading(false);
    }
  }

  async function toggleDiagnostics() {
    if (!showDiagnostics) {
      await loadInboundMessages();
    }
    setShowDiagnostics(!showDiagnostics);
  }

  function checkForwardingStatus() {
    onRefreshForwardingConfirmation?.();
    setLastCheckedAt(new Date());
  }

  async function sendTestEmail() {
    await onSendTestEmail();
    setTestEmailSentAt(new Date());
  }

  function renderGmailForwardingSettingsLink() {
    return (
      <a
        className="wizard-primary-link"
        href="https://mail.google.com/mail/u/0/#settings/fwdandpop"
        rel="noopener noreferrer"
        target="_blank"
      >
        <ExternalLink size={16} aria-hidden />
        {t("openGmailForwarding")}
      </a>
    );
  }

  function renderDiagnostics(emptyMessage: string) {
    return (
      <div className="wizard-diagnostics">
        <button
          className="wizard-diagnostics-toggle"
          onClick={() => {
            void toggleDiagnostics();
          }}
          type="button"
        >
          {showDiagnostics ? t("diagnosticsToggleHide") : t("diagnosticsToggleShow")}
        </button>
        {showDiagnostics && (
          <div className="wizard-diagnostics-content">
            {diagnosticsLoading ? (
              <p className="wizard-step-desc">{t("diagnosticsLoading")}</p>
            ) : inboundMessages.length === 0 ? (
              <p className="wizard-step-desc">{emptyMessage}</p>
            ) : (
              <ul className="wizard-diagnostics-list">
                {inboundMessages.map((msg) => (
                  <li key={msg.id}>
                    <strong>{msg.subject}</strong>
                    <br />
                    <span className="wizard-step-desc">
                      {t("diagnosticsFrom", { sender: msg.sender })}
                    </span>
                    <br />
                    <span className="wizard-step-desc">
                      {new Date(msg.received_at).toLocaleString(locale)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    );
  }

  function renderTestEmailControl() {
    if (testEmailSentAt && route?.agentEmail) {
      return (
        <div className="wizard-test-pending">
          <div className="wizard-countdown">
            <div className="dot-pulse" aria-hidden />
            <span>{t("testEmailWaiting")}</span>
          </div>
          <p className="wizard-step-desc">
            {t.rich("testEmailSentBody", {
              address: () => <strong>{route.agentEmail}</strong>
            })}
          </p>
          <p className="wizard-step-desc">
            {t("testEmailSentHelp")}
          </p>
          <div className="wizard-check-row">
            <button
              className="secondary-button"
              disabled={busy}
              onClick={checkForwardingStatus}
              type="button"
            >
              <RefreshCw size={14} aria-hidden />
              {t("checkForwardingStatus")}
            </button>
            {lastCheckedAt && (
              <span className="wizard-last-checked">
                {t("lastChecked", { time: formatLastChecked(lastCheckedAt) })}
              </span>
            )}
          </div>
          {renderDiagnostics(t("diagnosticsEmptyAfterTest"))}
        </div>
      );
    }

    return (
      <button
        className="connect-button wizard-full-button"
        disabled={busy || !canVerifyForwarding}
        onClick={() => {
          void sendTestEmail();
        }}
        type="button"
      >
        {busy ? (
          <>
            <RefreshCw size={14} className="wizard-spin" aria-hidden />
            {t("sendTestButtonBusy")}
          </>
        ) : (
          t("sendTestButtonIdle")
        )}
      </button>
    );
  }

  return (
    <div aria-modal="true" className="wizard-modal-overlay" role="dialog" onClick={event => { if (event.target === event.currentTarget) closeWizard(); }}>
      <div className="wizard-modal">
        <div className="brand-header">
          <div className="brand-mark">
            <Mail size={22} aria-hidden />
          </div>
          <div>
            <p className="eyebrow">{t("eyebrow")}</p>
            <h1>{t("title")}</h1>
          </div>
          <button
            aria-label={t("close")}
            className="wizard-close"
            onClick={closeWizard}
            type="button"
          >
            ×
          </button>
        </div>

        <div className="bootstrap-progress" aria-label={t("eyebrow")}>
          {STEP_KEYS.map((key, index) => {
            const label = t(`stepLabels.${key}`);
            return (
              <button
                className={index === step ? "step-pill active" : index < step ? "step-pill done" : "step-pill"}
                disabled={index > step}
                key={key}
                onClick={() => index < step && setStep(index as EmailSetupWizardStep)}
                type="button"
              >
                <span>{index + 1}</span>
                {label}
              </button>
            );
          })}
        </div>

        {step === 0 ? (
          <div className="wizard-step">
            <p className="quiet">
              {t("intro")}
            </p>
            {detected ? (
              <div className="wizard-detected">
                <CheckCircle2 size={18} aria-hidden />
                <span>
                  {detected === "gmail"
                    ? t.rich("detectedGmail", { email: () => <strong>{authEmail}</strong> })
                    : t.rich("detectedOutlook", { email: () => <strong>{authEmail}</strong> })}
                </span>
              </div>
            ) : null}
            {!isWorkEmail ? (
              <p className="wizard-warning">
                {t("personalEmailWarning")}
              </p>
            ) : null}
            <div className="wizard-provider-grid">
              <button
                aria-pressed={provider === "gmail"}
                className={provider === "gmail" ? "choice-card active" : "choice-card"}
                onClick={() => setProvider("gmail")}
                type="button"
              >
                <strong>{t("providerGmail")}</strong>
                <small>{t("gmailOption")}</small>
              </button>
              <button
                aria-pressed={provider === "outlook"}
                className={provider === "outlook" ? "choice-card active" : "choice-card"}
                onClick={() => setProvider("outlook")}
                type="button"
              >
                <strong>{t("providerOutlook")}</strong>
                <small>{t("outlookOption")}</small>
              </button>
            </div>
            {authEmail ? (
              <label className="wizard-checkbox">
                <input
                  checked={confirmedUseAuthEmail}
                  onChange={(event) => {
                    setConfirmedUseAuthEmail(event.target.checked);
                    if (event.target.checked) {
                      setFromEmail(authEmail);
                    } else {
                      setFromEmail("");
                    }
                  }}
                  type="checkbox"
                />
                <span>{t("useAuthEmail", { email: authEmail })}</span>
              </label>
            ) : null}
            {!confirmedUseAuthEmail ? (
              <label>
                {t("emailLabel")}
                <input
                  onChange={(event) => setFromEmail(event.target.value)}
                  placeholder={provider === "gmail" ? t("emailPlaceholderGmail") : t("emailPlaceholderOutlook")}
                  type="email"
                  value={fromEmail}
                />
              </label>
            ) : null}
          </div>
        ) : null}

        {step === 1 ? (
          <div className="wizard-step">
            {provider === "gmail" ? (
              <>
                <p className="quiet">
                  {t("oauthHelpGmail")}
                </p>
                <p className="quiet">
                  {t.rich("oauthPrivacyBody", {
                    privacyLink: (chunks) => <a href={privacyPolicyUrl}>{chunks}</a>
                  })}
                </p>
                <div className="wizard-guide">
                  <p className="guide-title">{t("oauthHowTitle")}</p>
                  <ol>
                    <li>{t("oauthSteps.0")}</li>
                    <li>{t("oauthSteps.1")}</li>
                    <li>{t("oauthSteps.2")}</li>
                  </ol>
                </div>
              </>
            ) : (
              <>
                <p className="quiet">{locale.startsWith("zh") ? "使用 Microsoft 登录并授权邮箱访问，无需应用密码。" : "Sign in with Microsoft and approve mailbox access. No app password is needed."}</p>
                <p role="status">{mailAvailabilityMessage(mailAccounts.providers.outlook, locale.startsWith("zh"))}</p>
              </>
            )}
          </div>
        ) : null}

        {step === 2 ? (
          <div className="wizard-step">
            <div className="wizard-verify">
              {busy ? (
                <>
                  <div className="wizard-spinner" aria-hidden />
                  <p>{provider === "gmail" ? t("verifyingSmtpGmail") : t("verifyingSmtpOutlook")}</p>
                </>
              ) : status ? (
                <>
                  <p className="wizard-status-error">{status}</p>
                  <p className="quiet">
                    {t("verifyFailedHint")}
                  </p>
                </>
              ) : (
                <>
                  <CheckCircle2 className="wizard-success-icon" size={48} aria-hidden />
                  <h2>{t("connectedTitle")}</h2>
                  <p>
                    {t("connectedBody")}
                  </p>
                </>
              )}
            </div>
          </div>
        ) : null}

        {step === 3 ? (
          <div className="wizard-step">
            {useGmailApi ? (
              <>
                <p className="wizard-step-title">{t("gmailApiConnectedTitle")}</p>
                <p className="wizard-step-desc">{t("gmailApiConnectedBody")}</p>
                <button
                  className="connect-button wizard-full-button"
                  onClick={closeWizard}
                  type="button"
                >
                  {t("buttons.done")}
                </button>
              </>
            ) : route ? (
              <>
                <p className="wizard-step-desc">{t("forwardingActionsLocalOnly")}</p>
                <div className="wizard-accordion">
                  {/* Card 1: Sending connected */}
                <div className={`wizard-step-card ${openCards.has(0) ? "open" : ""}`}>
                  <button
                    className="wizard-step-header"
                    onClick={() => toggleCard(0)}
                    type="button"
                  >
                    <div className="wizard-step-badge done">
                      <CheckCircle2 size={14} aria-hidden />
                    </div>
                    <span className="wizard-step-title">{t("cardSendingTitle")}</span>
                    <ChevronDown
                      size={18}
                      className={`wizard-step-chevron ${openCards.has(0) ? "open" : ""}`}
                      aria-hidden
                    />
                  </button>
                  {openCards.has(0) && (
                    <div className="wizard-step-body">
                      <p className="wizard-step-desc">
                        {t("cardSendingBody")}
                      </p>
                    </div>
                  )}
                </div>

                {/* Card 2: Copy Address */}
                <div className={`wizard-step-card ${openCards.has(1) ? "open" : ""}`}>
                  <button
                    className="wizard-step-header"
                    onClick={() => toggleCard(1)}
                    type="button"
                  >
                    <div className="wizard-step-badge done">2</div>
                    <span className="wizard-step-title">{t("cardCopyAddressTitle")}</span>
                    <ChevronDown
                      size={18}
                      className={`wizard-step-chevron ${openCards.has(1) ? "open" : ""}`}
                      aria-hidden
                    />
                  </button>
                  {openCards.has(1) && (
                    <div className="wizard-step-body">
                      <p className="wizard-step-desc">
                        {t("cardCopyAddressHelp")}
                      </p>
                      <div className="wizard-address-box">
                        <code aria-label={t("cardCopyAddressAriaLabel")}>{route.agentEmail}</code>
                        <button
                          className="secondary-button"
                          onClick={() => copyToClipboard(route.agentEmail)}
                          type="button"
                        >
                          <Copy size={14} aria-hidden />
                          {copyState === "copied" ? t("buttons.copied") : t("buttons.copy")}
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Card 3: Add forwarding address */}
                <div className={`wizard-step-card ${openCards.has(2) ? "open" : ""}`}>
                  <button
                    className="wizard-step-header"
                    onClick={() => toggleCard(2)}
                    type="button"
                  >
                    <div className={`wizard-step-badge ${route.forwardingVerified ? "done" : openCards.has(2) ? "active" : ""}`}>
                      3
                    </div>
                    <span className="wizard-step-title">{t("cardAddForwardingTitle")}</span>
                    <ChevronDown
                      size={18}
                      className={`wizard-step-chevron ${openCards.has(2) ? "open" : ""}`}
                      aria-hidden
                    />
                  </button>
                  {openCards.has(2) && (
                    <div className="wizard-step-body">
                      {renderGmailForwardingSettingsLink()}
                      <ol className="wizard-mini-steps">
                        <li>{t("cardAddForwardingSteps.0")}</li>
                        <li>{t.rich("cardAddForwardingStepsPaste", { address: () => <strong>{route.agentEmail}</strong> })}</li>
                        <li>{t("cardAddForwardingSteps.2")}</li>
                      </ol>
                      <div className="wizard-hint">
                        {t("cardAddForwardingHint")}
                      </div>
                    </div>
                  )}
                </div>

                {/* Card 4: Confirm forwarding address */}
                <div className={`wizard-step-card ${openCards.has(3) || forwardingConfirmation || manualFallback || route.forwardingVerified ? "open" : ""}`}>
                  <button
                    className="wizard-step-header"
                    onClick={() => toggleCard(3)}
                    type="button"
                  >
                    <div className={`wizard-step-badge ${route.forwardingVerified ? "done" : forwardingConfirmation || manualFallback ? "active" : ""}`}>
                      {route.forwardingVerified ? <CheckCircle2 size={14} /> : "4"}
                    </div>
                    <span className="wizard-step-title">{t("cardConfirmAddressTitle")}</span>
                    <ChevronDown
                      size={18}
                      className={`wizard-step-chevron ${openCards.has(3) ? "open" : ""}`}
                      aria-hidden
                    />
                  </button>
                  {(openCards.has(3) || forwardingConfirmation || manualFallback || route.forwardingVerified) && (
                    <div className="wizard-step-body">
                      {route.forwardingVerified ? (
                        <div className="wizard-success-banner">
                          <CheckCircle2 className="wizard-success-icon" size={48} aria-hidden />
                          <h3>{t("cardConfirmAddressDoneTitle")}</h3>
                          <p>{t("cardConfirmAddressDoneBody")}</p>
                        </div>
                      ) : forwardingConfirmation ? (
                        <div className="wizard-forwarding-warning">
                          <div className="wizard-warning-header">
                            <h4>{t("cardConfirmAddressWarningTitle")}</h4>
                          </div>
                          <p className="wizard-step-desc">
                            {t("cardConfirmAddressWarningBody")}
                          </p>
                          {forwardingConfirmation.confirmationUrl && (
                            <a
                              className="wizard-primary-link"
                              href={forwardingConfirmation.confirmationUrl}
                              rel="noopener noreferrer"
                              target="_blank"
                            >
                              <ExternalLink size={16} aria-hidden />
                              {t("clickToConfirm")}
                            </a>
                          )}
                          {forwardingConfirmation.code && (
                            <div className="wizard-code-row">
                              <span>{t("orCopyCode")}</span>
                              <div className="confirmation-code-box">
                                <code>{forwardingConfirmation.code}</code>
                                <button
                                  className="secondary-button"
                                  onClick={() => copyToClipboard(forwardingConfirmation.code!)}
                                  type="button"
                                >
                                  <Copy size={14} aria-hidden />
                                  {copyState === "copied" ? t("buttons.copied") : t("buttons.copy")}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      ) : manualFallback ? (
                        <div className="wizard-forwarding-warning">
                          <div className="wizard-warning-header">
                            <h4>{t("manualApprovedTitle")}</h4>
                          </div>
                          <p className="wizard-step-desc">
                            {t("manualApprovedBody")}
                          </p>
                        </div>
                      ) : (
                        <div className="wizard-waiting-state">
                          <div className="wizard-countdown">
                            <div className="dot-pulse" aria-hidden />
                            <span>{t("waitingForConfirmation")}</span>
                          </div>
                          <p className="wizard-step-desc">
                            {t("waitingForConfirmationDetail")}
                          </p>
                          <div className="wizard-check-row">
                            <button
                              className="secondary-button"
                              disabled={busy}
                              onClick={checkForwardingStatus}
                              type="button"
                            >
                              <RefreshCw size={14} aria-hidden />
                              {t("checkNow")}
                            </button>
                            {lastCheckedAt && (
                              <span className="wizard-last-checked">
                                {t("lastChecked", { time: formatLastChecked(lastCheckedAt) })}
                              </span>
                            )}
                          </div>
                          <div className="wizard-divider" />
                          <div className="wizard-manual-fallback">
                            <p className="wizard-step-desc">
                              {t("stuckTitle")}
                            </p>
                            <button
                              className="secondary-button"
                              onClick={() => setManualFallback(true)}
                              type="button"
                            >
                              {t("stuckAction")}
                            </button>
                          </div>
                          {renderDiagnostics(t("diagnosticsEmptyWhileWaiting"))}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Card 5: Turn forwarding on */}
                <div className={`wizard-step-card ${openCards.has(4) || forwardingConfirmation || manualFallback || testEmailSentAt || route.forwardingVerified ? "open" : ""}`}>
                  <button
                    className="wizard-step-header"
                    onClick={() => toggleCard(4)}
                    type="button"
                  >
                    <div className={`wizard-step-badge ${route.forwardingVerified ? "done" : forwardingConfirmation || manualFallback || testEmailSentAt ? "active" : ""}`}>
                      {route.forwardingVerified ? <CheckCircle2 size={14} /> : "5"}
                    </div>
                    <span className="wizard-step-title">
                      {route.forwardingVerified ? t("cardTurnForwardingTitleVerified") : t("cardTurnForwardingTitleUnverified")}
                    </span>
                    <ChevronDown
                      size={18}
                      className={`wizard-step-chevron ${openCards.has(4) ? "open" : ""}`}
                      aria-hidden
                    />
                  </button>
                  {(openCards.has(4) || forwardingConfirmation || manualFallback || testEmailSentAt || route.forwardingVerified) && (
                    <div className="wizard-step-body">
                      {route.forwardingVerified ? (
                        <div className="wizard-success-banner">
                          <CheckCircle2 className="wizard-success-icon" size={48} aria-hidden />
                          <h3>{t("verifiedHeadline")}</h3>
                          <p>{t("verifiedDetail")}</p>
                        </div>
                      ) : forwardingConfirmation || manualFallback ? (
                        <div className="wizard-forwarding-warning">
                          {renderGmailForwardingSettingsLink()}
                          <p className="wizard-step-desc">
                            {t("turnForwardingIntro")}
                          </p>
                          <ol className="wizard-mini-steps">
                            <li>{t("turnForwardingSteps.0")}</li>
                            <li>{t.rich("turnForwardingStepsChoose", { address: () => <strong>{route.agentEmail}</strong> })}</li>
                            <li>{t("turnForwardingSteps.2")}</li>
                            <li>{t("turnForwardingSteps.3")}</li>
                          </ol>
                          <div className="wizard-forwarding-checklist">
                            <label className="wizard-checkbox">
                              <input
                                checked={forwardingAddressSelected}
                                onChange={(event) => setForwardingAddressSelected(event.target.checked)}
                                type="checkbox"
                              />
                              <span>{t("turnForwardingCheckA")}</span>
                            </label>
                            <label className="wizard-checkbox">
                              <input
                                checked={gmailSettingsSaved}
                                onChange={(event) => setGmailSettingsSaved(event.target.checked)}
                                type="checkbox"
                              />
                              <span>{t("turnForwardingCheckB")}</span>
                            </label>
                          </div>
                          {!canVerifyForwarding ? (
                            <p className="wizard-step-desc">
                              {t("turnForwardingCheckHelp")}
                            </p>
                          ) : null}
                          {renderTestEmailControl()}
                          <div className="wizard-secondary-action">
                            {renderGmailForwardingSettingsLink()}
                          </div>
                        </div>
                      ) : (
                        <p className="wizard-step-desc">
                          {t("turnForwardingWaitingHint")}
                        </p>
                      )}
                    </div>
                  )}
                </div>
                </div>
              </>
            ) : (
              <p>{t("loadingForwardingAddress")}</p>
            )}
          </div>
        ) : null}

        <div className="bootstrap-actions">
          {step > 0 ? (
            <button className="secondary-button" disabled={busy} onClick={goBack} type="button">
              {t("buttons.back")}
            </button>
          ) : null}
          {step === 0 ? (
            <button
              className="connect-button"
              disabled={!canGoToCredentials}
              onClick={goNext}
              type="button"
            >
              {t("buttons.next")}
            </button>
          ) : null}
          {step === 1 ? (
            <button
              className="connect-button"
              disabled={busy || (provider === "outlook" && !mailAccounts.providers.outlook?.available)}
              onClick={goNext}
              type="button"
            >
              {provider === "gmail" ? t("connectWithGoogle") : locale.startsWith("zh") ? "使用 Microsoft 继续" : "Continue with Microsoft"}
            </button>
          ) : null}
          {step === 2 ? (
            <button className="connect-button" onClick={goNext} type="button">
              {busy ? t("buttons.verifying") : t("buttons.continue")}
            </button>
          ) : null}
          {step === 3 ? (
            <button className="connect-button" onClick={closeWizard} type="button">
              {route?.forwardingVerified ? t("buttons.done") : t("buttons.close")}
            </button>
          ) : null}
        </div>

        {status && (step === 1 || step === 3) ? (
          <p className={`agent-status ${step === 3 ? "wizard-step3-status" : ""}`}>
            {status}
          </p>
        ) : null}
      </div>
    </div>
  );
}

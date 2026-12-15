"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { ContextHelp } from "@/components/primitives/ContextHelp";
import { useEffect, useState } from "react";
import { LogOut } from "lucide-react";
import { useTranslations } from "next-intl";
import { useManagerWorkspace } from "@/components/manager-workspace/ManagerWorkspaceProvider";
import { useToast } from "@/components/primitives/Toast";
import { PasswordChangeForm } from "@/components/settings/PasswordChangeForm";
import { SecurityMfaCard } from "@/components/settings/SecurityMfaCard";
import { getAlbarquePublicOrigin } from "@/lib/host-routing";
import { isLocalMode } from "@/lib/local-user";
export default function AccountSettingsPage() {
  const { app } = useProductTransport();
  const { desk } = useProductTransport();
  const manager = useManagerWorkspace();
  const t = useTranslations("settings.account");
  const auth = useTranslations("auth");
  const { toast } = useToast();
  const [name, setName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [accountLoading, setAccountLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutFailed, setSignOutFailed] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);
  // A local install has one user and no sign-in, password or invitations.
  const local = isLocalMode();
  const privacyPolicyUrl = new URL("/privacy", getAlbarquePublicOrigin()).toString();


  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const response = await desk.profile.read();
        const payload = await response.json().catch(() => ({})) as { displayName?: string; error?: string };
        if (!response.ok) throw new Error(payload.error ?? t("loadFailed"));
        if (active) setName(payload.displayName ?? "");
      } catch (error) {
        if (active) setAccountError(error instanceof Error ? error.message : t("loadFailed"));
      } finally {
        if (active) setAccountLoading(false);
      }
    })();
    return () => { active = false; };
  }, [t, desk]);

  async function saveDisplayName() {
    const displayName = name.trim();
    if (!displayName) {
      setAccountError(t("displayNameRequired"));
      return;
    }

    setSaving(true);
    setAccountError(null);
    try {
      const response = await desk.profile.save({ displayName });
      const payload = await response.json().catch(() => ({})) as { displayName?: string; error?: string };
      if (!response.ok) throw new Error(payload.error ?? t("saveFailed"));
      setName(payload.displayName ?? displayName);
      toast({ tone: "success", body: t("savedToast") });
    } catch (error) {
      setAccountError(error instanceof Error ? error.message : t("saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function signOut() {
    setSigningOut(true);
    setSignOutFailed(false);
    try {
      await manager.signOut();
    } catch {
      setSignOutFailed(true);
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <div className="om-settings-account">
      <h2 className="om-section-title">{local ? t("localTitle") : t("title")}</h2>
      <p className="om-hint">{local ? t("localDescription") : t("description")}</p>
      <div className="om-card">
        {local ? null : (
          <div className="om-field">
            <label className="om-label" htmlFor="acct-email">{t("emailLabel")}</label>
            <input id="acct-email" className="om-input" value={manager.authEmail ?? t("notAvailable")} readOnly />
          </div>
        )}
        <div className="om-field">
          <label className="om-label" htmlFor="acct-name">{t("displayNameLabel")}</label>
          <input id="acct-name" className="om-input" placeholder={t("displayNamePlaceholder")} value={name} maxLength={100} disabled={accountLoading || saving} onChange={(event) => setName(event.target.value)} />
        </div>
        {local ? null : <ContextHelp topic="account" />}
        {accountError ? <p className="om-hint" role="alert">{accountError}</p> : null}
        <div className="om-actions-row">
          <button
            type="button"
            className="om-button om-button-primary"
            disabled={accountLoading || saving}
            onClick={() => void saveDisplayName()}
          >
            {t("saveChanges")}
          </button>
          {local ? null : (
            <button
              type="button"
              className="om-button om-button-secondary"
              disabled={signingOut}
              onClick={() => void signOut()}
            >
              <LogOut size={14} />
              {t("signOut")}
            </button>
          )}
        </div>
        {signOutFailed ? <p className="om-hint" role="alert">{auth("signOutFailed")}</p> : null}
      </div>
      {local ? null : (
        <div className="om-settings-group">
          <PasswordChangeForm />
          <SecurityMfaCard />
        </div>
      )}
      <div className="om-settings-group">
      {local ? (
        <div className="om-card">
          <h3 className="om-card-title">{t("localPrivacyTitle")}</h3>
          <p className="om-hint">{t("localPrivacyDescription")}</p>
        </div>
      ) : (
        <div className="om-card">
          <h3 className="om-card-title">{t("privacyDataTitle")}</h3>
          <p className="om-hint">{t("privacyDataDescription")}</p>
          <div className="om-actions-row">
            <a className="om-button om-button-secondary" href={privacyPolicyUrl}>{t("privacyPolicyLink")}</a>
            <a className="om-button om-button-secondary" href="mailto:support@albarque.com">{t("contactSupportLink")}</a>
          </div>
        </div>
      )}
      {local ? null : (
      <section className="om-card om-settings-form-section">
        <p className="om-hint">{t("invitePrompt")}</p>
        <label className="om-field">
          <span className="om-label">{t("inviteEmailLabel")}</span>
          <input type="email" className="om-input" value={inviteEmail} placeholder={t("inviteEmailPlaceholder")} onChange={(event) => setInviteEmail(event.target.value)} />
        </label>
        <button
          type="button"
          className="om-button om-button-secondary"
          disabled={!inviteEmail.trim()}
          style={{ justifySelf: "start" }}
          onClick={async () => {
            try {
              const response = await app.auth.requestAccess({ email: inviteEmail });
              const payload = (await response.json().catch(() => ({}))) as { ok?: boolean; error?: string };
              if (response.ok && payload.ok) {
                toast({ tone: "success", body: t("requestSubmitted") });
              } else {
                toast({ tone: "error", body: payload.error ?? t("requestFailed") });
              }
            } catch (err) {
              toast({ tone: "error", body: err instanceof Error ? err.message : t("requestFailed") });
            }
          }}
        >
          {t("requestAccess")}
        </button>
      </section>
      )}
      </div>
    </div>
  );
}

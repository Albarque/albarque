"use client";
import { Eye, EyeOff, LockKeyhole } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState, type FormEvent } from "react";
import { useAuthSession } from "@/components/auth/auth-session-context";
import { useToast } from "@/components/primitives/Toast";
const MIN_PASSWORD_LENGTH = 8;
type PasswordFieldProps = {
  autoComplete: "current-password" | "new-password";
  busy: boolean;
  hideLabel: string;
  id: string;
  label: string;
  onChange: (value: string) => void;
  showLabel: string;
  value: string;
  visible: boolean;
  onToggleVisibility: () => void;
};
function PasswordField({
  autoComplete,
  busy,
  hideLabel,
  id,
  label,
  onChange,
  showLabel,
  value,
  visible,
  onToggleVisibility
}: PasswordFieldProps) {
  return (
    <div className="om-field">
      <label className="om-label" htmlFor={id}>{label}</label>
      <span className="auth-password-field">
        <input
          autoComplete={autoComplete}
          className="om-input"
          disabled={busy}
          id={id}
          onChange={(event) => onChange(event.target.value)}
          required
          type={visible ? "text" : "password"}
          value={value}
        />
        <button
          aria-controls={id}
          aria-label={visible ? hideLabel : showLabel}
          aria-pressed={visible}
          className="auth-password-toggle"
          disabled={busy}
          onClick={onToggleVisibility}
          type="button"
        >
          {visible ? <EyeOff aria-hidden size={18} /> : <Eye aria-hidden size={18} />}
        </button>
      </span>
    </div>
  );
}
type AuthErrorShape = {
  code?: string;
  name?: string;
  status?: number;
};
type PasswordErrorKey = "incorrectCurrent" | "weak" | "same" | "sessionExpired" | "rateLimited" | "failed";
function readAuthError(error: unknown): AuthErrorShape {
  if (typeof error !== "object" || error === null) return {};
  const candidate = error as { code?: unknown; name?: unknown; status?: unknown };
  return {
    code: typeof candidate.code === "string" ? candidate.code : undefined,
    name: typeof candidate.name === "string" ? candidate.name : undefined,
    status: typeof candidate.status === "number" ? candidate.status : undefined
  };
}
type PasswordChangeValues = { currentPassword: string; newPassword: string; confirmation: string };
type ValidationKey = "currentRequired" | "newRequired" | "tooShort" | "same" | "confirmRequired" | "mismatch";
export function validatePasswordChange({ currentPassword, newPassword, confirmation }: PasswordChangeValues): ValidationKey | null {
  if (!currentPassword) return "currentRequired";
  if (!newPassword) return "newRequired";
  if (newPassword.length < MIN_PASSWORD_LENGTH) return "tooShort";
  if (newPassword === currentPassword) return "same";
  if (!confirmation) return "confirmRequired";
  if (newPassword !== confirmation) return "mismatch";
  return null;
}
function passwordErrorKey(error: unknown): PasswordErrorKey {
  const { code, name, status } = readAuthError(error);
  if (code === "current_password_invalid" || code === "current_password_required") return "incorrectCurrent";
  if (code === "weak_password" || name === "AuthWeakPasswordError") return "weak";
  if (code === "same_password") return "same";
  if (name === "AuthSessionMissingError" || code === "session_not_found" || status === 401) return "sessionExpired";
  if (status === 429 || code?.includes("rate_limit")) return "rateLimited";
  return "failed";
}
export function PasswordChangeForm() {
  const { changePassword } = useAuthSession();
  const { toast } = useToast();
  const t = useTranslations("settings.account.password");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [visibleFields, setVisibleFields] = useState({ current: false, new: false, confirmation: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlightRef = useRef(false);

  function updatePasswordValue(setter: (value: string) => void, value: string) {
    setter(value);
    setError(null);
  }

  function toggleVisibility(field: keyof typeof visibleFields) {
    setVisibleFields((current) => ({ ...current, [field]: !current[field] }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlightRef.current) return;

    const validationKey = validatePasswordChange({ currentPassword, newPassword, confirmation });
    if (validationKey) {
      setError(t(validationKey));
      return;
    }

    inFlightRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await changePassword({ currentPassword, newPassword });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmation("");
      setVisibleFields({ current: false, new: false, confirmation: false });
      toast({ tone: "success", body: t("successToast") });
    } catch (changeError) {
      setError(t(passwordErrorKey(changeError)));
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="om-card" aria-labelledby="account-password-title">
      <h3 className="om-card-title" id="account-password-title" style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", marginTop: 0 }}>
        <LockKeyhole aria-hidden size={16} />
        {t("title")}
      </h3>
      <p className="om-hint" style={{ marginTop: 0 }}>{t("description")}</p>
      <form aria-busy={busy} onSubmit={submit}>
        <PasswordField
          autoComplete="current-password"
          busy={busy}
          hideLabel={t("hideCurrent")}
          id="account-current-password"
          label={t("currentLabel")}
          onChange={(value) => updatePasswordValue(setCurrentPassword, value)}
          showLabel={t("showCurrent")}
          value={currentPassword}
          visible={visibleFields.current}
          onToggleVisibility={() => toggleVisibility("current")}
        />
        <PasswordField
          autoComplete="new-password"
          busy={busy}
          hideLabel={t("hideNew")}
          id="account-new-password"
          label={t("newLabel")}
          onChange={(value) => updatePasswordValue(setNewPassword, value)}
          showLabel={t("showNew")}
          value={newPassword}
          visible={visibleFields.new}
          onToggleVisibility={() => toggleVisibility("new")}
        />
        <p className="om-hint" style={{ marginTop: "calc(-1 * var(--space-2))", marginBottom: "var(--space-3)" }}>{t("newHint")}</p>
        <PasswordField
          autoComplete="new-password"
          busy={busy}
          hideLabel={t("hideConfirm")}
          id="account-confirm-password"
          label={t("confirmLabel")}
          onChange={(value) => updatePasswordValue(setConfirmation, value)}
          showLabel={t("showConfirm")}
          value={confirmation}
          visible={visibleFields.confirmation}
          onToggleVisibility={() => toggleVisibility("confirmation")}
        />
        {error ? <p className="om-error" role="alert">{error}</p> : null}
        <div className="om-actions-row">
          <button
            className="om-button om-button-primary"
            disabled={busy || !currentPassword || !newPassword || !confirmation}
            type="submit"
          >
            {busy ? t("updating") : t("update")}
          </button>
        </div>
      </form>
    </section>
  );
}

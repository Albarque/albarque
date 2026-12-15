import { useLocale } from "next-intl";
import { localizedCopy } from "@/lib/preferences";
import { emailDraftSignatureText, MAX_EMAIL_SIGNATURE_LENGTH } from "@/lib/manual-email-drafting-preferences";
import type { EmailDraftSignature } from "@/lib/types";
export function ComposeSignatureEditor({ signature, defaultSignature, label, className, onChange, onToggle, onSave, saving, disabled, status }: {
  signature: EmailDraftSignature;
  defaultSignature: EmailDraftSignature;
  label: string;
  className?: string;
  onChange: (text: string) => void;
  onToggle: (included: boolean) => void;
  onSave: () => void;
  saving?: boolean;
  disabled?: boolean;
  status?: string | null;
}) {
  const locale = useLocale();
  const copy = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  const included = signature.disabled !== true;
  const changed = emailDraftSignatureText(signature) !== emailDraftSignatureText(defaultSignature);

  return (
    <details className={["om-compose-signature", className].filter(Boolean).join(" ")} aria-label={label}>
      <summary>
        {copy("Signature", "签名", "署名")}{" "}
        <span>{included ? null : copy("Off for this message", "此邮件不使用签名", "このメールでは署名なし")}</span>
      </summary>
      <div className="om-compose-signature-heading">
        <label className="om-signature-toggle">
          <input type="checkbox" checked={included} disabled={disabled} onChange={event => onToggle(event.target.checked)} />
          <span>{copy("Include signature in this message", "在此邮件中添加签名", "このメールに署名を付ける")}</span>
        </label>
        {included && changed ? (
          <button type="button" className="om-button-link" disabled={disabled || saving} onClick={onSave}>
            {saving ? copy("Saving…", "正在保存…", "保存中…") : copy("Save as default", "设为默认", "既定として保存")}
          </button>
        ) : null}
      </div>
      {included ? (
        <textarea
          className="om-input"
          aria-label={copy("Signature text", "签名文本", "署名テキスト")}
          value={signature.signatureText ?? emailDraftSignatureText(signature)}
          rows={4}
          maxLength={MAX_EMAIL_SIGNATURE_LENGTH}
          disabled={disabled}
          onChange={event => onChange(event.target.value)}
        />
      ) : null}
      {status ? <small role="status">{status}</small> : null}
    </details>
  );
}

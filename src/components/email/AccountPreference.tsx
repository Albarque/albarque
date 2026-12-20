"use client";
import { useId, useState, type ReactNode, type Ref } from "react";
import { useLocale } from "next-intl";

export function AccountSwitch({ label, help, hint, pending, checked, disabled, onChange, inputRef }: {
  label: string;
  help?: ReactNode;
  hint?: string;
  pending?: string;
  checked: boolean;
  disabled: boolean;
  onChange: (enabled: boolean) => void;
  inputRef?: Ref<HTMLInputElement>;
}) {
  const id = useId();
  return (
    <div className="om-account-switch">
      <div>
        <div className="om-account-setting-title">
          <label htmlFor={id}>{label}</label>
          {help}
        </div>
        {hint && <p className="om-account-hint" id={id + "-hint"}>{hint}</p>}
      </div>
      {pending ? <span className="om-account-pending" role="status">{pending}</span> : null}
      <input
        id={id}
        ref={inputRef}
        type="checkbox"
        hidden={!!pending}
        checked={checked}
        disabled={disabled || !!pending}
        aria-describedby={hint ? id + "-hint" : undefined}
        onChange={event => onChange(event.target.checked)}
      />
    </div>
  );
}

export function AccountDisplayName({ saved, busy, onSave }: {
  saved: string;
  busy: boolean;
  onSave: (value: string | null) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState(saved);
  const locale = useLocale();
  const text = (en: string, cn: string, ja: string) => locale === "ja" ? ja : locale === "zh-CN" ? cn : en;
  const unchanged = draft.trim() === saved;
  return (
    <form className="om-account-display-name" onSubmit={event => {
      event.preventDefault();
      if (!busy && !unchanged) onSave(draft.trim() || null);
    }}>
      <label htmlFor={id}>{text("Name on sent mail", "发件人名称", "送信者名")}</label>
      <div>
        <input name="displayName" id={id} type="text" maxLength={120} value={draft}
          onChange={event => setDraft(event.target.value)}
          placeholder={text("Your name", "你的名字", "あなたの名前")} disabled={busy} />
        <button type="submit" className="om-button om-button-secondary" disabled={busy || unchanged}>
          {text("Save name", "保存姓名", "名前を保存")}
        </button>
      </div>
    </form>
  );
}

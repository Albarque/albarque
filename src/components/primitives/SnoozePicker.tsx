"use client";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { DismissibleDialog } from "./DismissibleDialog";
import { SNOOZE_MAX_MS, snoozeChoiceTime, snoozePresets, type SnoozeChoice } from "@/lib/snooze";
function localInputValue(date: Date) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
/**
 * The shared snooze time control: Later today, Tomorrow 09:00, Next Monday
 * 09:00, or a chosen date and time. Used by approvals and mail.
 */
export function SnoozePicker({ choice, customTime, onChoiceChange, onCustomTimeChange, label, customLabel, disabled }: {
  choice: SnoozeChoice;
  customTime: string;
  onChoiceChange: (choice: SnoozeChoice) => void;
  onCustomTimeChange: (value: string) => void;
  label?: string;
  customLabel?: string;
  disabled?: boolean;
}) {
  const t = useTranslations("snooze");
  const now = new Date();
  return (
    <>
      <select aria-label={label ?? t("pickerLabel")} value={choice} disabled={disabled}
        onChange={(event) => onChoiceChange(event.target.value as SnoozeChoice)}>
        {snoozePresets.map((preset) => <option key={preset} value={preset}>{t(`presets.${preset}`)}</option>)}
        <option value="custom">{t("presets.custom")}</option>
      </select>
      {choice === "custom" ? (
        <input aria-label={customLabel ?? t("customLabel")} type="datetime-local" value={customTime} disabled={disabled}
          min={localInputValue(now)} max={localInputValue(new Date(now.getTime() + SNOOZE_MAX_MS))}
          onChange={(event) => onCustomTimeChange(event.target.value)} />
      ) : null}
    </>
  );
}
/** A modal that asks when to snooze and returns the chosen ISO time. */
export function SnoozeDialog({ open, busy, onSnooze, onClose }: {
  open: boolean;
  busy?: boolean;
  onSnooze: (until: string) => void | Promise<void>;
  onClose: () => void;
}) {
  const t = useTranslations("snooze");
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [choice, setChoice] = useState<SnoozeChoice>("tomorrow");
  const [customTime, setCustomTime] = useState("");
  const [invalid, setInvalid] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      setInvalid(false);
      if (typeof element.showModal === "function") element.showModal();
      else element.setAttribute("open", "");
    } else if (!open && element.open) {
      if (typeof element.close === "function") element.close();
      else element.removeAttribute("open");
    }
  }, [open]);

  function submit() {
    const until = snoozeChoiceTime(choice, customTime);
    if (!until) { setInvalid(true); return; }
    void onSnooze(until);
  }

  return (
    <DismissibleDialog ref={dialog} className="om-snooze-dialog" aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
      onDismiss={() => { if (!busy) onClose(); }}>
      {open ? (
        <form method="dialog" onSubmit={(event) => { event.preventDefault(); submit(); }}>
          <h2 id={titleId}>{t("dialogTitle")}</h2>
          <div className="om-snooze-dialog-fields">
            <SnoozePicker choice={choice} customTime={customTime} disabled={busy}
              onChoiceChange={(next) => { setChoice(next); setInvalid(false); }}
              onCustomTimeChange={(next) => { setCustomTime(next); setInvalid(false); }} />
          </div>
          {invalid ? <p role="alert" className="om-snooze-dialog-error">{t("invalidTime")}</p> : null}
          <div className="om-snooze-dialog-actions">
            <button type="button" className="om-button om-button-secondary" disabled={busy} onClick={onClose}>{t("cancel")}</button>
            <button type="submit" className="om-button om-button-primary" disabled={busy} aria-busy={busy}>{t("confirm")}</button>
          </div>
        </form>
      ) : null}
    </DismissibleDialog>
  );
}

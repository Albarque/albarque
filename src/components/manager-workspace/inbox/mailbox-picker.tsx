"use client";
import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
export const inboxMailboxLabels = {
  inbox: "Inbox",
  snoozed: "Snoozed",
  muted: "Muted",
  drafts: "Drafts",
  sent: "Sent",
  spam: "Spam",
  trash: "Trash",
} as const;
export type InboxMailbox = keyof typeof inboxMailboxLabels;
const mailboxViews = Object.keys(inboxMailboxLabels) as InboxMailbox[];
export function InboxMailboxPicker({ view, disabled, onChange, onEmptyTrash }: {
  view: InboxMailbox;
  disabled: boolean;
  onChange: (view: InboxMailbox) => void;
  onEmptyTrash?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const tSnooze = useTranslations("snooze");
  const tMute = useTranslations("mute");
  const tViews = useTranslations("mailboxViews");
  const labelFor = (option: InboxMailbox) =>
    option === "snoozed" ? tSnooze("view") : option === "muted" ? tMute("view") : tViews(option);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  return (
    <div className="om-inbox-mailbox-control" ref={root}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
      onKeyDown={event => { if (open && event.key === "Escape") { event.stopPropagation(); close(); } }}>
      <button ref={trigger} type="button" className="om-button om-button-secondary om-inbox-mailbox-picker"
        aria-label={tViews("pickerLabel", { view: labelFor(view) })} aria-expanded={open} disabled={disabled}
        onClick={() => setOpen(value => !value)}>
        {/* Every label sizes the button, so switching mailbox never moves the controls beside it. */}
        <span data-labels={mailboxViews.map(labelFor).join("\n")}>{labelFor(view)}</span> <ChevronDown size={15} aria-hidden="true" />
      </button>
      {open ? (
        <div className="om-inbox-mailbox-popover" role="group" aria-label={tViews("views")}>
          {mailboxViews.map(option => (
            <button key={option} type="button" aria-current={option === view ? "true" : undefined}
              onClick={() => { close(); onChange(option); }}>
              <span>{labelFor(option)}</span>
              {option === view ? <Check size={15} aria-hidden="true" /> : null}
            </button>
          ))}
          {onEmptyTrash ? <button type="button" className="om-inbox-empty-trash"
            onClick={() => { close(); onEmptyTrash(); }}>{tViews("emptyTrash")}</button> : null}
        </div>
      ) : null}
    </div>
  );
}

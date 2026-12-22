"use client";
import { useId, type ReactNode } from "react";
import { BellOff, ChevronDown, Clock, FilePen, OctagonAlert, Send, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { navigateClient } from "@/lib/client-navigation";
import { canonicalInboxHref, requestInboxMailbox } from "@/lib/inbox-view-selection";
import { useSidebarMailbox } from "@/lib/use-inbox-view-selection";
import { setSidebarSectionOpen, useSidebarSectionOpen } from "./sidebar-inbox-slot";
type Mailbox = "drafts" | "sent" | "snoozed" | "muted" | "spam" | "trash";
const MAILBOXES: Array<{ id: Mailbox; icon: ReactNode }> = [
  { id: "drafts", icon: <FilePen size={14} /> },
  { id: "sent", icon: <Send size={14} /> },
  { id: "snoozed", icon: <Clock size={14} /> },
  { id: "muted", icon: <BellOff size={14} /> },
  { id: "spam", icon: <OctagonAlert size={14} /> },
  { id: "trash", icon: <Trash2 size={14} /> },
];
/** Opens a mailbox on the Inbox page, or goes there with it. */
export function openMailbox(mailbox: string) {
  if (requestInboxMailbox(mailbox)) return;
  navigateClient(canonicalInboxHref("/inbox", "", { mailbox: mailbox === "inbox" ? null : mailbox }));
}
/**
 * The mailbox's standard places (Drafts, Sent, Snoozed, Muted, Spam, Trash) in the sidebar, below
 * Albarque's own sorting and set apart from it: plain icons, no status colours, and a count only
 * where it helps (unread Spam).
 */
export function SidebarMailboxes({ spamUnread }: { spamUnread?: number | null }) {
  const tViews = useTranslations("mailboxViews");
  const tSnooze = useTranslations("snooze");
  const tMute = useTranslations("mute");
  const locale = useLocale();
  const shown = useSidebarMailbox();
  const open = useSidebarSectionOpen("mailboxes");
  const idPrefix = useId();
  const label = (id: Mailbox) => id === "snoozed" ? tSnooze("view") : id === "muted" ? tMute("view") : tViews(id);
  return <div className="om-inbox-folders om-sidebar-mailboxes">
    <div role="group" aria-labelledby={`${idPrefix}-heading`} className="om-inbox-folder-group" data-open={open}>
      <div className="om-inbox-folder-heading">
        <button type="button" className="om-inbox-folder-toggle" aria-expanded={open} aria-controls={`${idPrefix}-list`}
          onClick={() => setSidebarSectionOpen("mailboxes", !open)}>
          <ChevronDown size={13} aria-hidden="true" className="om-inbox-folder-chevron" />
          <span id={`${idPrefix}-heading`}>{tViews("mailboxes")}</span>
        </button>
      </div>
      <div id={`${idPrefix}-list`} className="om-inbox-folder-list" hidden={!open}>
        {MAILBOXES.map(({ id, icon }) => {
          const current = shown === id;
          const count = id === "spam" && spamUnread ? spamUnread : 0;
          return <button key={id} type="button" className={"om-inbox-folder om-sidebar-mailbox" + (current ? " is-included" : "")}
            aria-current={current ? "page" : undefined} onClick={() => openMailbox(id)}>
            <span className="om-inbox-folder-marker" aria-hidden="true" />
            <span className="om-inbox-folder-icon" aria-hidden="true">{icon}</span>
            <span className="om-inbox-folder-name">{label(id)}</span>
            {count ? <span className="om-inbox-folder-count">{count > 999 ? "999+" : count.toLocaleString(locale)}</span> : null}
          </button>;
        })}
      </div>
    </div>
  </div>;
}

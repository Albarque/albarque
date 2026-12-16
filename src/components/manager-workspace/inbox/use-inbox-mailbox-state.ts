"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useRef, useState } from "react";
import type { InboxMessageDetail } from "@/lib/types";
import type { InboxMailbox } from "./mailbox-picker";
/** Outbound mailbox navigation/composition is independent of Inbox list filters. */
export function useInboxMailboxState(requested: string | null, legacy: string | undefined) {
  const mailboxView: InboxMailbox = requested === "drafts" || requested === "sent" || requested === "spam" || requested === "trash" || requested === "snoozed" || requested === "muted"
    ? requested : legacy === "spam" || legacy === "trash" ? legacy : "inbox";
  const outboundView = mailboxView === "drafts" || mailboxView === "sent" ? mailboxView : null;
  const specialWorkflow = mailboxView === "spam" || mailboxView === "trash" ? mailboxView : null;
  /** Snoozed conversations only; they return to Inbox at their chosen time. */
  const snoozedView = mailboxView === "snoozed";
  /** Muted conversations only, archived or not; unmuting one removes it from the view. */
  const mutedView = mailboxView === "muted";
  const [composeOpen, setComposeOpen] = useState(requested === "compose");
  const [mailboxSearch, setMailboxSearch] = useState("");
  const [mailboxAccount, setMailboxAccount] = useState("");
  const [mailboxRange, setMailboxRange] = useState({ days: "", since: 0 });
  const [mailboxChanged, setMailboxChanged] = useState(mailboxView !== "inbox");
  const outboundLeaveRef = useRef<(() => Promise<boolean>) | null>(null);
  const mailboxSourceRef = useRef<InboxMessageDetail | null>(null);
  if (useInputsChanged(requested) && requested === "compose") setComposeOpen(true);
  return { mailboxView, outboundView, specialWorkflow, snoozedView, mutedView, composeOpen, setComposeOpen, mailboxSearch, setMailboxSearch,
    mailboxAccount, setMailboxAccount, mailboxRange, setMailboxRange, mailboxChanged, setMailboxChanged, outboundLeaveRef, mailboxSourceRef };
}

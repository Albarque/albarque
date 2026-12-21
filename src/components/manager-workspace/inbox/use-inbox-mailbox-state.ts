"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useRef, useState } from "react";
import type { InboxMessageDetail } from "@/lib/types";
import { inboxMailboxView } from "@/lib/inbox-view-selection";
/** Outbound mailbox navigation/composition is independent of Inbox list filters. */
export function useInboxMailboxState(requested: string | null, legacy: string | undefined) {
  const { mailboxView, outboundView, specialWorkflow, snoozedView, mutedView } = inboxMailboxView(requested, legacy);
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

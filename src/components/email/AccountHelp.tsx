"use client";
import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { HelpPopover } from "@/components/primitives/HelpPopover";
export function AccountHelp({ label, children }: { label: string; children: ReactNode }) {
  return <HelpPopover label={label} inline><p>{children}</p></HelpPopover>;
}
export function MailboxHelp({ topic }: { topic: "availability" | "automaticAi" | "sync" | "gmailSync" | "learningSources" }) {
  const t = useTranslations("mailboxHelp");
  return <AccountHelp label={t(`${topic}.label`)}>{t(`${topic}.body`)}</AccountHelp>;
}

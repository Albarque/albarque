"use client";
import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Check, Minus } from "lucide-react";
import type { useMailAccounts } from "@/components/email/use-mail-accounts";
import { ExtensionDetail } from "@/components/extensions/ExtensionsPage";
import { copyFor, text } from "@/components/extensions/copy";
import { useInstalledExtensions } from "@/components/extensions/extensions-client";
import { NUTRITION, partnerId } from "@/lib/extensions/access";
import { EXPENSE_BOOK } from "@/lib/extensions/bills";
import { Card, Item, SetupPage } from "./SetupPage";
import type { AssistantSetup, SetupLocation } from "./SetupFlow";
import type { CalendarState } from "./use-google-calendar";
import styles from "./setup.module.css";

const TRACKERS = ["org.albarque.diary", NUTRITION, EXPENSE_BOOK];

/** A line of the summary: what is on, or what was left for later. */
export function SummaryRow({ title, detail, on, action, onAction }: { title: string; detail: string; on: boolean; action: string; onAction: () => void }) {
  return <li data-off={!on || undefined}>{on ? <Check size={20} aria-hidden /> : <Minus size={20} aria-hidden />}
    <div><strong>{title}</strong><span>{detail}</span></div>
    <button type="button" className={`${styles.button} ${styles.small}`} aria-label={`${action}: ${title}`} onClick={onAction}>{action}</button></li>;
}

export function ReadyPage({ name, mail, emailConnected, calendar, assistant, onPage, onFinish }: {
  name?: string; mail: ReturnType<typeof useMailAccounts>; emailConnected: boolean; calendar: CalendarState;
  assistant?: AssistantSetup; onPage: (page: SetupLocation) => void; onFinish: (tour: boolean) => void;
}) {
  const t = useTranslations("setup");
  const locale = useLocale();
  const extensions = useInstalledExtensions();
  const [adding, setAdding] = useState<string | null>(null);
  const trackers = TRACKERS.flatMap(id => extensions?.find(entry => entry.manifest.id === id) ?? []);
  const added = trackers.filter(entry => entry.install);
  const open = trackers.find(entry => entry.manifest.id === adding);
  const hasMail = mail.accounts.length > 0 || emailConnected;
  const hasCalendar = calendar === "connected";
  return <>
    <SetupPage title={name ? t("ready.titleName", { name }) : t("ready.title")} lead={t("ready.lead")} back={() => onPage("mail")}
      extra={<button type="button" className={styles.button} onClick={() => onFinish(true)}>{t("ready.tour")}</button>}
      next={{ label: t("ready.open"), onClick: () => onFinish(false) }}
      scene={<Card title={name ? t("ready.morningName", { name }) : t("ready.morning")}><ul className={styles.list}>
        <Item off={!hasMail}>{t(hasMail ? "ready.mailComing" : "ready.noMail")}</Item>
        {assistant && <Item off={!assistant.ready}>{t(assistant.ready ? "ready.askAlba" : "ready.noAi")}</Item>}
        {added.map(entry => <Item key={entry.manifest.id}>{t(entry.install?.pinned ? "ready.inTopBar" : "ready.inExtensions", { name: text(entry.manifest.name, locale) })}</Item>)}
      </ul></Card>}>
      <ul className={styles.rows}>
        {assistant?.summary}
        <SummaryRow title={t("mail.mail")} on={hasMail} detail={mail.accounts.map(account => account.email).join(", ") || t(emailConnected ? "connected" : "notConnected")}
          action={t(hasMail ? "change" : "connect")} onAction={() => onPage("mail")} />
        <SummaryRow title={t("mail.calendar")} on={hasCalendar} detail={hasCalendar ? t("mail.google") : t(calendar === "loading" ? "checking" : "notConnected")}
          action={t(hasCalendar ? "change" : "connect")} onAction={() => onPage("mail")} />
      </ul>
      {trackers.length > 0 && <>
        <strong>{t("ready.track")}</strong>
        <div className={styles.chips}>{trackers.map(entry => <button key={entry.manifest.id} type="button" className={`${styles.button} ${styles.small}`}
          disabled={!!entry.install} onClick={() => setAdding(entry.manifest.id)}>
          {entry.install && <Check size={17} aria-hidden />}{text(entry.manifest.name, locale)}{entry.install && <span className={styles.muted}>{t("ready.added")}</span>}</button>)}</div>
      </>}
    </SetupPage>
    {open && !open.install && <ExtensionDetail listing={open} partner={extensions?.find(entry => entry.manifest.id === partnerId(open.manifest.id))} installedCount={extensions?.filter(entry => entry.install).length ?? 0}
      stay onClose={() => setAdding(null)} copy={copyFor(locale)} locale={locale} />}
  </>;
}

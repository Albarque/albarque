"use client";
import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { CalendarDays, Check, ExternalLink, Mail } from "lucide-react";
import { MailOAuthAddressForm } from "@/components/email/MailOAuthAddressForm";
import type { useMailAccounts } from "@/components/email/use-mail-accounts";
import { useMailConnect } from "@/components/email/use-mail-connect";
import { MAIL_PROVIDERS, type MailProvider } from "@/lib/email-accounts";
import { mailProviderSetup } from "@/lib/email-provider-setup";
import { startConnectorAuthorization } from "@/lib/client-navigation";
import { useProductTransport } from "@/lib/product-transport/context";
import { Fold, MailExample, SetupPage, Switch, useStillHere } from "./SetupPage";
import type { SetupLocation } from "./SetupFlow";
import type { CalendarState } from "./use-google-calendar";
import styles from "./setup.module.css";

type Accounts = ReturnType<typeof useMailAccounts>;
/** The services people of each language are most likely to use come first. */
const FIRST: Record<string, MailProvider[]> = { "zh-CN": ["qq", "163", "126"], ja: ["gmail", "yahoo_japan", "outlook"] };
function inOrder(locale: string) {
  const first = FIRST[locale] ?? ["gmail", "outlook", "yahoo"];
  return [...first, ...MAIL_PROVIDERS.filter(provider => !first.includes(provider))];
}
/** A mail service's name, short enough for a tile. */
function useMailName() {
  const locale = useLocale();
  const t = useTranslations("setup.mail");
  return (provider: MailProvider) => provider === "outlook" ? "Outlook" : provider === "163" || provider === "126" ? t("numbered", { name: provider })
    : provider === "imap" ? t("other") : mailProviderSetup(provider, locale).name;
}

export function MailPage({ mail, calendar, calendarFailed, aiReady, emailConnected, onConnectEmail, back, onPage }: {
  mail: Accounts; calendar: CalendarState; calendarFailed: boolean; aiReady: boolean; emailConnected: boolean;
  onConnectEmail: () => void; back?: string; onPage: (page: SetupLocation) => void;
}) {
  const t = useTranslations("setup");
  const locale = useLocale();
  const nameOf = useMailName();
  const { mailAccounts } = useProductTransport();
  const [choosing, setChoosing] = useState(false);
  const [needsAddress, setNeedsAddress] = useState(false);
  const { enabled, accounts } = mail;
  // Microsoft sometimes signs someone in without saying which address; the account waits for it.
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void mailAccounts.oauthAddress.status(controller.signal)
      .then(response => { if (!controller.signal.aborted && response.ok) setNeedsAddress(response.value.pending === true); })
      .catch(() => undefined);
    return () => controller.abort();
  }, [enabled, mailAccounts]);
  const connected = accounts.length > 0 || emailConnected || calendar === "connected";
  const offered = inOrder(locale).filter(provider => mail.additional || provider === "gmail");
  // Services this copy of the app can't sign in to go last.
  const tiles = [...offered.filter(provider => mail.providers[provider]?.available), ...offered.filter(provider => !mail.providers[provider]?.available)];
  return <><SetupPage title={t("mail.title")} lead={t("mail.lead")} scene={<MailExample sorted={aiReady} />} back={back ? () => onPage(back) : undefined}
    next={{ label: t(connected ? "continue" : "skipForNow"), quiet: !connected, onClick: () => onPage("ready") }}>
    <span className={styles.label}>{t(accounts.length ? "mail.mail" : "mail.which")}</span>
    {!mail.loaded ? <p className={styles.muted} role="status">{t("checking")}</p>
      : mail.error && !accounts.length ? <p role="alert">{t("mail.failed")} <button type="button" className={`${styles.button} ${styles.small}`} onClick={() => void mail.refresh()}>{t("retry")}</button></p>
      : !enabled ? <ul className={styles.rows}><li data-off={!emailConnected || undefined}>
        {emailConnected ? <Check size={20} aria-hidden /> : <Mail size={20} aria-hidden />}<div><strong>{t("mail.mail")}</strong><span>{t(emailConnected ? "connected" : "notConnected")}</span></div>
        {!emailConnected && <button type="button" className={`${styles.button} ${styles.small}`} onClick={onConnectEmail}>{t("mail.connectMail")}</button>}
      </li></ul>
      : <>
        {accounts.length > 0 && <ul className={styles.rows}>{accounts.map(account => <li key={account.id}>
          <Check size={20} aria-hidden /><div><strong>{account.email}</strong><span>{nameOf(account.provider)}</span></div><i />
        </li>)}</ul>}
        {needsAddress ? null : accounts.length && !choosing
          ? <p><button type="button" className={`${styles.button} ${styles.small}`} onClick={() => setChoosing(true)}>{t("mail.another")}</button></p>
          : <div className={`${styles.choices} ${styles.tiles}`}>{tiles.map(provider => {
            const available = mail.providers[provider]?.available;
            return <button key={provider} type="button" className={`${styles.choice} ${styles.tile}`} disabled={!available}
              title={available ? undefined : t("mail.unavailable")} onClick={() => onPage(`mail-connect:${provider}`)}>
              <span>{nameOf(provider)}{!available && <small>{t("mail.unavailable")}</small>}</span></button>;
          })}</div>}
      </>}
    <span className={styles.label} style={{ marginTop: 18 }}>{t("mail.calendar")}</span>
    <ul className={styles.rows}><li data-off={calendar !== "connected" || undefined}>
      {calendar === "connected" ? <Check size={20} aria-hidden /> : <CalendarDays size={20} aria-hidden />}
      <div><strong>{t("mail.google")}</strong><span aria-live="polite">{t(calendar === "loading" ? "checking" : calendar === "connected" ? "connected"
        : calendar === "reauth" ? "mail.calendarAgain" : calendar === "error" ? "mail.calendarUnknown" : "mail.calendarHint")}</span></div>
      {calendar !== "connected" && calendar !== "loading" ? <button type="button" className={`${styles.button} ${styles.small}`}
        aria-label={t("mail.connectCalendar")} onClick={() => startConnectorAuthorization("calendarSetup")}>{t("connect")}</button> : <i />}
    </li></ul>
    {calendarFailed && calendar !== "connected" && <p role="status">{t("mail.calendarFailed")}</p>}
  </SetupPage>
    {needsAddress && <MailAddress onDone={() => { setNeedsAddress(false); void mail.refresh(); }} />}
  </>;
}

/** The address form is a form of its own, so it sits over the page rather than inside it. */
function MailAddress({ onDone }: { onDone: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const t = useTranslations("setup.mail");
  useEffect(() => { const box = dialog.current; box?.showModal?.(); return () => box?.close?.(); }, []);
  return <dialog ref={dialog} className={styles.dialog} aria-label={t("finishOutlook")} onCancel={event => event.preventDefault()}>
    <MailOAuthAddressForm onConnected={onDone} onCancelled={onDone} />
  </dialog>;
}

export function MailConnectPage({ provider, mail, aiReady, error, onPage }: {
  provider: MailProvider; mail: Accounts; aiReady: boolean; error?: string; onPage: (page: SetupLocation) => void;
}) {
  const t = useTranslations("setup.mailConnect");
  const nameOf = useMailName();
  const here = useStillHere();
  const form = useMailConnect({ providers: mail.providers, initialProvider: provider, onConnected: async () => { await mail.refresh(); if (here.current) onPage("mail"); } });
  const { setup, oauth, busy } = form;
  const [sort, setSort] = useState(true);
  const [waiting, setWaiting] = useState(false);
  const [accountsBefore, setAccountsBefore] = useState(0);
  const sorting = aiReady && sort;
  const { refresh } = mail;
  // Signing in happens in the browser. Look again when the person comes back to this window.
  useEffect(() => {
    if (!waiting) return;
    const look = () => void refresh();
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, [waiting, refresh]);
  const arrived = waiting && mail.accounts.length > accountsBefore;
  useEffect(() => { if (arrived) onPage("mail"); });
  const name = nameOf(provider);
  const company = provider === "gmail" ? "Google" : "Microsoft";
  const code = provider === "qq" || provider === "163" || provider === "126";
  const kind = code ? "code" : provider === "yahoo_japan" ? "allow" : provider === "imap" ? "other" : "app";
  const options = <>
    {aiReady && <Switch title={t("sort")} hint={t("sortHint")} checked={sort} disabled={busy} onChange={setSort} />}
    <Fold title={t("range")} value={t("days", { days: form.importDays })}>
      <label className={styles.field}><span>{t("rangeLabel")}</span>
        <select className={styles.input} value={form.importDays} disabled={busy} onChange={event => form.setImportDays(Number(event.target.value) as 7 | 14 | 30)}>
          {[7, 14, 30].map(days => <option key={days} value={days}>{t("days", { days })}</option>)}
        </select></label>
      {provider === "outlook" && <label className={styles.check}><input type="checkbox" checked={form.outlookReadOnly} onChange={event => form.setOutlookReadOnly(event.target.checked)} /><span>{t("readOnly")}</span></label>}
    </Fold>
  </>;
  const available = form.availability?.available === true;
  return <SetupPage title={provider === "imap" ? t("titleOther") : t("title", { name })} back={() => onPage("mail")} scene={<MailExample sorted={sorting} />}
    lead={oauth ? t("signIn", { company }) : setup.credentialIntro ?? t(`intro.${kind}`, { name })}
    error={form.error || (waiting ? "" : error) || (mail.loaded && !available ? form.unavailable : "")} status={waiting ? t("waiting") : undefined}
    next={oauth ? { label: t("continueWith", { company }), disabled: !available, href: form.oauthHref(sorting, 7), onClick: () => { setAccountsBefore(mail.accounts.length); setWaiting(true); } }
      : { label: t(busy ? "testing" : "connect"), disabled: busy || !available, onClick: () => void form.connect(sorting, 7) }}>
    {!oauth && <ol className={styles.steps}>
      <li><div><h2>{t(`first.${kind}`)}</h2>
        {setup.steps.length > 1 ? <ul>{setup.steps.map(step => <li key={step}>{step}</li>)}</ul> : <p>{setup.steps[0]}</p>}
        {setup.helpUrl && <a className={`${styles.button} ${styles.small}`} href={setup.helpUrl} target="_blank" rel="noopener noreferrer">{t("open", { name })}<ExternalLink size={16} aria-hidden /></a>}
      </div></li>
      <li><div><h2>{t("second")}</h2>
        <label className={styles.field}><span>{t("address")}</span>
          <input className={styles.input} type="email" autoComplete="email" required placeholder="you@example.com" value={form.email} disabled={busy} onChange={event => form.setEmail(event.target.value)} /></label>
        <label className={styles.field}><span>{setup.credentialLabel}</span>
          <input className={styles.input} type="password" autoComplete="new-password" required value={form.password} disabled={busy} onChange={event => form.setPassword(event.target.value)} />
          <span className={styles.muted}>{setup.credentialHelp}</span></label>
        <Servers form={form} open={provider === "imap"} />
      </div></li>
    </ol>}
    {options}
    {!oauth && <p className={styles.muted} style={{ marginTop: 12 }}>{t("checkOnly")}</p>}
  </SetupPage>;
}

function Servers({ form, open }: { form: ReturnType<typeof useMailConnect>; open: boolean }) {
  const t = useTranslations("setup.mailConnect");
  const { overrides, setOverrides, preset, busy } = form;
  const box = (key: "username" | "imapHost" | "smtpHost") => <label className={styles.field}><span>{t(key)}</span>
    <input className={styles.input} autoComplete="off" spellCheck={false} disabled={busy} required={open && key !== "username"}
      placeholder={key === "username" ? form.email : key === "imapHost" ? "imap.example.com" : "smtp.example.com"}
      value={overrides[key] || (key === "username" ? "" : preset?.[key] ?? "")} onChange={event => setOverrides(current => ({ ...current, [key]: event.target.value }))} /></label>;
  const port = (key: "imapPort" | "smtpPort", choices: [number, string][]) => <label className={styles.field}><span>{t(key)}</span>
    <select className={styles.input} disabled={busy} value={overrides[key]} onChange={event => setOverrides(current => ({ ...current, [key]: Number(event.target.value) }))}>
      {choices.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>;
  return <Fold title={t("servers")} value={open ? undefined : t("filledIn")} open={open}>
    <div className={styles.pair}>{box("imapHost")}{port("imapPort", [[993, "993 TLS"], [143, "143 STARTTLS"]])}</div>
    <div className={styles.pair}>{box("smtpHost")}{port("smtpPort", [[465, "465 TLS"], [587, "587 STARTTLS"]])}</div>
    {box("username")}
  </Fold>;
}

"use client";
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useMailAccounts } from "@/components/email/use-mail-accounts";
import { mailOAuthMessage } from "@/lib/email-provider-setup";
import { MAIL_PROVIDERS } from "@/lib/email-accounts";
import { navigateClient } from "@/lib/client-navigation";
import { startReleaseNotes } from "@/lib/hooks/useReleaseNotes";
import { useBrowserState } from "@/lib/use-render-inputs";
import { MailConnectPage, MailPage } from "./MailPages";
import { ReadyPage } from "./ReadyPage";
import { SetupTop, type SetupStep } from "./SetupPage";
import { useGoogleCalendar } from "./use-google-calendar";
import styles from "./setup.module.css";

/** Where setup is: a step, or a page within it such as "ai-account" or "mail-connect:gmail". */
export type SetupLocation = string;
/** What an edition with an assistant adds: its steps before mail, and its rows on the last page. */
export type AssistantSetup = {
  steps: SetupStep[];
  pages: Record<string, ReactNode>;
  summary: ReactNode;
  /** AI is connected, so mail can be sorted. */
  ready: boolean;
};
export type SetupFlowProps = {
  page: SetupLocation;
  onPage: (page: SetupLocation) => void;
  onSkip: () => void;
  /** `tour` is true when the person asked to be shown around. */
  onFinish: (tour: boolean) => void;
  name?: string;
  busy?: boolean;
  emailConnected: boolean;
  /** Opens the older email setup, for workspaces without mail accounts of their own. */
  onConnectEmail: () => void;
  assistant?: AssistantSetup;
};
const stepOf = (page: SetupLocation) => page.split(/[-:]/)[0];

type SignIn = { mail: string | null; calendarFailed: boolean };
const NO_SIGN_IN: SignIn = { mail: null, calendarFailed: false };
/** What a provider's sign-in brought back in the address, which is then cleaned. */
function useSignInReturn() {
  const [result, setResult] = useBrowserState(NO_SIGN_IN, () => {
    const query = new URLSearchParams(window.location.search);
    return { mail: query.get("mail_oauth") ?? query.get("gmail_oauth"), calendarFailed: query.get("calendar_oauth") === "error" };
  });
  useEffect(() => {
    const url = new URL(window.location.href);
    const used = ["mail_oauth", "gmail_oauth", "calendar_oauth", "reason"].filter(key => url.searchParams.has(key));
    if (!used.length) return;
    for (const key of used) url.searchParams.delete(key);
    window.history.replaceState(window.history.state, "", url);
  }, []);
  return [result, () => setResult(NO_SIGN_IN)] as const;
}

/**
 * First-run setup, and the same pages again when someone opens them later. Each
 * page asks one thing and can be skipped. Mail, calendar and the last page are
 * here; an edition with an assistant passes its own steps.
 */
export function SetupFlow({ page, onPage, onSkip, onFinish, name, busy, emailConnected, onConnectEmail, assistant }: SetupFlowProps) {
  const t = useTranslations("setup");
  const locale = useLocale();
  const steps: SetupStep[] = [...assistant?.steps ?? [], { id: "mail", label: t("steps.mail"), short: t("steps.mailShort") }];
  const [signIn, clearSignIn] = useSignInReturn();
  const signedIn = signIn.mail === "connected" || signIn.mail === "address_required";
  // A sign-in leaves from a provider's page. Once it worked, the list of accounts is next.
  const wanted = signedIn && page.startsWith("mail-connect:") ? "mail" : page;
  // The address is cleaned, so after the next sign-in or reload only the kept page can tell.
  useEffect(() => { if (wanted !== page) onPage(wanted); });
  const shown = stepOf(wanted) === "ready" || assistant?.pages[wanted] || wanted.startsWith("mail-connect:") ? wanted : "mail";
  const root = stepOf(shown);
  const ready = root === "ready";
  const index = ready ? steps.length : steps.findIndex(step => step.id === root);
  const [reached, setReached] = useState(index);
  if (index > reached) setReached(index);
  const mail = useMailAccounts(ready || root === "mail");
  const calendar = useGoogleCalendar(ready || root === "mail");
  const go = (next: SetupLocation) => { clearSignIn(); onPage(next); };
  const provider = MAIL_PROVIDERS.find(entry => shown === `mail-connect:${entry}`);
  const finish = (tour: boolean) => {
    startReleaseNotes();
    onFinish(tour);
    // Signing in to mail can come back to the email settings, which nobody asked to see.
    if (window.location.pathname.startsWith("/settings")) navigateClient("/today", { replace: true });
  };
  return <main className={styles.shell}>
    <SetupTop steps={steps} index={index} reached={reached} busy={busy} onStep={go} onSkip={ready ? undefined : onSkip} />
    <Fragment key={shown}>
      {provider ? <MailConnectPage provider={provider} mail={mail} aiReady={!!assistant?.ready}
        error={signIn.mail && !signedIn ? mailOAuthMessage(signIn.mail, locale) : undefined} onPage={go} />
        : root === "mail" ? <MailPage mail={mail} calendar={calendar} calendarFailed={signIn.calendarFailed} aiReady={!!assistant?.ready}
          emailConnected={emailConnected} onConnectEmail={onConnectEmail} back={steps.at(-2)?.id} onPage={go} />
        : ready ? <ReadyPage name={name} mail={mail} emailConnected={emailConnected} calendar={calendar} assistant={assistant} onPage={go} onFinish={finish} />
          : assistant?.pages[shown]}
    </Fragment>
  </main>;
}

"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useLayoutEffect, useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, CalendarCheck, CalendarDays, CalendarX2, MapPin, Repeat, User, Video } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useProductTransport } from "@/lib/product-transport/context";
import { formatInviteDate, formatInviteWhen, organizerZoneDiffers, parseInviteRecurrence, timeZoneLabel, weekdayNames, type CalendarInviteRsvp, type EmailCalendarInviteView } from "@/lib/email-calendar-invite";
import type { QueuedEmailSend } from "@/lib/email-send-queue";
import { useQueuedDraftSend } from "./use-queued-draft-send";
import styles from "./email-invite-card.module.css";
/**
 * The calendar invite card (email client gaps, steps 7b and 7d), shown in the attachment slot of a
 * saved message that carries a calendar file. It shows the event, whether it is already on the
 * user's calendar and what it overlaps, and offers Accept, Maybe and Decline when the receiving
 * mailbox can send. The answer is a reply mail that waits behind the usual 10-second Undo.
 *
 * `onAvailableChange(true)` tells the reader the card is showing, so it can hide the raw .ics file.
 * While loading, on failure or with nothing stored, the card renders nothing and the file stays.
 */
export function EmailInviteCards({ messageId, onAvailableChange }: {
  messageId: string;
  onAvailableChange?: (messageId: string, available: boolean) => void;
}) {
  const t = useTranslations("emailInvite");
  const { mailMessages } = useProductTransport();
  const [invites, setInvites] = useState<EmailCalendarInviteView[]>([]);
  const [version, setVersion] = useState(0);
  const report = useRef(onAvailableChange);
  useLayoutEffect(() => { report.current = onAvailableChange; });
  const reload = useCallback(() => setVersion(value => value + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const loaded = await mailMessages.getEmailMessageCalendarInvites(messageId, t("loadError"), { signal: controller.signal });
        if (controller.signal.aborted) return;
        setInvites(loaded);
        report.current?.(messageId, loaded.length > 0);
      } catch {
        // The card is an enhancement: without it the calendar file stays in the attachment list.
        if (!controller.signal.aborted) report.current?.(messageId, false);
      }
    })();
    return () => controller.abort();
  }, [mailMessages, messageId, t, version]);
  // A different message starts empty; a reload keeps the card until the new state arrives.
  if (useInputsChanged(messageId)) { setInvites([]); }

  if (!invites.length) return null;
  return (
    <div className={styles.stack}>
      {invites.map(invite => <EmailInviteCard key={invite.id} invite={invite} onChanged={reload} />)}
    </div>
  );
}
export function EmailInviteCard({ invite, timeZone, onChanged }: {
  invite: EmailCalendarInviteView;
  /** The reader's zone; defaults to the browser's. Tests pass one. */
  timeZone?: string;
  /** Called after a response was sent or the event was removed, so the card reloads. */
  onChanged?: () => void;
}) {
  const t = useTranslations("emailInvite");
  const locale = useLocale();
  const zone = timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const title = invite.title ?? t("untitled");
  const when = formatInviteWhen(invite, locale, zone);
  const showOrganizerZone = !invite.allDay && organizerZoneDiffers(invite.startsAt, invite.organizerTimeZone, zone);
  const recurrence = invite.rrule ? recurrenceText(invite.rrule, t, locale) : null;
  const organizer = invite.organizer?.name && invite.organizer.email
    ? t("organizerNameAndEmail", { name: invite.organizer.name, email: invite.organizer.email })
    : invite.organizer?.name ?? invite.organizer?.email ?? null;
  const locationIsLink = Boolean(invite.location && invite.conferenceUrl && invite.location.includes(invite.conferenceUrl));

  return (
    <section
      className={styles.card}
      data-state={invite.cancelled ? "cancelled" : "active"}
      aria-label={t(invite.cancelled ? "cancelledLabel" : "label", { title })}
    >
      <header className={styles.header}>
        {invite.cancelled
          ? <CalendarX2 size={18} aria-hidden="true" className={styles.icon} />
          : <CalendarDays size={18} aria-hidden="true" className={styles.icon} />}
        <div className={styles.heading}>
          <span className={styles.kind}>{t(invite.cancelled ? "cancelled" : "invitation")}</span>
          <strong className={styles.title}>{title}</strong>
        </div>
      </header>
      {invite.cancelled ? <p className={styles.notice} role="status">{t("cancelledNotice")}</p> : null}
      <dl className={styles.details}>
        <div>
          <dt>{t("when")}</dt>
          <dd>
            <span className={styles.when}>{when}</span>
            {invite.allDay
              ? <span className={styles.secondary}>{t("allDay")}</span>
              : <span className={styles.secondary}>{timeZoneLabel(invite.startsAt, locale, zone)}</span>}
            {showOrganizerZone ? (
              <span className={styles.secondary}>
                {t("organizerTime", {
                  time: formatInviteWhen(invite, locale, invite.organizerTimeZone!),
                  zone: timeZoneLabel(invite.startsAt, locale, invite.organizerTimeZone!),
                })}
              </span>
            ) : null}
            {invite.recurrenceId ? <span className={styles.secondary}>{t("oneOccurrence")}</span> : null}
          </dd>
        </div>
        {recurrence ? (
          <div>
            <dt><Repeat size={14} aria-hidden="true" /> {t("repeats")}</dt>
            <dd>{recurrence}</dd>
          </div>
        ) : null}
        {invite.location && !locationIsLink ? (
          <div>
            <dt><MapPin size={14} aria-hidden="true" /> {t("location")}</dt>
            <dd>{invite.location}</dd>
          </div>
        ) : null}
        {invite.conferenceUrl && !invite.cancelled ? (
          <div>
            <dt><Video size={14} aria-hidden="true" /> {t("meeting")}</dt>
            <dd>
              <a href={invite.conferenceUrl} target="_blank" rel="noopener noreferrer nofollow">{t("joinMeeting")}</a>
            </dd>
          </div>
        ) : null}
        {organizer ? (
          <div>
            <dt><User size={14} aria-hidden="true" /> {t("organizer")}</dt>
            <dd>{organizer}</dd>
          </div>
        ) : null}
        {!invite.cancelled ? (
          <div>
            <dt>{t("yourResponse")}</dt>
            <dd>
              {invite.response
                ? <span className={styles.response} data-response={invite.response}>{t(`response.${invite.response}`)}</span>
                : <span className={styles.secondary}>{t("notOnGuestList")}</span>}
            </dd>
          </div>
        ) : null}
        {invite.clashes?.length ? (
          <div>
            <dt><AlertTriangle size={14} aria-hidden="true" /> {t("clashes")}</dt>
            <dd>
              <ul className={styles.clashes}>
                {invite.clashes.map((clash, index) => (
                  <li key={index}>{t("clashItem", { title: clash.title, time: formatInviteWhen(clash, locale, zone) })}</li>
                ))}
              </ul>
            </dd>
          </div>
        ) : null}
      </dl>
      {invite.calendar?.state === "present" && !(invite.cancelled && invite.recurrenceId !== null) ? (
        <p className={styles.calendar}>
          <CalendarCheck size={14} aria-hidden="true" />
          {t(invite.cancelled ? "stillOnCalendar" : invite.calendar.source === "google" ? "onGoogleCalendar" : "onCalendar")}
        </p>
      ) : null}
      {invite.cancelled && invite.recurrenceId === null && invite.calendar?.state === "present" && invite.calendar.source === "albarque"
        ? <RemoveFromCalendar invite={invite} onChanged={onChanged} />
        : null}
      {!invite.cancelled && invite.responseUnavailable === null && invite.revision
        ? <InviteResponseControls key={invite.revision} revision={invite.revision} invite={invite} title={title} onChanged={onChanged} />
        : null}
      {!invite.cancelled && invite.responseUnavailable && UNAVAILABLE_NOTES.has(invite.responseUnavailable)
        ? <p className={styles.secondary}>{t(`unavailable.${invite.responseUnavailable}`)}</p>
        : null}
    </section>
  );
}
/** Reasons worth a line on the card; the others (ended, organizer, not invited) explain themselves. */
const UNAVAILABLE_NOTES: ReadonlySet<NonNullable<EmailCalendarInviteView["responseUnavailable"]>> = new Set(["read_only", "no_account", "account_unavailable"]);
const RSVP_CHOICES: CalendarInviteRsvp[] = ["accepted", "tentative", "declined"];
type ResponseStatus = { kind: "sending" | "notSent" | "error" | "unknown"; choice: CalendarInviteRsvp } | null;
/**
 * Accept, Maybe and Decline. A click is consent to email the organizer (owner decision 5): the
 * server prepares the reply, and the send queue shows the usual Undo before anything leaves.
 */
function InviteResponseControls({ invite, revision, title, onChanged }: {
  revision: string;
  invite: EmailCalendarInviteView;
  title: string;
  onChanged?: () => void;
}) {
  const t = useTranslations("emailInvite");
  const { mailMessages } = useProductTransport();
  const queuedSend = useQueuedDraftSend();
  const [status, setStatus] = useState<ResponseStatus>(null);
  const [answered, setAnswered] = useState<CalendarInviteRsvp | null>(null);
  const current = answered ?? (invite.response === "accepted" || invite.response === "tentative" || invite.response === "declined" ? invite.response : null);
  const busy = status?.kind === "sending";

  const respond = async (choice: CalendarInviteRsvp) => {
    if (busy) return;
    setStatus({ kind: "sending", choice });
    const settled = (send: Pick<QueuedEmailSend, "state">) => {
      if (send.state === "completed") { setAnswered(choice); setStatus(null); onChanged?.(); }
      else if (send.state === "cancelled") setStatus({ kind: "notSent", choice });
      else if (send.state === "unknown") setStatus({ kind: "unknown", choice });
      else setStatus({ kind: "error", choice });
    };
    try {
      const { draftId, updatedAt } = await mailMessages.prepareEmailCalendarInviteResponse(invite.messageId, invite.id, choice, revision, t("responseError"));
      const result = await queuedSend.send(draftId, t("responseError"), { afterSend: "waiting", expectedUpdatedAt: updatedAt }, settled);
      if (!result.queued) settled({ state: "completed" });
    } catch {
      setStatus({ kind: "error", choice });
    }
  };

  return (
    <div className={styles.respond}>
      <div role="group" aria-label={t("respondGroup", { title })} className={styles.choices}>
        {RSVP_CHOICES.map(choice => (
          <button
            key={choice}
            type="button"
            className={styles.choice}
            data-choice={choice}
            aria-pressed={current === choice}
            disabled={busy}
            onClick={() => void respond(choice)}
          >
            {t(`rsvp.${choice}`)}
          </button>
        ))}
      </div>
      {status ? (
        <p className={styles.secondary} role={status.kind === "sending" ? "status" : "alert"}>
          {t(`responseStatus.${status.kind}`, { response: t(`rsvp.${status.choice}`) })}
        </p>
      ) : null}
    </div>
  );
}
function RemoveFromCalendar({ invite, onChanged }: { invite: EmailCalendarInviteView; onChanged?: () => void }) {
  const t = useTranslations("emailInvite");
  const { mailMessages } = useProductTransport();
  const [state, setState] = useState<"idle" | "removing" | "error">("idle");
  const remove = async () => {
    setState("removing");
    try {
      await mailMessages.removeEmailCalendarInviteFromCalendar(invite.messageId, invite.id, t("removeError"));
      setState("idle");
      onChanged?.();
    } catch {
      setState("error");
    }
  };
  return (
    <div className={styles.respond}>
      <button type="button" className={styles.choice} disabled={state === "removing"} onClick={() => void remove()}>
        {t(state === "removing" ? "removing" : "removeFromCalendar")}
      </button>
      {state === "error" ? <p className={styles.secondary} role="alert">{t("removeError")}</p> : null}
    </div>
  );
}
type Translate = ReturnType<typeof useTranslations<"emailInvite">>;
/** The rule in words ("Weekly on Tuesday, 10 times"), or "Repeats" for a rule it cannot say exactly. */
export function recurrenceText(rrule: string, t: Translate, locale: string) {
  const rule = parseInviteRecurrence(rrule);
  if (!rule) return t("recurrence.custom");
  const days = rule.weekdays.length
    ? new Intl.ListFormat(locale, { type: "conjunction" }).format(weekdayNames(rule.weekdays, locale))
    : "";
  const base = rule.frequency === "weekly" && days
    ? t("recurrence.weeklyOn", { interval: rule.interval, days })
    : t(`recurrence.${rule.frequency}`, { interval: rule.interval });
  if (rule.count) return t("recurrence.withCount", { rule: base, count: rule.count });
  if (rule.until) return t("recurrence.withUntil", { rule: base, date: formatInviteDate(rule.until, locale) });
  return base;
}

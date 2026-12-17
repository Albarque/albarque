"use client";
import { Mail, Reply } from "lucide-react";
import { useLocale } from "next-intl";
import { localizedCopy } from "@/lib/preferences";
import type { TodayThreadEmail } from "@/lib/today-thread";
/** Says who wrote to whom. `reply` is true when the other side had already written. */
export function threadEmailHeadline(email: TodayThreadEmail, reply: boolean, locale: string) {
  const who = email.person;
  if (email.direction === "outgoing") return reply
    ? localizedCopy(locale, `You replied to ${who}`, `你回复了 ${who}`, `${who} に返信しました`)
    : localizedCopy(locale, `You wrote to ${who}`, `你写信给 ${who}`, `${who} にメールを送りました`);
  return reply
    ? localizedCopy(locale, `You got a reply from ${who}`, `${who} 回复了你`, `${who} から返信がありました`)
    : localizedCopy(locale, `${who} wrote to you`, `${who} 给你写了邮件`, `${who} からメールが届きました`);
}
/** One email in a Today item's timeline. The User's own mail sits on their side, like their chat messages. */
export function TodayThreadEmailEntry({ email, reply, managerName, onOpen }: {
  email: TodayThreadEmail; reply: boolean; managerName: string; onOpen: (id: string, trigger: HTMLButtonElement) => void;
}) {
  const locale = useLocale(), mine = email.direction === "outgoing";
  const Icon = mine ? Reply : Mail;
  return <article className={mine ? "om-thread-email om-update-user-message" : "om-thread-email"} data-direction={email.direction}>
    <strong className="om-update-speaker">{mine ? localizedCopy(locale, "You", "你", "あなた") : managerName}
      <time className="om-update-speaker-time" dateTime={email.at}>
        {new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(email.at))}
      </time>
    </strong>
    <p className="om-thread-email-headline"><Icon size={15} aria-hidden="true" />{threadEmailHeadline(email, reply, locale)}</p>
    {email.summary && <p>{email.summary}</p>}
    <button type="button" className="om-thread-email-open" onClick={event => onOpen(email.id, event.currentTarget)}>
      {email.subject || localizedCopy(locale, "Open email", "打开邮件", "メールを開く")}
    </button>
  </article>;
}

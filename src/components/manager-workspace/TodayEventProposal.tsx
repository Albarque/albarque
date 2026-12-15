import { CalendarDays, MapPin, Pencil, Phone } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { zonedDateTimeInput, zonedDateTimeISO } from "@/lib/proactive-actions";
import type { ReviewPacketSummary } from "@/lib/types";
import { CalendarProposalColor } from "./CalendarProposalColor";
type EventDraft = NonNullable<ReviewPacketSummary["mutations"][number]["calendarItem"]>;
export type ProposalEdit = { mutationId: string; title: string; schedule?: { startsAt: string; endsAt: string } };
export function TodayEventProposal({ event, title, timeZone, editing, busy, onEdit, onCancel, onSave }: {
  event: EventDraft;
  title: string;
  timeZone: string;
  editing: boolean;
  busy: boolean;
  onEdit: () => void;
  onCancel?: () => void;
  onSave: (title: string, schedule?: ProposalEdit["schedule"]) => void;
}) {
  const locale = useLocale();
  const t = useTranslations("route.proposals");
  const kinds = useTranslations("forms.statusValues");
  const actions = useTranslations("managerConversation.updates.actions");
  const [error, setError] = useState(false);
  const zone = event.allDay ? "UTC" : timeZone;
  const date = (value?: string) => new Date(event.allDay && value ? value.slice(0, 10) + "T12:00:00Z" : value ?? "");
  const start = date(event.startsAt), end = date(event.endsAt);
  const valid = Number.isFinite(start.getTime());
  const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, { ...options, timeZone: zone });
  const full = format({ weekday: "short", year: "numeric", month: "short", day: "numeric",
    ...(!event.allDay && { hour: "numeric", minute: "2-digit" }) });
  const when = !valid ? t("calendarChange.timeUnavailable") : event.allDay
    ? t("calendarChange.allDay", { date: full.format(start) })
    : end > start ? full.formatRange(start, end) : full.format(start);

  if (editing) {
    const from = zonedDateTimeInput(event.startsAt ?? "", zone);
    const to = zonedDateTimeInput(event.endsAt ?? "", zone);
    return <form className="om-today-event-editor" onSubmit={e => {
      e.preventDefault();
      const fields = new FormData(e.currentTarget);
      const name = String(fields.get("title")).trim();
      if (!name || busy) return;
      const a = String(fields.get("start")), b = String(fields.get("end"));
      if (event.allDay || (a === from && b === to)) return onSave(name);
      try {
        // Preserve seconds and the original offset during a repeated daylight-saving hour.
        const startsAt = a === from && valid ? start.toISOString() : zonedDateTimeISO(a, zone);
        const endsAt = b === to && to ? end.toISOString() : zonedDateTimeISO(b, zone);
        if (!startsAt || !endsAt || endsAt <= startsAt) return setError(true);
        onSave(name, { startsAt, endsAt });
      } catch {
        setError(true);
      }
    }}>
      <label>{t("calendarChange.eventTitle")}<input className="om-input" name="title" required pattern={".*\\S.*"} maxLength={240} defaultValue={title} /></label>
      {!event.allDay && <>
        <label>{actions("fields.startsAt")}<input className="om-input" type="datetime-local" name="start" required defaultValue={from} /></label>
        <label>{actions("fields.endsAt")}<input className="om-input" type="datetime-local" name="end" required={Boolean(to)} defaultValue={to} /></label>
        <small className="quiet">{actions("timeZone")} {zone}</small>
        {error && <p role="alert">{t("calendarChange.invalidRange")}</p>}
      </>}
      <div className="om-row-actions">
        <button type="button" className="om-button om-button-quiet" disabled={busy} onClick={onCancel}>{actions("cancel")}</button>
        <button className="om-button om-button-secondary" disabled={busy}>{t("save")}</button>
      </div>
    </form>;
  }

  return <div className="om-today-event">
    <div className="om-today-date" aria-hidden="true">{valid ? <>
      <b>{format({ month: "short" }).format(start)}</b>
      <span>{format({ day: "numeric" }).formatToParts(start).find(part => part.type === "day")?.value}</span>
    </> : <CalendarDays size={24} />}</div>
    <div>
      <h3>{title}</h3>
      <div>{when}{!event.allDay && valid && zone !== Intl.DateTimeFormat().resolvedOptions().timeZone && " · " + zone}</div>
      <div className="om-today-event-meta">
        {event.kind && <span className="om-today-event-kind">{event.kind === "call" && <Phone size={14} aria-hidden="true" />}{kinds.has(event.kind) ? kinds(event.kind) : event.kind}</span>}
        {event.location && <span><MapPin size={14} aria-hidden="true" />{event.location}</span>}
        <CalendarProposalColor title={title} colorId={event.colorId} compact />
      </div>
    </div>
    <button type="button" className="om-button om-button-quiet" aria-label={t("edit")} disabled={busy} onClick={() => { setError(false); onEdit(); }}>
      <Pencil size={15} aria-hidden="true" /><span>{t("edit")}</span>
    </button>
  </div>;
}

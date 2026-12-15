export function briefingTimeZone(timeZone: string) {
  try { new Intl.DateTimeFormat("en", { timeZone }); return timeZone; }
  catch { return Intl.DateTimeFormat().resolvedOptions().timeZone; }
}
/** Calendar-day labels use the routine zone, including across DST changes. */
export function briefingRunDate(value: string, locale: string, timeZone: string, now = new Date()) {
  const zh = locale.startsWith("zh");
  const parsed = new Date(value);
  if (!value || !Number.isFinite(parsed.getTime())) return { label: zh ? "日期不可用" : "Date unavailable", full: "" };
  const zone = briefingTimeZone(timeZone);
  const dayNumber = (date: Date) => {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric", month: "numeric", day: "numeric" }).formatToParts(date);
    const part = (name: string) => Number(parts.find(item => item.type === name)?.value);
    return Date.UTC(part("year"), part("month") - 1, part("day")) / 86400000;
  };
  const age = dayNumber(now) - dayNumber(parsed);
  const day = age === 0 ? (zh ? "今天" : "Today") : age === 1 ? (zh ? "昨天" : "Yesterday") : new Intl.DateTimeFormat(locale, { timeZone: zone, year: "numeric", month: "short", day: "numeric" }).format(parsed);
  const time = new Intl.DateTimeFormat(locale, { timeZone: zone, hour: "numeric", minute: "2-digit" }).format(parsed);
  const full = new Intl.DateTimeFormat(locale, { timeZone: zone, year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(parsed);
  return { label: `${day} · ${time}`, full };
}

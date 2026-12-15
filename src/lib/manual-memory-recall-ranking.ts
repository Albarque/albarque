import { localTimeZone } from "./local-time-zone";
export function memoryRecallDate(now = new Date(), timeZone = localTimeZone()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now);
}

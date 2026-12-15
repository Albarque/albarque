"use client";
import { useTranslations } from "next-intl";
export function StatusBadge({ status }: { status: string }) {
  const t = useTranslations("chat.status");
  const translated = (() => {
    const key = status.toLowerCase();
    try {
      return t(key);
    } catch {
      return status.replaceAll("_", " ");
    }
  })();
  return <span className={`om-badge om-badge-${toneForStatus(status)}`}>{translated}</span>;
}
function toneForStatus(status: string) {
  if (/(connected|approved|done|sent|delivered|active|won|complete|monitoring|ok)/i.test(status)) {
    return "green";
  }

  if (/(failed|lost|rejected|bounced|complained|error)/i.test(status)) {
    return "red";
  }

  if (/(waiting|needs|draft|open|pending|paused|lead|warning)/i.test(status)) {
    return "amber";
  }

  if (/(archived|dismissed|not_connected|coming_soon)/i.test(status)) {
    return "muted";
  }

  return "blue";
}

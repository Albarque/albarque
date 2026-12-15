import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import type { TriageRuleSetPreviewStatus } from "@/lib/api/email-triage-rules";
const collapsedCount = 5;
export function RulePreviewResults({ preview, semantic }: { preview: TriageRuleSetPreviewStatus; semantic: boolean }) {
  const t = useTranslations("route.email.categoryManager.previewResults");
  const locale = useLocale();
  const [expanded, setExpanded] = useState(false);
  const { matched, examples = [] } = preview;
  const formatDate = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" });
  return <section className="om-rule-results" aria-label={t("title")}>
    <div role="status">
      <strong>{t("count", { count: matched })}</strong>
      <p className="om-hint">{semantic ? t("sample", { count: preview.total }) : t("window")}</p>
    </div>
    {matched === 0 ? <p className="om-hint">{t("empty")}</p> : !examples.length ? (
      <p className="om-hint">{t("unavailable")}</p>
    ) : <>
      {examples.length < matched ? <p className="om-hint">{t("subset", { count: examples.length })}</p> : null}
      <ul className={expanded ? "om-rule-results-expanded" : undefined} tabIndex={expanded ? 0 : undefined}>
        {(expanded ? examples : examples.slice(0, collapsedCount)).map(({ id, sender, subject, receivedAt }) => (
          <li key={id}>
            <strong dir="auto">{subject?.trim() || t("noSubject")}</strong>
            {receivedAt && Number.isFinite(Date.parse(receivedAt)) ? <time dateTime={receivedAt}>{formatDate.format(new Date(receivedAt))}</time> : null}
            <span dir="auto">{sender?.trim() || t("unknownSender")}</span>
          </li>
        ))}
      </ul>
      {examples.length > collapsedCount ? (
        <button type="button" className="om-button om-button-secondary" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? t("less") : t("more", { count: examples.length - collapsedCount })}
        </button>
      ) : null}
    </>}
  </section>;
}

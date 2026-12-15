"use client";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { EmailPreviewLink } from "@/components/manager-workspace/EmailPreviewLink";
import timeline from "@/components/manager-workspace/projects.module.css";
import styles from "./relationship-profile.module.css";
import type { WorkspaceSourceEmailSummary } from "@/lib/types";
export function RelationshipInteractions({ emails }: { emails: WorkspaceSourceEmailSummary[] }) {
  const locale = useLocale();
  const t = useTranslations("route.relationships.detail.interactions");
  const dates = new Intl.DateTimeFormat(locale, { year: "numeric", month: "short", day: "numeric" });

  const groups = new Map<string, WorkspaceSourceEmailSummary[]>();
  for (const email of [...emails].sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt))) {
    const key = email.interactionKey ?? email.id;
    const group = groups.get(key) ?? [];
    group.push(email);
    groups.set(key, group);
  }

  const interactions = [...groups].map(([key, sources]) => {
    const summary = sources.find(email => email.aiSummary?.trim())?.aiSummary?.trim();
    return { key, sources, sentence: summary };
  });
  const unsummarized = interactions.filter(interaction => !interaction.sentence).flatMap(interaction => interaction.sources);
  const date = (email: WorkspaceSourceEmailSummary) => Number.isFinite(Date.parse(email.receivedAt))
    ? <time dateTime={email.receivedAt}>{dates.format(new Date(email.receivedAt))}</time>
    : null;
  const relatedEmails = (sources: WorkspaceSourceEmailSummary[]) => (
    <div className="om-interaction-sources">
      <p>{t("relatedEmails", { count: sources.length })}</p>
      <ul>
        {sources.map(email => (
          <li key={email.id}>
            <EmailPreviewLink messageId={email.id} className="om-interaction-email">
              <span>{email.subject || t("noSubject")}</span>
              {date(email)}
              <ChevronRight size={16} aria-hidden="true" />
            </EmailPreviewLink>
          </li>
        ))}
      </ul>
    </div>
  );

  return (
    <section className={styles.timeline} aria-label={t("aria")}>
      <h3>{t("title")}</h3>
      {!interactions.length ? <p className="om-object-row-meta">{t("noEmails")}</p> : null}
      <ol className={timeline.timeline}>
      {interactions.filter(interaction => interaction.sentence).map(({ key, sentence, sources }) => (
        <li className={timeline.timelineDay} key={key}>
          {date(sources[0])}
          <div className={timeline.timelineEntry}>
            <span className={timeline.timelineMarker} aria-hidden><span /></span>
            <details>
              <summary><span>{sentence}</span><ChevronDown size={16} aria-hidden="true" /></summary>
              {relatedEmails(sources)}
            </details>
            <div className={timeline.timelineMeta}><span>{sources[0].sender}</span><span>{t("relatedEmails", { count: sources.length })}</span></div>
          </div>
        </li>
      ))}
      </ol>
      {unsummarized.length ? (
        <details className="om-person-interaction om-person-interaction-unsummarized">
          <summary><span>{t("awaitingSummary")}</span><ChevronDown size={16} aria-hidden="true" /></summary>
          {relatedEmails(unsummarized)}
        </details>
      ) : null}
    </section>
  );
}

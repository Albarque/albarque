"use client";
import { useLocale } from "next-intl";
import { localizedCopy } from "@/lib/preferences";
import { recurringKnowledgeHref, type RecurringTaskMatch } from "@/lib/recurring-tasks";
export function RecurringTaskMatches({ matches, onFollowUp }: {
  matches: RecurringTaskMatch[];
  onFollowUp?: (instruction: string) => void;
}) {
  const locale = useLocale();
  const l = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  return <ol className="recurring-task-matches">
    {matches.map((match, index) => {
      const evidence = [match.url, match.title, match.summary ?? match.snippet, match.recommendation,
        ...(match.contextSources ?? []).map(source => source.title)].filter(Boolean).join("\n");
      return <li key={match.url}>
      <header>{match.recommendation && <span className="finding-rank">{index + 1}</span>}<a href={match.url} target="_blank" rel="noreferrer">{match.title}</a></header>
      {(match.summary || match.snippet) && <p>{match.summary || match.snippet}</p>}
      {match.recommendation && <p><strong>{l("Alba’s recommendation", "Alba 的建议", "Albaの推奨")} </strong>{match.recommendation}</p>}
      {!!match.contextSources?.length && <p className="recurring-tasks-meta">{l("Context used", "参考资料", "参照した資料")} · {match.contextSources.map((source, i) =>
        <span key={source.kind + source.id}>{i > 0 && " · "}<a href={recurringKnowledgeHref(source.kind, source.id)}>{source.title}</a>{source.quote && <q>{source.quote}</q>}</span>)}</p>}
      {onFollowUp && <div>
        <button type="button" className="om-button om-button-secondary" onClick={() => onFollowUp(l(
          "Check this source and help me decide what to do next: " + evidence,
          "请查看这个来源，帮我决定下一步：" + evidence,
          "この情報源を確認し、次に何をするか一緒に考えてください。" + evidence,
        ))}>{l("Ask Alba", "问问 Alba", "Albaに相談")}</button>
        <button type="button" className="om-button om-button-secondary" onClick={() => onFollowUp(l(
          "Review this source and help me prepare an unsent email draft. Ask me for the purpose, recipient or supporting details if needed. " + evidence,
          "请查看这个来源，帮我起草一封不发送的邮件。如有需要，请询问邮件目的、收件人或相关信息。" + evidence,
          "この情報源を確認し、未送信のメール下書きを作成してください。必要に応じて目的、宛先、関連情報を聞いてください。" + evidence,
        ))}>{l("Draft an email", "起草邮件", "メールを下書き")}</button>
      </div>}
    </li>; })}
  </ol>;
}

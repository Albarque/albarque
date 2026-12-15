"use client";
import { EmailPreviewLink } from "./EmailPreviewLink";
import { useLocale } from "next-intl";
import type { EmailSummaryReport } from "@/lib/types";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { lazy, Suspense, useEffect, useId, useRef, useState } from "react";
import { meaningfulBriefingAction } from "@/lib/briefing-topics";
import { briefingTimeZone } from "@/lib/briefing-run-date";
const BriefingEmailPanel = lazy(() => import("./BriefingEmailPanel"));
const messageMarkdownComponents: Components = {
  a: ({ href, children }) => {
    const query = href?.match(/^\/(?:[^/?#]+\/)?inbox\?([^#]*)/)?.[1];
    const messageId = query ? new URLSearchParams(query).get("message") : null;
    return messageId ? <EmailPreviewLink messageId={messageId}>{children}</EmailPreviewLink> : <a href={href}>{children}</a>;
  },
};
export function SafeMessageMarkdown({ children }: { children: string }) {
  // Generated Markdown must not trigger image requests to model-selected URLs.
  return <div className="manager-message-markdown"><ReactMarkdown skipHtml disallowedElements={["img"]} remarkPlugins={[remarkGfm]} components={messageMarkdownComponents}>{children}</ReactMarkdown></div>;
}
function ExpandableText({ text, showLabel, hideLabel }: { text: string; showLabel: string; hideLabel: string }) {
  const [expanded, setExpanded] = useState(false);
  const contentId = useId();
  const characters = Array.from(text);
  if (!text) return null;
  if (characters.length <= 600) return <SafeMessageMarkdown>{text}</SafeMessageMarkdown>;
  // Preserve the complete source when expanded; trim only the collapsed preview.
  const excerpt = characters.slice(0, 450).join("");
  const preview = excerpt.replace(/\s+\S*$/, "") || excerpt;
  return <div className="manager-briefing-details">
    <button type="button" className="manager-briefing-expand" aria-expanded={expanded} aria-controls={contentId} onClick={() => setExpanded(value => !value)}>
      {expanded ? hideLabel : showLabel}
    </button>
    <div id={contentId}>
      {expanded ? <SafeMessageMarkdown>{text}</SafeMessageMarkdown> : <p className="manager-briefing-preview">{preview}…</p>}
    </div>
  </div>;
}
export function BriefingReport({ report, timeZone }: { report: EmailSummaryReport; timeZone?: string }) {
  const instanceId = useId();
  const [previewId, setPreviewId] = useState<string>();
  const [previewOpen, setPreviewOpen] = useState(false);
  const requestId = useRef(0);
  const [requestedAction, setRequestedAction] = useState<{ kind: "draft_reply" | "review_draft"; requestId: number }>();
  useEffect(() => {
    const closeOther = (event: Event) => { if ((event as CustomEvent).detail !== instanceId) { setPreviewOpen(false); setRequestedAction(undefined); } };
    window.addEventListener("om-briefing-preview-open", closeOther);
    return () => window.removeEventListener("om-briefing-preview-open", closeOther);
  }, [instanceId]);
  function openEmail(id: string, kind?: "draft_reply" | "review_draft") {
    window.dispatchEvent(new CustomEvent("om-briefing-preview-open", { detail: instanceId }));
    setPreviewId(id); setPreviewOpen(true);
    setRequestedAction(kind ? { kind, requestId: ++requestId.current } : undefined);
  }
  const locale = useLocale();
  const zh = locale.startsWith("zh"), ja = locale.startsWith("ja");
  const labels = zh ? { details: "显示详情", hideDetails: "隐藏详情", next: "下一步", open: "打开邮件", empty: "此分组暂无邮件", shown: "显示" } : { details: "Show details", hideDetails: "Hide details", next: "Next step", open: "Open email", empty: "No emails in this group", shown: "Showing" };
  const date = (value: string, time = false) => {
    const parsed = new Date(value);
    if (!Number.isFinite(parsed.getTime())) return value;
    return new Intl.DateTimeFormat(locale, { timeZone: timeZone ? briefingTimeZone(timeZone) : undefined, month: "short", day: "numeric", ...(time ? { year: "numeric", hour: "numeric", minute: "2-digit" } : {}) }).format(parsed);
  };
  return <section className="manager-briefing-report" aria-label={report.title} data-preview-open={previewOpen}>
    <header><h2>{report.title}</h2><p className="manager-briefing-meta">{timeZone ? <>{(locale === "ja" ? "確認対象のメール" : zh ? "邮件范围" : "Email coverage")}: {report.windowLabel}</> : <>{report.windowLabel} · <time dateTime={report.generatedAt}>{date(report.generatedAt, true)}</time></>}</p></header>
    <ExpandableText text={report.overview} showLabel={labels.details} hideLabel={labels.hideDetails} />
    {report.groups.filter(group => group.topics ? group.topics.length > 0 : true).map((group) => <section className="manager-briefing-group" key={group.id} aria-label={group.label}>
      <h3><span className="manager-briefing-group-label">{group.label}</span><span className="manager-briefing-count">{group.totalItems ?? (group.topics ? group.topics.reduce((count, topic) => count + topic.sourceMessageIds.length, 0) : group.items.length)}</span></h3>
      <div className="manager-briefing-group-body">
      {group.totalItems != null && group.totalItems > (group.topics ? group.topics.reduce((count, topic) => count + topic.sourceMessageIds.length, 0) : group.items.length) ? <p className="manager-briefing-meta">{labels.shown} {group.topics ? group.topics.reduce((count, topic) => count + topic.sourceMessageIds.length, 0) : group.items.length} / {group.totalItems}</p> : null}
      <ExpandableText text={group.summary} showLabel={labels.details} hideLabel={labels.hideDetails} />
      {group.topics ? group.topics.map(topic => <article className="manager-briefing-topic" key={topic.id}>
        <h4>{topic.title}</h4><ExpandableText text={topic.summary} showLabel={labels.details} hideLabel={labels.hideDetails} />
        <div className="manager-briefing-sources">{topic.sources?.map((source, index) => <a key={source.messageId} href={`/${locale}/inbox?message=${encodeURIComponent(source.messageId)}`} title={source.subject} aria-label={`${labels.open}: ${source.subject}`} onClick={event => { event.preventDefault(); openEmail(source.messageId); }}><span aria-hidden>[{index + 1}]</span><span role="tooltip" className="manager-briefing-source-tooltip">{source.subject}</span></a>)}</div>
        {topic.actions?.filter(action => action.kind === "draft_reply" || action.kind === "review_draft").map(action => <button type="button" className="manager-briefing-topic-action" key={`${action.kind}:${action.messageId}`} onClick={() => openEmail(action.messageId, action.kind)}>{action.kind === "review_draft" ? ((ja ? "下書きを確認" : zh ? "查看草稿" : "Review draft")) : ((ja ? "返信を下書き" : zh ? "起草回复" : "Draft reply"))}</button>)}
      </article>) : null}
      {!group.topics && group.items.length === 0 ? <p className="manager-briefing-meta">{labels.empty}</p> : null}
      {!group.topics && group.items.map((item) => <article className="manager-briefing-item" key={item.id}>
        <h4>{item.subject}</h4>
        <p className="manager-briefing-meta">{item.fromEmail} · <time dateTime={item.receivedAt}>{date(item.receivedAt)}</time></p>
        <ExpandableText text={item.summary} showLabel={labels.details} hideLabel={labels.hideDetails} />
        {meaningfulBriefingAction(item.suggestedAction) ? <div className="manager-briefing-next"><strong>{labels.next}</strong><SafeMessageMarkdown>{item.suggestedAction!}</SafeMessageMarkdown></div> : null}
        {item.messageId ? <a className="manager-briefing-open" href={`/inbox?message=${encodeURIComponent(item.messageId)}`} title={item.subject} onClick={event => { event.preventDefault(); openEmail(item.messageId!); }}>{labels.open}</a> : null}
      </article>)}
      </div>
    </section>)}
    {previewId ? <Suspense fallback={<p role="status">{(locale === "ja" ? "メールを読み込み中…" : zh ? "正在加载邮件…" : "Loading email…")}</p>}><BriefingEmailPanel messageId={previewId} open={previewOpen} requestedAction={requestedAction} onClose={() => { setPreviewOpen(false); setRequestedAction(undefined); }} /></Suspense> : null}
  </section>;
}

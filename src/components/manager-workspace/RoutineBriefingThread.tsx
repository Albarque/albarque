"use client";
import { useEffect, useState, type ReactNode } from "react";
import { useLocale } from "next-intl";
import type { ChatMessage } from "@/lib/types";
import { briefingRunDate } from "@/lib/briefing-run-date";
function HistoricalBriefing({ label, children }: { label: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <details className="manager-briefing-history-run" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{label}</summary>{open ? children : null}
  </details>;
}
export function orderedBriefingMessages(messages: ChatMessage[]) {
  // Invalid dates retain their conversation order (newest last in storage).
  return messages.filter(message => message.briefing).map((message, index) => ({ message, index }))
    .sort((a, b) => {
      const stamp = (message: ChatMessage) => {
        const value = Date.parse(message.briefing?.report?.generatedAt ?? "");
        return Number.isFinite(value) ? value : -Infinity;
      };
      const left = stamp(a.message), right = stamp(b.message);
      return left === right ? b.index - a.index : left > right ? -1 : 1;
    }).map(item => item.message);
}
export function RoutineBriefingThread({ messages, timeZone, renderMessage }: {
  messages: ChatMessage[];
  timeZone: string;
  renderMessage: (message: ChatMessage) => ReactNode;
}) {
  const locale = useLocale();
  const zh = locale.startsWith("zh"), ja = locale.startsWith("ja");
  const [now, setNow] = useState(() => new Date());
  const [historyOpen, setHistoryOpen] = useState(false);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60000);
    return () => window.clearInterval(timer);
  }, []);
  const [latest, ...earlier] = orderedBriefingMessages(messages);
  const dateLabel = (message: ChatMessage) => {
    const value = message.briefing?.report?.generatedAt ?? "";
    const date = briefingRunDate(value, locale, timeZone, now);
    return <time dateTime={date.full ? value : undefined} title={date.full}>{date.label}</time>;
  };
  return <div className="manager-routine-briefings">
    {latest ? <section key={latest.id} className="manager-latest-briefing" data-latest-briefing={latest.id}>
      <header className="manager-briefing-run-date"><span>{(locale === "ja" ? "生成" : zh ? "生成于" : "Generated")}</span>{dateLabel(latest)}</header>
      {renderMessage(latest)}
    </section> : null}
    {earlier.length ? <details className="manager-briefing-history" onToggle={event => setHistoryOpen(event.currentTarget.open)}>
      <summary>{(locale === "ja" ? "以前のブリーフィング" : zh ? "往期简报" : "Earlier briefings")} <span>({earlier.length})</span></summary>
      {historyOpen ? earlier.map(message => <HistoricalBriefing key={message.id} label={<>{dateLabel(message)}<span>{message.briefing?.report?.title || ((ja ? "メールのブリーフィング" : zh ? "邮件简报" : "Email briefing"))}</span></>}>
        {renderMessage(message)}
      </HistoricalBriefing>) : null}
    </details> : null}
    {messages.filter(message => !message.briefing).map(message => <div key={message.id}>{renderMessage(message)}</div>)}
  </div>;
}

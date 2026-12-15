"use client";
import { ChevronDown, ChevronRight, FileText, Mail } from "lucide-react";
import { localizedCopy } from "@/lib/preferences";
import { emailUpdateNoteFiles, emailUpdateNoteText } from "@/lib/update-note-files";
import type { ChatMessage, InboxMessageListItem } from "@/lib/types";
import { useDownload } from "../downloads/DownloadProvider";
type Source = { id: string; title: string };
export function LatestUpdateEvidence({ item, sources, readerMessages, locale, onOpen, directEmailId }: {
  item: ChatMessage;
  sources: Source[];
  readerMessages: InboxMessageListItem[];
  locale: string;
  directEmailId?: string;
  onOpen: (id: string, trigger: HTMLButtonElement) => void;
}) {
  const download = useDownload();
  if (!sources.length) return null;
  const l = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  const groups = new Map<string, { title: string; entries: Array<{ id: string; date?: string; description?: string }> }>();
  const dateFormat = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" });
  for (const source of sources) {
    const email = readerMessages.find(entry => entry.id === source.id);
    const citation = item.citations?.find(entry => entry.id === source.id);
    const evidence = item.updateFinding?.sources.find(entry => entry.id === source.id && entry.type === "email");
    const title = (email?.subject || citation?.label || source.title)
      .replace(/^(?:(?:re|fw|fwd|返信|転送|回复|轉寄|转发)\s*[:：]\s*)+/iu, "").trim() || source.title;
    const key = title.toLocaleLowerCase();
    const group = groups.get(key) ?? { title, entries: [] };
    const at = email?.receivedAt || citation?.capturedAt || evidence?.receivedAt || evidence?.body.match(/^received_at: (.+)$/m)?.[1] ||
      (item.proactive?.sourceMessageId === source.id ? item.proactive.receivedAt : undefined);
    const label = item.proactive?.highlight?.sourceReferences?.find(ref => ref.messageId === source.id)?.label;
    const excerpt = email?.triage?.summary || (label && label !== title ? label : undefined) || citation?.excerpt || evidence?.quotes?.[0] || item.proactive?.highlight?.evidence.find(ref => ref.messageId === source.id)?.quote;
    const description = excerpt?.replace(/\s+/g, " ").trim();
    group.entries.push({ id: source.id, date: at, description: description && description.length > 150 ? description.slice(0, 147) + "…" : description });
    groups.set(key, group);
  }

  const allowed = new Set(sources.map(source => source.id));
  const noteText = [item.updateFinding?.summary ?? item.proactive?.highlight?.summary ?? item.body,
    item.updateFinding?.nextStep ?? item.proactive?.highlight?.nextStep].filter(Boolean).join(" ");
  const matchedFiles = readerMessages.filter(email => allowed.has(email.id)).flatMap(email => {
    const direct = email.id === directEmailId;
    const text = direct && item.todayReview?.kind === "email" ? emailUpdateNoteText(email) : noteText;
    return emailUpdateNoteFiles(email, text, direct);
  });
  const citedFiles = item.updateFinding?.sources.flatMap(source =>
    (source.attachments ?? []).map(file => ({ ...file, messageId: source.id }))) ?? [];
  const files = [...new Map([...(item.proactive?.highlight?.attachmentEvidence ?? []), ...citedFiles, ...matchedFiles]
    .filter(file => allowed.has(file.messageId))
    .map(file => [file.messageId + ":" + file.attachmentId, file])).values()];
  const count = sources.length;
  const label = l(count === 1 ? "1 source email" : `${count} source emails`, `${count} 封来源邮件`, `元のメール ${count} 件`);
  return <>
    {files.length > 0 && <ul className="om-update-note-files">
      {files.map(file => {
        const href = `/api/email/messages/${encodeURIComponent(file.messageId)}/attachments/${encodeURIComponent(file.attachmentId)}`;
        return <li key={href}><a href={href} download={file.filename} onClick={event => {
          if (download) { event.preventDefault(); download(href, file.filename); }
        }}><FileText size={17} aria-hidden="true" />{file.filename}</a></li>;
      })}
    </ul>}
    <details className="om-update-note-sources">
      <summary><Mail size={16} aria-hidden="true" />{label}<ChevronDown size={14} aria-hidden="true" /></summary>
      {[...groups.values()].map(group => <section key={group.title}>
        <h4>{group.title}</h4>
        <ul>{group.entries.sort((a, b) => (a.date ?? "").localeCompare(b.date ?? "")).map(({id, date, description}) => <li key={id}>
          <button type="button" onClick={event => onOpen(id, event.currentTarget)}>
            {date && Number.isFinite(Date.parse(date)) && <time dateTime={date}>{dateFormat.format(new Date(date))}</time>}
            <span>{description || l("Read email", "阅读邮件", "メールを読む")}</span>
            <ChevronRight size={14} aria-hidden="true" />
          </button>
        </li>)}</ul>
      </section>)}
    </details>
  </>;
}

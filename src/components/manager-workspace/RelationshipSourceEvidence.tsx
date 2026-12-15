"use client";
import { Mail } from "lucide-react";
import { useLocale } from "next-intl";
import { groupProposalEvidence } from "@/lib/proposal-evidence";
import type { ProposalFieldEvidence, ProposalSource, ReviewPacketSummary } from "@/lib/types";
export function relationshipPacketSources(packet: ReviewPacketSummary): ProposalSource[] {
  const sources = packet.proposalSources ?? [];
  const emailId = packet.source?.email?.id ?? packet.source?.messageId;
  const emails = new Map((packet.sources ?? []).map(email => [email.id, email]));
  if (packet.source?.email) emails.set(packet.source.email.id, packet.source.email);
  if (emailId && !emails.has(emailId)) emails.set(emailId, {
    id: emailId, sender: "", subject: "", summary: "", preview: "", receivedAt: "",
  });
  const existingEmails = new Set(sources.map(source => source.emailMessageId));
  return [...sources, ...[...emails.values()].filter(email => !existingEmails.has(email.id)).map(email => ({
    id: email.id, type: "email" as const, sourceKey: `email:${email.id}`, relation: "source" as const,
    emailMessageId: email.id, label: email.sender, senderIdentity: email.sender, subject: email.subject, receivedAt: email.receivedAt,
  }))];
}
const fieldNames: Record<string, [string, string]> = {
  email: ["Email address", "邮箱地址"],
  label: ["Name", "姓名"],
  organization: ["Affiliation", "所属机构"],
  organizationRole: ["Role", "职务"],
  relationshipSummary: ["Relationship context", "关系背景"],
  notes: ["Relationship context", "关系背景"],
  title: ["Role", "职务"],
  department: ["Department", "部门"],
  status: ["Affiliation status", "任职状态"],
};
export function RelationshipSourceEvidence({ sources, fields, excerpts, onOpenEmail }: {
  sources: ProposalSource[];
  fields: ProposalFieldEvidence[];
  excerpts: string[];
  onOpenEmail: (id: string) => void;
}) {
  const locale = useLocale();
  const zh = locale.startsWith("zh"), ja = locale.startsWith("ja");
  const dateFormatter = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
  const grouped = groupProposalEvidence(sources, fields);
  const quoteKey = (text: string) => text.trim().replace(/\s+/g, " ");
  const attributed = new Set(fields.map(field => quoteKey(field.excerpt)));
  const unlinkedQuotes = new Map<string, string>();
  for (const excerpt of excerpts) {
    const key = quoteKey(excerpt);
    if (key && !attributed.has(key) && !unlinkedQuotes.has(key)) unlinkedQuotes.set(key, excerpt);
  }
  const usedSources = new Set(grouped.fields.flatMap(field => field.sources.map(source => source.id)));
  const otherSources = grouped.sources.map(group => group.source).filter(source => !usedSources.has(source.id));

  const renderSource = (source: ProposalSource) => {
    const title = source.subject || source.label || ((ja ? "元のメール" : zh ? "来源邮件" : "Source email"));
    const received = source.receivedAt ? Date.parse(source.receivedAt) : NaN;
    const metadata = [source.senderIdentity, Number.isFinite(received) ? dateFormatter.format(received) : null].filter(Boolean).join(" · ");
    return source.emailMessageId ? (
      <button key={source.id} className="om-button om-button-quiet relationship-evidence-link" type="button" onClick={() => onOpenEmail(source.emailMessageId!)}>
        <Mail size={15} aria-hidden="true" />
        <span>{title}{metadata ? <small className="relationship-evidence-meta">{metadata}</small> : null}</span>
        <span className="quiet">{(ja ? "メールを開く" : zh ? "打开邮件" : "Open email")}</span>
      </button>
    ) : source.sourceKey.startsWith("memory:") && source.sourceId ? (
      <a key={source.id} href={`/knowledge?view=memory&memoryView=review&memoryEntry=${encodeURIComponent(source.sourceId)}`}>{title}</a>
    ) : <span key={source.id}>{title}</span>;
  };

  if (!grouped.fields.length && !otherSources.length && !unlinkedQuotes.size) {
    return <p className="quiet">{(locale === "ja" ? "ソース証拠が利用できません。" : zh ? "暂无可用的来源证据。" : "No source evidence is available.")}</p>;
  }
  return <div className="relationship-evidence-cards">
    {grouped.fields.map(({ evidence, sources: fieldSources }) => {
      const field = evidence.field.split(".").at(-1) ?? evidence.field;
      const label = fieldNames[field]?.[zh ? 1 : 0] ?? field.replace(/([a-z])([A-Z])/g, "$1 $2").replaceAll("_", " ");
      const value = typeof evidence.value === "string" ? evidence.value.trim() : "";
      return <article className="relationship-evidence-claim" key={evidence.id}>
        <p><strong>{label}</strong>{value ? <> · {value}</> : null}</p>
        {evidence.excerpt.trim() ? <blockquote>{evidence.excerpt}</blockquote> : null}
        {fieldSources.length ? fieldSources.map(renderSource) : <p className="quiet">{(ja ? "この内容には情報源のリンクが記録されていません。" : zh ? "此证据未关联来源。" : "No source link is recorded for this claim.")}</p>}
      </article>;
    })}
    {otherSources.length ? <section className="relationship-evidence-claim" aria-label={(locale === "ja" ? "関連ソース" : zh ? "相关来源" : "Related sources")}>
      <strong>{(locale === "ja" ? "関連ソース" : zh ? "相关来源" : "Related sources")}</strong>
      {otherSources.map(renderSource)}
    </section> : null}
    {unlinkedQuotes.size ? <section className="relationship-evidence-claim" aria-label={(locale === "ja" ? "ソースリンクなしの抜粋" : zh ? "未关联来源的摘录" : "Excerpts without a source link")}>
      <strong>{(locale === "ja" ? "ソースリンクなしの抜粋" : zh ? "未关联来源的摘录" : "Excerpts without a source link")}</strong>
      {[...unlinkedQuotes].map(([key, quote]) => <blockquote key={key}>{quote}</blockquote>)}
    </section> : null}
  </div>;
}

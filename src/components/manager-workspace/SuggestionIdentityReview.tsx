"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { notifyContextualReviewChanged } from "@/lib/contextual-review-events";
import { Fragment, useEffect, useRef, useState } from "react";
import { useLocale } from "next-intl";
import type { SuggestionDuplicateGroup } from "@/lib/suggestion-identity";
/** Shared by contextual and full proposal review; no approval is possible here. */
export function SuggestionIdentityReview({group, onDecided, onOpenEmail, onRefresh, showSources=true}: {
  group: SuggestionDuplicateGroup;
  showSources?: boolean;
  onOpenEmail?: (id: string) => void;
  onRefresh?: () => void | Promise<void>;
  onDecided: (proposalId: string) => void | Promise<void>;
}) {
  const { proposals } = useProductTransport();
  const interfaceLocale = useLocale(), zh = interfaceLocale.startsWith("zh"), ja = interfaceLocale.startsWith("ja");
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const inFlight = useRef(false),active=useRef(true);
  useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
  async function decide(decision: "same" | "separate") {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError("");
    try {
      const result = await proposals.suggestionGroups.decide(group.id, {
        decision, version: group.version,
        members: group.members.map(({id, updatedAt}) => ({id, updatedAt})),
        savedRecords: (group.savedRecords??[]).map(({id,updatedAt})=>({id,updatedAt})),
      });
      if(active.current) await onDecided(result.proposalId);
      notifyContextualReviewChanged();
    } catch (e) { setError((e as Error).message); }
    finally { inFlight.current = false; setBusy(false); }
  }
  const sources=Array.from(new Map(group.members.flatMap(m=>m.sources??[]).map(s=>[s.sourceKey.replace(/:(?:revision|r):?[0-9]+$/i,""),s])).values());
  const evidence=Array.from(new Set(group.members.flatMap(m=>m.evidence??[]).map(q=>q.trim())));
  return <section className="relationship-review-section suggestion-identity-review" aria-label={(interfaceLocale === "ja" ? "重複提案のレビュー" : zh ? "重复建议审核" : "Duplicate suggestion review")}>
    <h3>{(interfaceLocale === "ja" ? "これらは同じですか？" : zh ? "这些建议是否相同？" : "Are these the same?")}</h3>
    <p>{ja ? "名前や別名が重なっていますが、同一人物かはまだ分かりません。情報源を確認して「同じ」か「別のまま」を選んでください。決めるまで承認できません。" : zh ? "姓名或别名重叠，但尚不能确定身份。请核对来源，再选择“相同”或“保持独立”。决定前无法批准。" : group.explanation}</p>
    <p className="quiet">{(interfaceLocale === "ja" ? "このグループは1つの提案としてカウントされます。承認はまだ行われていません。" : zh ? "此组只计为一条待审核建议，尚未批准任何内容。" : "This group counts as one suggestion. Nothing has been approved.")}</p>
    {group.savedRecords?.map(record=><article key={record.id} className="relationship-review-section"><h4>{record.title} <span className="quiet">{ja?"保存済み":zh?"已保存":"Already saved"}</span></h4><p>{String(record.value.email??"")}</p><p>{String(record.value.notes??"")}</p></article>)}
    {group.members.map(member => {
      const value = member.description?.value;
      const shown = new Set<string>();
      return <article key={member.id} className="relationship-review-section">
        <h4>{String(value?.label??member.title)}</h4>
        {value?.localizedLabels && typeof value.localizedLabels==="object" ? <p>{Object.values(value.localizedLabels).filter((name):name is string=>typeof name==="string"&&name!==value.label).join(" · ")}</p> : null}
        {value ? <dl className="relationship-review-details">{Object.entries(value).filter(([key,v]) => ["email","organization","relationshipSummary","notes","title","startsAt","endsAt","dueAt","location"].includes(key) && typeof v === "string" && v && !shown.has(v.trim()) && !!shown.add(v.trim())).map(([key,v]) => <Fragment key={key}><dt>{({label:zh?"姓名":"Name",email:zh?"邮箱":"Email",organization:zh?"机构":"Organization",relationshipSummary:zh?"关系背景":"Context",notes:zh?"证据与备注":"Evidence and notes",title:zh?"标题":"Title",startsAt:zh?"开始":"Start",endsAt:zh?"结束":"End",dueAt:zh?"截止":"Due",location:zh?"地点":"Location"} as Record<string,string>)[key]}</dt><dd>{String(v)}</dd></Fragment>)}</dl> : null}
        {member.description?.sources?.length ? <p className="quiet">{(ja ? "情報源：" : zh ? "来源数量：" : "Sources: ")}{member.description.sources.length}</p> : null}
      </article>;
    })}
    {showSources&&sources.length?<div><h4>{(interfaceLocale === "ja" ? "ソース" : zh?"来源":"Sources")}</h4>{sources.map(s=><p key={s.sourceKey}>{s.emailMessageId&&onOpenEmail?<button className="om-button om-button-ghost" onClick={()=>onOpenEmail(s.emailMessageId!)}>{s.label}</button>:s.sourceKey.startsWith("memory:")?<a href={`/knowledge?view=memory&memoryView=review&memoryEntry=${encodeURIComponent(s.sourceId)}`}>{s.label}</a>:s.label}</p>)}{evidence.map(q=><blockquote key={q}>{q}</blockquote>)}</div>:null}
    {error ? <p role="alert">{ja ? "レビューが変更されたか、保存できませんでした。レビューを更新してからもう一度お試しください。変更内容は残っています。" : zh ? "审核已变更或无法保存。请刷新审核后重试，已有修改仍保留。" : error}</p> : null}
    {error&&onRefresh?<button className="om-button om-button-secondary" disabled={busy} onClick={()=>void onRefresh()}>{(interfaceLocale === "ja" ? "レビューを更新" : zh?"刷新审核":"Refresh review")}</button>:null}
    <div className="suggestion-identity-actions">
      <button className="om-button om-button-secondary" disabled={busy} onClick={() => void decide("separate")}>{(interfaceLocale === "ja" ? "別々に保持" : zh ? "保持独立" : "Keep separate")}</button>
      <button className="om-button om-button-primary" disabled={busy} onClick={() => void decide("same")}>{busy ? ((interfaceLocale === "ja" ? "保存中…" : zh ? "正在保存…" : "Saving…")) : ((interfaceLocale === "ja" ? "同じ" : zh ? "相同" : "Same"))}</button>
    </div>
  </section>;
}

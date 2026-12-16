"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale } from "next-intl";
import { CalendarDays, MapPin } from "lucide-react";
import { localizedCopy } from "@/lib/preferences";
import { mergeReminderMinutes } from "@/lib/calendar-merge-preview";
import { useProductTransport } from "@/lib/product-transport/context";
import { announceCalendarReviewDecision, announceCalendarReviewResolution, type MergeDecision, type PreparedMerge as Review } from "@/lib/calendar-review-client";
import { SafeMessageMarkdown } from "./BriefingReport";
import { UpdateCalendarColorReview } from "./UpdateCalendarColorReview";
type Props={id:string;disabled:boolean;color?:boolean;assistantName?:string;onAsk:(question:string)=>void;onComplete?:(status:"completed"|"kept_both"|"color_applied"|"color_kept")=>void};
export function UpdateCalendarComparison(props:Props){
 return props.color ? <UpdateCalendarColorReview id={props.id} disabled={props.disabled} onComplete={props.onComplete}/> : <UpdateCalendarMergeComparison {...props}/>;
}
function UpdateCalendarMergeComparison({id,disabled,onAsk,assistantName,onComplete}:Props){
 const {calendarReview}=useProductTransport();
 const locale=useLocale(),l=useCallback((en:string,zh:string,ja:string)=>localizedCopy(locale,en,zh,ja),[locale]);
 const name=assistantName?.trim()||"Alba";
 const [review,setReview]=useState<Review>(),[busy,setBusy]=useState(true),[error,setError]=useState(""),[outcome,setOutcome]=useState<string>(),[attempt,setAttempt]=useState(0);
 const mounted=useRef(true),lock=useRef(false);
  if (useInputsChanged(id, locale, attempt, l, name, calendarReview)) {
    setReview(undefined); setOutcome(undefined); setBusy(true); setError("");
  }
  useEffect(()=>{mounted.current=true;const controller=new AbortController();
  void (async()=>{try{
   const result=await calendarReview.prepareMerge(id,locale,controller.signal);if(controller.signal.aborted)return;
   if("resolution" in result)setOutcome(result.resolution);else setReview(result.review);
  }catch{if(!controller.signal.aborted)setError(l(`${name} could not prepare the combined event. Try again; your events are unchanged.`,`${name} 未能准备合并预览。请重试，日程尚未更改。`,`${name}がまとめる予定を準備できませんでした。予定は変更されていません。再試行してください。`));}
  finally{if(!controller.signal.aborted)setBusy(false);}})();
  return()=>{mounted.current=false;controller.abort();};
 },[id,locale,attempt,l,name,calendarReview]);
 async function decide(action:MergeDecision){
  if(lock.current||!review)return;lock.current=true;setBusy(true);setError("");
  try{const {status}=await calendarReview.decideMerge(id,action,review);
   if(status==="completed"||status==="kept_both"){
    announceCalendarReviewResolution(id);
    announceCalendarReviewDecision();
    if(mounted.current){setOutcome(status);onComplete?.(status);}
   }
   else if(mounted.current) setError(l("Some changes could not be confirmed. Check the calendar before trying again.","部分更改未能确认，请先检查日历。","一部の変更を確認できませんでした。再試行の前にカレンダーをご確認ください。"));
  }catch(failure){if(mounted.current)setError(failure instanceof Error&&failure.message==="changed"?l("The events changed. Prepare a new preview before confirming.","日程已变化，请重新生成预览再确认。","予定が変わりました。新しいプレビューを確認してください。"):l("Cleanup could not be confirmed. Check the calendar before trying again.","未能确认整理结果，请先检查日历。","整理結果を確認できませんでした。再試行の前にカレンダーをご確認ください。"));}
  finally{lock.current=false;if(mounted.current)setBusy(false);}
 }
 const preview=review?.preview;
 const eventTime=(startsAt:string,endsAt:string|undefined,allDay:boolean)=>{
  if(allDay){const start=startsAt.slice(0,10),end=endsAt?new Date(Date.parse(endsAt.slice(0,10))-86400000).toISOString().slice(0,10):start;return start+(end>start?" – "+end:"")+" · "+l("Date only","仅日期","日付のみ");}
  const start=new Date(startsAt),end=endsAt?new Date(endsAt):undefined;
  const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
  const dateFormat=new Intl.DateTimeFormat(locale,{month:"short",day:"numeric",weekday:"short",timeZone:zone});
  return dateFormat.format(start)+" "+new Intl.DateTimeFormat(locale,{hour:"numeric",minute:"2-digit",timeZone:zone}).format(start)+(end?" – "+(dateFormat.format(start)!==dateFormat.format(end)?dateFormat.format(end)+" ":"")+new Intl.DateTimeFormat(locale,{hour:"numeric",minute:"2-digit",timeZone:zone}).format(end):"");
 };
 const canEditEvents=Boolean(review&&review.comparison.events.find(e=>e.id===preview?.retainedId)?.canEdit&&review.comparison.events.filter(e=>e.id!==preview?.retainedId).every(e=>e.canDelete));
 const canApply=canEditEvents&&!preview?.conflictingSeating;
 const minutes=mergeReminderMinutes(preview?.reminders);
 if(outcome)return <div className="om-calendar-merge" role="status">{outcome==="completed"?l("Combined into one event.","已合并为一条日程。","予定を1件にまとめました。"):outcome==="resolved"?l("This calendar concern is resolved.","此日程问题已解决。","この予定の確認は解決済みです。"):l("Both events will stay.","保留两条日程。","2件とも残します。")}</div>;
 return <section className="om-calendar-merge" aria-label={l("Combined event preview","合并日程预览","まとめる予定のプレビュー")}>
  <h3>{l("Combine into one event","合并为一条日程","予定を1件にまとめます")}</h3>
  <p className="om-calendar-merge-intro">{preview?l(`${name} has brought the useful details together.`,`${name} 已整理其中的有用信息。`,"同じ予定が重複しています。必要な情報をまとめました。"):l(`${name} will bring the useful details into one preview.`,`${name} 将整理有用信息，生成一条合并预览。`,`${name}が必要な情報をまとめて、プレビューを作成します。`)}</p>
  {busy&&!preview&&<p role="status">{l(`${name} is preparing the combined event…`,`${name} 正在准备合并预览…`,`${name}がまとめる内容を準備しています…`)}</p>}
  {preview&&review&&<>
   <article className="om-calendar-merge-result"><h4>{preview.title}</h4>
    <div className="om-calendar-merge-row"><CalendarDays size={18} aria-hidden/><div><strong>{eventTime(preview.startsAt,preview.endsAt,preview.allDay)}</strong>{preview.estimatedEnd&&<span className="om-calendar-merge-estimate">{l("Estimated finish","结束时间为估计值","終了は目安")}</span>}</div></div>
    {preview.location&&<div className="om-calendar-merge-row"><MapPin size={18} aria-hidden/><span>{preview.location}</span></div>}
    <div className="om-calendar-merge-facts">{preview.details.filter(d=>["seat","preparation"].includes(d.kind)).slice(0,3).map((d,i)=><div key={d.sourceId+i}><span>{d.kind==="seat"?l("Seating","座席","座席"):l("Bring / prepare","准备事项","準備")}</span><strong>{d.text}</strong></div>)}<div><span>{l("Reminder","提醒","通知")}</span><strong>{minutes!==undefined?l(minutes+" minutes before", "提前 "+minutes+" 分钟",minutes+"分前"):l("Retained event settings","保留日程的设置","残す予定の設定")}</strong></div></div>
    {!!preview.links.length&&<a className="om-calendar-merge-source" href={preview.links[0]} target="_blank" rel="noreferrer">{l("Tickets and original email","票券与原始邮件","チケット・元のメール")}</a>}
   </article>
   <p className="om-calendar-merge-impact">{l("The extra entries will be removed after this combined event is saved.","保存合并日程后，将移除多余条目。","この内容を保存してから、重複した予定を削除します。")}</p>
   <details className="om-calendar-merge-evidence"><summary>{l("Review originals and saved details","查看原始日程和保存内容","元の予定と保存内容を確認")}</summary>
    <p>{l("Existing colors stay. The preview includes the reminder setting that will be saved.","保留现有颜色，提醒将使用预览中展示的设置。","現在の色を保ち、プレビューに表示した通知設定を保存します。")}</p>
    <h5>{l("Notes to save","将保存的备注","保存するメモ")}</h5><SafeMessageMarkdown>{preview.notes||l("No additional notes.","没有补充备注。","追加のメモはありません。")}</SafeMessageMarkdown>
    {preview.links.slice(1).map((link,i)=><p key={link}><a href={link} target="_blank" rel="noreferrer">{l("Source","来源","出典")} {i+2}</a></p>)}
    {review.comparison.events.map(event=><div className="om-calendar-merge-original" key={event.id}><strong>{event.title}</strong><span>{eventTime(event.startsAt,event.endsAt,event.allDay)}</span>{event.location&&<span>{event.location}</span>}{event.htmlLink&&/^https:\/\/(?:www\.)?(?:google\.com|calendar\.google\.com)\//i.test(event.htmlLink)&&<a href={event.htmlLink} target="_blank" rel="noreferrer">{l("Open in Google Calendar","在 Google 日历中打开","Google カレンダーで開く")}</a>}<details><summary>{l("Original notes","原始备注","元のメモ")}</summary><SafeMessageMarkdown>{event.notes}</SafeMessageMarkdown></details></div>)}
   </details>
   {preview.conflictingSeating&&<p role="status">{l("The seating details differ. Revise the preview before combining.","座席信息不一致，请先修改预览再合并。","座席情報が一致しません。まとめる前にプレビューを修正してください。")}</p>}
   {!canEditEvents&&<p role="status">{l("This calendar needs a manual change. Revise with Mina or open the original entries.","此日历需要手动更改。可请 Mina 修改，或打开原日程。","このカレンダーは手動での変更が必要です。Minaに修正を頼むか、元の予定を開いてください。")}{review.comparison.events.filter(e=>e.htmlLink&&/^https:\/\/(?:www\.)?(?:google\.com|calendar\.google\.com)\//i.test(e.htmlLink)).map(e=><a key={e.id} href={e.htmlLink} target="_blank" rel="noreferrer"> {e.title}</a>)}</p>}
   <footer className="om-calendar-merge-footer"><button type="button" className="om-button om-button-quiet" disabled={disabled||busy} onClick={()=>void decide("keep_both")}>{l("Keep both","保留两条","2件とも残す")}</button><div><button type="button" className="om-button om-button-secondary" disabled={disabled||busy} onClick={()=>onAsk(l("Please revise the proposed combined event. I want to change: ","请修改合并日程预览。我想更改：","まとめる予定を修正してください。変更したい点："))}>{l("Revise","修改","修正する")}</button><button type="button" className="om-button om-button-primary" disabled={disabled||busy||!canApply} onClick={()=>void decide("apply")}>{l("Combine into one event","合并为一条日程","1件にまとめる")}</button></div></footer>
  </>}
  {error&&<div role="alert"><p>{error}</p><button type="button" className="om-button om-button-secondary" disabled={busy} onClick={()=>setAttempt(n=>n+1)}>{l("Prepare preview again","重新准备预览","プレビューを再作成")}</button></div>}
 </section>;
}

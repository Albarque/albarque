"use client";
import { useClock } from "@/lib/use-render-inputs";
import { useEffect, useId, useRef, useState } from "react";
import { useLocale } from "next-intl";
import { Check, Clock3 } from "lucide-react";
import { localizedCopy } from "@/lib/preferences";
import type { ScheduleDeletionProposal } from "@/lib/schedule-deletion-proposals";
import { useProductTransport } from "@/lib/product-transport/context";
import type { LiveScheduleProposal as LiveProposal } from "@/lib/schedule-review-client";
import styles from "./schedule-removal.module.css";
type Proposal = ScheduleDeletionProposal;
type Result = "deleted" | "unverified";
/** How long the read-only live check may take before the dialog gives up and says so. */
export const LIVE_CHECK_LIMIT_MS = 60_000;
function sameProposal(saved: Proposal, live: LiveProposal) {
  return JSON.stringify([saved.occurrence,saved.reason,saved.evidence]) ===
    JSON.stringify([live.occurrence,live.reason,live.evidence]);
}
export function UpdateScheduleDeletionReview({id,disabled,initialProposals,checkedAt,notes,sourceLinks,onRemoved}:{
  id:string; disabled:boolean; initialProposals?:Proposal[]; checkedAt?:string; notes?:string; sourceLinks?:React.ReactNode;
  /** Dates were removed from Google Calendar, so lists showing this review should reload. */
  onRemoved?:(count:number) => void;
}) {
  const locale = useLocale(), l = (en:string,zh:string,ja:string) => localizedCopy(locale,en,zh,ja);
  const { scheduleReview } = useProductTransport();
  const now = useClock(60_000);
  const confirmationId = useId();
  const [saved,setSaved] = useState<Proposal[]>();
  const [selected,setSelected] = useState<string[]>([]);
  const [focused,setFocused] = useState<string>();
  const [results,setResults] = useState<Record<string,Result>>({});
  const [confirmation,setConfirmation] = useState<Proposal[]>();
  const [busy,setBusy] = useState(false);
  const [failure,setFailure] = useState<"load"|"changed"|"timeout">();
  // Which selected dates failed the live check, so the alert can name them instead of saying "one or more".
  const [unverified,setUnverified] = useState<string[]>([]);
  const [progress,setProgress] = useState<{done:number;total:number}>();
  const [outcome,setOutcome] = useState<{deleted:number;unverified:number}>();
  const [attempt,setAttempt] = useState(0);
  const [reloading,setReloading] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const evidencePane = useRef<HTMLElement>(null);
  const reviewPane = useRef<HTMLElement>(null);
  const lock = useRef(false);
  const proposals = saved ?? initialProposals;
  // A removal saved earlier counts like one made now, so reopening never offers a removed date again.
  const resultFor = (item:Proposal):Result|undefined => results[item.occurrence.id] ?? item.removal;
  const available = proposals?.filter(item => !resultFor(item)) ?? [];
  const chosen = available.filter(item => selected.includes(item.occurrence.id));
  const evidence = proposals?.find(item => item.occurrence.id === focused) ?? proposals?.[0];
  const pending = reloading || !proposals && !failure;
  const dateFormat = new Intl.DateTimeFormat(locale,{weekday:"short",month:"short",day:"numeric",year:"numeric"});
  const timeFormat = new Intl.DateTimeFormat(locale,{hour:"numeric",minute:"2-digit"});
  const dateLabel = (startsAt:string) => {
    const date = new Date(startsAt);
    return Number.isFinite(date.getTime()) ? dateFormat.format(date) : startsAt;
  };
  const timeLabel = (event:Proposal["occurrence"]) => {
    const start = new Date(event.startsAt), end = event.endsAt ? new Date(event.endsAt) : undefined;
    if (!Number.isFinite(start.getTime())) return "";
    return timeFormat.format(start) + (end && Number.isFinite(end.getTime()) ? " – " + timeFormat.format(end) : "");
  };
  const longLabel = (event:Proposal["occurrence"]) => [dateLabel(event.startsAt),timeLabel(event)].filter(Boolean).join(", ");
  const proposedAt = checkedAt && Number.isFinite(Date.parse(checkedAt))
    ? new Intl.DateTimeFormat(locale,{dateStyle:"medium",timeStyle:"short"}).format(new Date(checkedAt)) : undefined;
  const sharedTitle = proposals?.[0] && proposals.every(item => item.occurrence.title === proposals[0].occurrence.title) ? proposals[0].occurrence.title : undefined;

  useEffect(() => {
    if (initialProposals && attempt === 0) return;
    const controller = new AbortController();
    void scheduleReview.loadSaved(id,controller.signal).then(value => {
      if (!controller.signal.aborted) setSaved(value);
    }).catch(() => {
      if (!controller.signal.aborted) setFailure("load");
    }).finally(() => {if (!controller.signal.aborted) setReloading(false);});
    return () => controller.abort();
  },[id,attempt,initialProposals,scheduleReview]);

  useEffect(() => {
    const element = dialog.current;
    if (confirmation && element && !element.open) {
      if (typeof element.showModal === "function") element.showModal();
      else element.setAttribute("open","");
    }
  },[confirmation]);

  async function removeSelected(items: Proposal[]) {
    if (lock.current || disabled || !items.length) return;
    lock.current = true;
    setBusy(true);
    setFailure(undefined);
    setUnverified([]);
    setOutcome(undefined);
    setProgress(undefined);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      // The live check is read-only, so a slow one can be abandoned; without a limit the dialog could wait forever.
      const live = await Promise.race([
        scheduleReview.loadLive(id,items.map(item => item.occurrence.id)),
        new Promise<never>((_,reject) => {timer = setTimeout(() => reject(new Error("timeout")),LIVE_CHECK_LIMIT_MS);}),
      ]);
      const byId = new Map(live.map(item => [item.occurrence.id,item]));
      // Stop the entire selection before any write if it no longer matches the reviewed dates and evidence.
      const stale = items.filter(item => {
        const match = byId.get(item.occurrence.id);
        return !match?.available || !match.revision || !sameProposal(item,match);
      });
      if (stale.length) {
        setUnverified(stale.map(item => longLabel(item.occurrence)));
        throw new Error("changed");
      }
      const requests = items.map(item => ({eventId:item.occurrence.id,revision:byId.get(item.occurrence.id)!.revision!}));
      const next: Record<string,Result> = {};
      for (const [index,request] of requests.entries()) {
        setProgress({done:index,total:requests.length});
        try {
          next[request.eventId] = await scheduleReview.remove(id,request.eventId,request.revision);
        } catch {
          next[request.eventId] = "unverified";
        }
      }
      setResults(current => ({...current,...next}));
      const values = Object.values(next);
      setOutcome({deleted:values.filter(value => value === "deleted").length,unverified:values.filter(value => value !== "deleted").length});
      setSelected([]);
      const removed = values.filter(value => value === "deleted").length;
      if (removed) onRemoved?.(removed);
    } catch (error) {
      setFailure(error instanceof Error && error.message === "timeout" ? "timeout" : "changed");
    } finally {
      clearTimeout(timer);
      dialog.current?.close?.();
      setConfirmation(undefined);
      setProgress(undefined);
      setBusy(false);
      lock.current = false;
    }
  }

  const allSelected = chosen.length > 0 && chosen.length === available.length;
  const blocked = disabled || busy || pending || !!failure;
  const showEvidence = (eventId:string) => {
    setFocused(eventId);
    if (reviewPane.current && reviewPane.current.clientWidth <= 630) evidencePane.current?.scrollIntoView?.({block:"nearest"});
  };
  return <section ref={reviewPane} className={styles.review} aria-label={l("Review schedule changes","审核日程更改","予定の変更を確認")} aria-busy={busy || pending}>
    <header className={styles.intro}>
      <div>
        <h3>{proposals?.length ? l(
          proposals.length === 1 ? "Review 1 proposed removal" : "Review "+proposals.length+" proposed removals",
          "审核 "+proposals.length+" 项移除建议",
          proposals.length+" 件の削除提案を確認",
        ) : l("Calendar schedule review","日程审核","予定の変更を確認")}</h3>
        {proposals && proposals.length > 0 && <p>{sharedTitle
          ? l("Each date you select is deleted from Google Calendar as a single occurrence of “"+sharedTitle+"”. The recurring series and every other date stay.",
            "所选的每个日期会作为“"+sharedTitle+"”的单次日程从 Google 日历中删除。重复系列和其他日期保持不变。",
            "選択した日付は「"+sharedTitle+"」の1回分として Google カレンダーから削除されます。繰り返し予定とほかの日付はそのまま残ります。")
          : l("Each date you select is deleted from Google Calendar as a single occurrence. The recurring series and every other date stay.",
            "所选的每个日期会作为单次日程从 Google 日历中删除。重复系列和其他日期保持不变。",
            "選択した日付は1回分として Google カレンダーから削除されます。繰り返し予定とほかの日付はそのまま残ります。")}</p>}
      </div>
      {proposedAt && <span className={styles.checked}><Check size={15} aria-hidden />{l("Proposed "+proposedAt,"建议于 "+proposedAt,proposedAt+" に提案")}</span>}
    </header>
    {pending && <p role="status">{l("Loading saved proposals…","正在加载已保存的建议…","保存済みの提案を読み込み中…")}</p>}
    {proposals?.length === 0 && <p>{l("There are no proposed removals for this schedule.","此日程没有移除建议。","この予定の削除提案はありません。")}</p>}
    {proposals && proposals.length > 0 && <div className={styles.grid}>
      <div className={styles.list}>
        <header className={styles.listHeader}><h4>{l("Calendar occurrences","单次日程","各回の予定")}</h4>
          {available.length > 1 && <button type="button" className={styles.quiet} disabled={blocked} onClick={() => setSelected(allSelected ? [] : available.map(item => item.occurrence.id))}>
            {allSelected ? l("Clear selection","清除选择","選択を解除") : l("Select all","全选","すべて選択")}
          </button>}
        </header>
        {proposals.map(item => {
          const event = item.occurrence;
          const date = new Date(event.startsAt);
          const result = resultFor(item);
          const label = dateLabel(event.startsAt);
          const past = Number.isFinite(date.getTime()) && date.getTime() < now;
          return <div className={styles.row} data-current={evidence?.occurrence.id === event.id || undefined} key={event.id}>
            <label className={styles.choice}>
              <input type="checkbox" aria-label={event.title+" · "+label} checked={selected.includes(event.id)}
                disabled={blocked || !!result} onChange={change => setSelected(current => change.target.checked ? [...current,event.id] : current.filter(value => value !== event.id))} />
              <span className={styles.date}><strong>{label}</strong>{timeLabel(event) && <small>{timeLabel(event)}</small>}
                {past && <small className={styles.past}>{l("Already passed","已过去","終了済み")}</small>}</span>
              <span className={styles.reason}>{result ? <span role="status">{result === "deleted"
                ? l("This occurrence was removed.","已移除此单次日程。","この回を削除しました。")
                : l("Check the calendar to confirm the result.","请在日历中确认结果。","結果はカレンダーで確認してください。")}</span>
                : <><span className={styles.why}>{l("Why: ","原因：","理由：")}</span>{item.reason}</>}</span>
            </label>
            <button className={styles.evidenceButton} type="button" aria-pressed={evidence?.occurrence.id === event.id}
              aria-label={l("Show evidence for "+label,"查看 "+label+" 的依据",label+" の根拠を表示")}
              onClick={() => showEvidence(event.id)}>{l("Evidence","依据","根拠")}</button>
          </div>;
        })}
      </div>
      <aside className={styles.evidence} ref={evidencePane}>
        <h4>{l("Schedule evidence","日程依据","予定の根拠")}</h4>
        <div aria-live="polite">{evidence?.evidence.map((source,index) => <figure key={source.sourceId+index}>
          <figcaption>{source.title}{source.location && <small>{source.location}</small>}</figcaption>
          <blockquote>{source.quote}</blockquote>
        </figure>)}</div>
        {sourceLinks}
      </aside>
      {notes && <aside className={styles.notes}><Clock3 size={16} aria-hidden /><div><h4>{l("Schedule notes","日程备注","予定の補足")}</h4><p>{notes}</p></div></aside>}
    </div>}
    {failure && <div className={styles.failure} role="alert">
      <p>{failure === "load"
        ? l("The saved proposals couldn’t be loaded.","无法加载已保存的建议。","保存済みの提案を読み込めませんでした。")
        : failure === "timeout"
          ? l("Checking Google Calendar and the sources took too long. Nothing was removed. Reload the review to try again.","核对 Google 日历和来源超时。未移除任何日程。请重新加载后再试。","Google カレンダーと根拠の確認に時間がかかりすぎました。何も削除していません。再読み込みしてやり直してください。")
          : unverified.length
            ? l("Nothing was removed. These dates no longer match Google Calendar or their sources, or were already changed: "+unverified.join("; ")+". Reload the review before trying again.",
              "未移除任何日程。以下日期与 Google 日历或来源不再一致，或已被更改："+unverified.join("；")+"。请重新加载后再试。",
              "何も削除していません。次の日付が Google カレンダーまたは根拠と一致しないか、すでに変更されています："+unverified.join("、")+"。再読み込みしてからやり直してください。")
            : l("Nothing was removed. The source emails or Google Calendar could not be verified. Reload the review before trying again.","未移除任何日程。无法核对来源邮件或 Google 日历。请重新加载后再试。","何も削除していません。元のメールまたは Google カレンダーを確認できませんでした。再読み込みしてからやり直してください。")}</p>
      <button type="button" className={styles.quiet} onClick={() => {setReloading(true);setFailure(undefined);setUnverified([]);setOutcome(undefined);setSelected([]);setAttempt(value=>value+1);}}>{l("Reload review","重新加载审核","確認を再読み込み")}</button>
    </div>}
    {proposals && proposals.length > 0 && <footer className={styles.footer}>
      <div><strong aria-live="polite">{l(chosen.length+" of "+proposals.length+" selected","已选择 "+chosen.length+" 项，共 "+proposals.length+" 项",proposals.length+" 件中 "+chosen.length+" 件を選択")}</strong>
        <small>{l("The recurring series stays on your calendar.","重复日程系列仍保留在日历中。","繰り返し予定はカレンダーに残ります。")}</small>
        {outcome && <small role="status" className={styles.outcome}>{outcome.unverified
          ? l(outcome.deleted+" removed from Google Calendar. "+outcome.unverified+" could not be confirmed — check Google Calendar for those dates.",
            "已从 Google 日历移除 "+outcome.deleted+" 项；"+outcome.unverified+" 项无法确认，请在 Google 日历中查看这些日期。",
            outcome.deleted+" 件を Google カレンダーから削除しました。"+outcome.unverified+" 件は確認できなかったため、Google カレンダーで該当日を確認してください。")
          : l(outcome.deleted+" removed from Google Calendar.","已从 Google 日历移除 "+outcome.deleted+" 项。",outcome.deleted+" 件を Google カレンダーから削除しました。")}</small>}</div>
      <button className={styles.primary} type="button" disabled={blocked || !chosen.length} onClick={() => setConfirmation(chosen)}>
        {l("Review removals","审核移除项","削除内容を確認")}{chosen.length > 0 && " ("+chosen.length+")"}
      </button>
    </footer>}
    {confirmation && <dialog className={styles.confirmation} ref={dialog} aria-labelledby={confirmationId}
      onCancel={event => {event.preventDefault();if (!busy) {event.currentTarget.close();setConfirmation(undefined);}}}>
      <h4 id={confirmationId}>{l(confirmation.length === 1 ? "Remove this occurrence?" : "Remove "+confirmation.length+" occurrences?",
        "移除这 "+confirmation.length+" 次日程？",confirmation.length+" 回分の予定を削除しますか？")}</h4>
      <p>{l("These single occurrences will be deleted from Google Calendar. The recurring series and every other date stay, and no one else is notified.",
        "以下单次日程将从 Google 日历中删除。重复系列和其他日期保持不变，也不会通知其他人。",
        "次の各回が Google カレンダーから削除されます。繰り返し予定とほかの日付はそのまま残り、ほかの人には通知されません。")}</p>
      <ul>{confirmation.map(item => <li key={item.occurrence.id}>{item.occurrence.title+" · "+longLabel(item.occurrence)}</li>)}</ul>
      <p className={styles.hint}>{l("Albarque first re-checks each date against Google Calendar and the source emails. If any date no longer matches, nothing is removed. This can take up to a minute.",
        "Albarque 会先根据 Google 日历和来源邮件重新核对每个日期。如有任何日期不再一致，则不会移除任何日程。此过程可能需要约一分钟。",
        "Albarque はまず各日付を Google カレンダーと元のメールで再確認します。一致しない日付があれば何も削除しません。最大で1分ほどかかります。")}</p>
      {busy && <p role="status">{progress
        ? l("Removing "+(progress.done+1)+" of "+progress.total+"…","正在移除第 "+(progress.done+1)+" 项，共 "+progress.total+" 项…",progress.total+" 件中 "+(progress.done+1)+" 件目を削除中…")
        : l("Checking selected dates against Google Calendar and the sources…","正在根据 Google 日历和来源核对所选日期…","選択した日付を Google カレンダーと根拠で確認中…")}</p>}
      <div>
        <button className={styles.quiet} type="button" autoFocus disabled={busy} onClick={() => {dialog.current?.close?.();setConfirmation(undefined);}}>{l("Back to review","返回审核","確認に戻る")}</button>
        <button className={styles.primary} type="button" disabled={busy || disabled} onClick={() => void removeSelected(confirmation)}>{l(
          confirmation.length === 1 ? "Remove occurrence" : "Remove "+confirmation.length+" occurrences",
          "移除 "+confirmation.length+" 次日程","選択した "+confirmation.length+" 回を削除",
        )}</button>
      </div>
    </dialog>}
  </section>;
}

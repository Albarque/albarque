"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { CalendarClock, ChevronRight, MessageCircle, Palette, Paperclip, Sparkles, SquareCheck } from "lucide-react";
import { useLocale } from "next-intl";
import { EmailDeliveries } from "../manager-workspace/inbox/email-deliveries";
import type { InboxMessageListItem } from "@/lib/types";
import { localizedCopy } from "@/lib/preferences";
import { todayActionKinds, type TodayActionKind } from "@/lib/today-activity";
const PHONE_QUERY = "(max-width: 700px)";
const PHONE_ITEM_LIMIT = 5;
export type TodayActivityRow = { key: string; kind: TodayActionKind; /** Other kinds of work inside this row, so each filter finds it. */ also?: TodayActionKind[]; title: string; at: string; unread: boolean; onOpen: () => void; actions?: ReactNode; pinned?: boolean; status?:ReactNode; message?: InboxMessageListItem; onDelivery?: (id:string)=>void; operation?: string; urgent?: boolean; summary?: string; deadline?: string; deliveryProblem?: boolean; fileCount?: number; completed?: boolean };
const inFilter = (row: TodayActivityRow, kind: typeof todayActionKinds[number]) =>
 kind === "all" || row.kind === kind || Boolean(row.also?.includes(kind));
export function TodayActivityFeed({ rows, name, loading, errors, retry, emptyState, filter, onFilter, expanded, onExpand, older, history, now = new Date() }: {
 rows: TodayActivityRow[]; name: string; loading: boolean; errors: string[]; retry: () => void; emptyState?: ReactNode; history?: ReactNode;
 filter: typeof todayActionKinds[number]; onFilter: (kind: typeof todayActionKinds[number]) => void; expanded: boolean; onExpand: () => void; now?: Date;
 /** Mail that aged out of the shortlist and still awaits a decision. */
 older?: { count: number; onOpen: () => void };
}) {
 const locale=useLocale(), l=(en:string,zh:string,ja:string)=>localizedCopy(locale,en,zh,ja);
 const list=useRef<HTMLDivElement>(null), positions=useRef<Record<string,number>>({});
 const labels={all:l("All","全部","すべて"),reply:l("Reply","回复","返信"),proposal:l("Proposals","提案","提案"),conflict:l("Conflicts","冲突","不一致"),task:l("Tasks","任务","作業")};
 // Phones scroll the page, not the feed: show the first few items and expand the rest in place,
 // so the schedule below stays a short scroll away.
 const [phone, setPhone] = useState(() => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(PHONE_QUERY).matches);
 const [showAllOnPhone, setShowAllOnPhone] = useState(false);
 useEffect(() => {
   if (typeof window.matchMedia !== "function") return undefined;
   const media = window.matchMedia(PHONE_QUERY);
   const update = () => setPhone(media.matches);
   update();
   media.addEventListener?.("change", update);
   return () => media.removeEventListener?.("change", update);
 }, []);
 function select(kind: typeof todayActionKinds[number]) { positions.current[filter]=list.current?.scrollTop??0; setShowAllOnPhone(false); onFilter(kind); requestAnimationFrame(()=>{if(list.current)list.current.scrollTop=positions.current[kind]??0;}); }
 const [sort, setSort] = useState<"importance" | "newest">("importance");
 const openRows = rows.filter(row => !row.completed);
 const visible = rows.filter(row => inFilter(row, filter)).map(row => {
   const deadline = row.deadline ? Date.parse(row.deadline.length === 10 ? row.deadline + "T23:59:59" : row.deadline) : NaN;
   if (deadline <= now.getTime() + 86400000) return { row, rank: 5, due: "", reason: deadline < now.getTime() ? l("Overdue","已逾期","期限超過") : l("Due within a day","一天内到期","24時間以内に期限") };
   // A later deadline does not change the order, but the row still says when it is.
   const due = Number.isFinite(deadline) ? l("Due","截止","期限") + " " + new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(new Date(deadline)) : "";
   if (row.deliveryProblem) return { row, rank: 4, due, reason: l("Delivery problem","投递异常","配信の問題") };
   const rank = row.urgent ? 4 : row.kind === "conflict" ? 3 : row.kind === "reply" ? 2 : row.kind === "proposal" ? 1 : 0;
   return { row, rank, due, reason: "" };
 }).sort((a, b) => Number(Boolean(a.row.completed)) - Number(Boolean(b.row.completed)) ||
   Number(Boolean(b.row.pinned)) - Number(Boolean(a.row.pinned)) ||
   (sort === "importance" ? b.rank - a.rank : 0) ||
   (Date.parse(b.row.at) || 0) - (Date.parse(a.row.at) || 0) || a.row.key.localeCompare(b.row.key));
 const limited = phone && !expanded && !showAllOnPhone && visible.length > PHONE_ITEM_LIMIT;
 const shown = limited ? visible.slice(0, PHONE_ITEM_LIMIT) : visible;
 const hiddenCount = visible.length - shown.length;
 return <section className="om-today-activity" data-guide-card="updates" aria-label={l(`From ${name}`,`来自 ${name}`,`${name} から`)}>
  <header className="om-today-activity-heading"><h2><Sparkles size={19} aria-hidden/>{l(`From ${name}`,`来自 ${name}`,`${name} から`)}</h2><div className="om-today-activity-heading-actions"><span className="om-today-new-count" aria-live="polite">{openRows.filter(row=>row.unread).length ? l(`${openRows.filter(row=>row.unread).length} new`,`${openRows.filter(row=>row.unread).length} 项新内容`,`新着 ${openRows.filter(row=>row.unread).length} 件`) : ""}</span>{history}</div></header>
  <div className="om-today-activity-toolbar">
    <p className="om-today-section-description">{l("Requests and decisions that need your attention.", "需要你处理的请求和决定。", "対応や判断が必要な依頼を確認できます。")}</p>
    <select aria-label={l("Sort activity","排序动态","アクティビティの並べ替え")} value={sort} onChange={event => {
      setSort(event.currentTarget.value === "newest" ? "newest" : "importance");
      if (list.current) list.current.scrollTop = 0;
    }}>
      <option value="importance">{l("Importance","重要性","重要度順")}</option>
      <option value="newest">{l("Newest","最新","新しい順")}</option>
    </select>
  </div>
  <div className="om-today-action-tabs" role="tablist" aria-label={l("Filter by primary action","按主要操作筛选","主な対応で絞り込む")} data-guide-card="action">
   {todayActionKinds.map((kind,index)=><button key={kind} id={`today-filter-${kind}`} type="button" role="tab" aria-selected={kind===filter} aria-controls="today-activity-items" tabIndex={kind===filter?0:-1} onClick={()=>select(kind)} onKeyDown={event=>{const direction=event.key==="ArrowRight"?1:event.key==="ArrowLeft"?-1:0; if(!direction&&event.key!=="Home"&&event.key!=="End")return;event.preventDefault();const next=event.key==="Home"?"all":event.key==="End"?todayActionKinds[todayActionKinds.length-1]:todayActionKinds[(index+direction+todayActionKinds.length)%todayActionKinds.length];select(next);document.getElementById(`today-filter-${next}`)?.focus();}}>{labels[kind]}{" "}<span>{openRows.filter(row=>inFilter(row,kind)).length}</span></button>)}
  </div>
  <div ref={list} id="today-activity-items" className="om-today-activity-items" role="tabpanel" aria-labelledby={`today-filter-${filter}`} tabIndex={0}>
   {errors.filter(Boolean).map(error=><div className="om-today-error" role="alert" key={error}>{error}<button type="button" onClick={retry}>{l("Retry","重试","再試行")}</button></div>)}
   {loading&&!rows.length&&<p className="om-today-status" role="status">{l("Loading activity…","正在加载动态…","アクティビティを読み込み中…")}</p>}
   {!loading&&!visible.length&&(emptyState ?? <p className="om-today-status">{l("Nothing here needs your attention.","这里没有需要处理的事项。","現在対応が必要な項目はありません。")}</p>)}
   {shown.map(({row, reason, due}) => {
    const Icon = row.operation === "calendar_color" ? Palette : row.kind === "conflict" ? CalendarClock
      : row.kind === "reply" ? MessageCircle : row.kind === "task" ? SquareCheck : Sparkles;
    return <div className="om-today-activity-item" key={row.key} data-pinned={row.pinned || undefined} data-completed={row.completed || undefined}>
     <div className="om-today-activity-main">
      <button type="button" className="om-today-activity-open" onClick={row.onOpen}>
       <Icon className="om-today-activity-icon" size={17} aria-hidden />
       <span className="om-today-activity-copy">
        {row.completed
          ? <s className="om-today-activity-sentence">{row.title}</s>
          : <span className="om-today-activity-sentence">{row.title}</span>}
        {row.summary && row.summary !== row.title && <span className="om-today-activity-source">{row.summary}</span>}
        {(reason || due || !!row.fileCount || row.unread) && <span className="om-today-activity-meta">
         {reason && <span className="om-today-importance">{reason}</span>}
         {due && <span className="om-today-activity-due">{due}</span>}
         {!!row.fileCount && <span className="om-today-activity-files"><Paperclip size={13} aria-hidden />{l(row.fileCount === 1 ? "1 attachment" : `${row.fileCount} attachments`, `${row.fileCount} 个附件`, `添付 ${row.fileCount} 件`)}</span>}
         {row.unread && <span className="om-today-unread" aria-label={l("Unread","未读","未読")}>{l("New","新","新着")}</span>}
        </span>}
        {row.status}
       </span>
       <ChevronRight size={16} aria-hidden />
      </button>
      {row.actions}
     </div>
     {row.message && <EmailDeliveries message={row.message} onOpen={id=>row.onDelivery?.(id)} />}
    </div>;
   })}
   {limited && <button type="button" className="om-today-activity-more" onClick={() => setShowAllOnPhone(true)}>
    {l(`Show ${hiddenCount} more`,`再显示 ${hiddenCount} 项`,`さらに ${hiddenCount} 件を表示`)}
   </button>}
  </div>
  <footer><button type="button" className="om-today-view-all" onClick={onExpand}>{expanded?l("Back to Today","返回今天","今日に戻る"):l("Show all activity","显示全部动态","すべてのアクティビティ")}<ChevronRight size={15} aria-hidden/></button>{older && older.count > 0
   ? <button type="button" className="om-today-view-all" onClick={older.onOpen}>{l("Review older items","核对较早的项目","以前の項目を確認")} <span className="om-today-count">{older.count}</span><ChevronRight size={15} aria-hidden/></button>
   : <span>{l("Needs your attention","需要处理","要対応")}</span>}</footer>
 </section>;
}

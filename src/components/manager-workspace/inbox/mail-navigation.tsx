"use client";
import { useLocale } from "next-intl";
import { inboxQueueTotals } from "@/lib/inbox-queues";
import type { InboxViewCounts, MailStatus } from "@/lib/types";
export type MailView = "inbox" | "following" | "all";
export const attentionWorkflows: MailStatus[] = ["suggestions", "important"];
export function MailNavigation({ view, workflows, counts, onView, onSection }: {
 view: MailView; workflows: MailStatus[]; counts: InboxViewCounts | null;
 onView: (view: MailView) => void; onSection: (workflows: MailStatus[]) => void;
}) {
 const locale = useLocale(), text = (cn: string, en: string, ja: string) => locale === "ja" ? ja : locale === "zh-CN" ? cn : en;
 const updates = workflows.length === 1 && workflows[0] === "fyi";
 return <div className="om-mail-navigation">
  <nav aria-label={text("邮件视图","Mail views","メール表示")} className="om-mail-view-rail">
   {([["inbox",text("收件箱","Inbox","受信トレイ")],["all",text("所有邮件","All mail","すべてのメール")]] as const).map(([key,label]) => <button type="button" key={key} aria-pressed={view===key} onClick={()=>onView(key)}>{label}</button>)}
  </nav>
  {view === "inbox" && <nav aria-label={text("收件箱分区","Inbox sections","受信トレイの区分")} className="om-mail-section-rail">
   <button type="button" aria-pressed={workflows.length === 1 && workflows[0] === "suggestions"} onClick={()=>onSection(["suggestions"])}>{text("需要处理","Needs action","対応が必要")} <span>{inboxQueueTotals(["suggestions"], counts, null, false).matching ?? "—"}</span></button>
   <button type="button" aria-pressed={workflows.length === 1 && workflows[0] === "important"} onClick={()=>onSection(["important"])}>{text("待审阅","For review","レビュー待ち")} <span>{inboxQueueTotals(["important"], counts, null, false).matching ?? "—"}</span></button>
   <button type="button" aria-pressed={updates} onClick={()=>onSection(["fyi"])}>{text("动态","Updates","アップデート")} <span>{counts ? counts.fyi + counts.waiting : "—"}</span></button>
  </nav>}
  {view === "all" && <nav aria-label={text("邮件文件夹","Mail folders","メールフォルダー")} className="om-mail-section-rail">
   {([[undefined,text("全部","Everything","すべて")],["done",text("已归档","Archived","アーカイブ済み")],["spam",text("垃圾邮件","Spam","迷惑メール")],["trash",text("回收站","Trash","ゴミ箱")]] as const).map(([key,label]) => <button type="button" key={key??"all"} aria-pressed={key ? workflows.length===1&&workflows[0]===key : !workflows.length} onClick={()=>onSection(key?[key]:[])}>{label}</button>)}
  </nav>}
 </div>;
}

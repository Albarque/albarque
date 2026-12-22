"use client";
import { useState } from "react";
import { Brain, CalendarPlus, MapPin, Sparkles, User, X } from "lucide-react";
import type { JournalMention } from "@/lib/server/extensions/runtime";
import { ASSISTANT_NAME } from "@/lib/assistant-name";
import type { Copy } from "../copy";
import { companionApi } from "./journal-client";
import styles from "./journal.module.css";
/* ---------- Chips under an entry ---------- */

const ICONS = { person: User, place: MapPin, todo: CalendarPlus, promise: CalendarPlus, fact: Brain } as const;
/** What Alba found in an entry: linked people and places, and what it sent to Approvals. Each chip can be removed. */
export function MentionChips({ ctx, mentions }: { ctx: { manifest: { id: string }; copy: Copy }; mentions: JournalMention[] }) {
  const [list, setList] = useState(mentions);
  const [failed, setFailed] = useState(false);
  if (!list.length) return null;
  const remove = (id: string) => companionApi.removeMention(ctx.manifest.id, id)
    .then(() => setList((l) => l.filter((m) => m.id !== id))).catch(() => setFailed(true));
  const title = (m: JournalMention) => {
    if (m.kind === "person") return m.state === "auto" ? ctx.copy("Linked to Relationships", "已关联到关系", "関係者にリンク済み") : ctx.copy("New contact in Approvals", "新联系人，待批准", "新しい連絡先（承認待ち）");
    if (m.kind === "place") return ctx.copy("Place", "地点", "場所");
    if (m.kind === "fact") return ctx.copy(`${ASSISTANT_NAME} suggests remembering this. Review it in Memory.`, `${ASSISTANT_NAME} 建议记住这一点，可在记忆中查看。`, `${ASSISTANT_NAME} が覚えることを提案しています。メモリーで確認できます。`);
    return ctx.copy("Calendar proposal in Approvals", "日历提议，待批准", "カレンダーの提案（承認待ち）");
  };
  const href = (m: JournalMention) => {
    if (!m.ref) return undefined;
    if (m.kind === "person" && m.state === "auto") return `/relationships/${encodeURIComponent(m.ref)}`;
    if (m.kind === "todo" || m.kind === "promise" || (m.kind === "person" && m.state === "proposed")) return `/proposals?proposal=${encodeURIComponent(m.ref)}`;
    return undefined;
  };
  return (
    <div className={styles.mentions} aria-label={ctx.copy(`Found by ${ASSISTANT_NAME}`, `${ASSISTANT_NAME} 找到的`, `${ASSISTANT_NAME} が見つけたもの`)}>
      <Sparkles size={13} aria-hidden="true" className={styles.mentionsIcon} />
      {list.map((m) => {
        const Icon = ICONS[m.kind as keyof typeof ICONS] ?? Sparkles;
        const link = href(m);
        const inner = <><Icon size={13} aria-hidden="true" />{m.label}</>;
        return (
          <span key={m.id} className={styles.mention} data-state={m.state} title={title(m)}>
            {link ? <a href={link}>{inner}</a> : <span>{inner}</span>}
            <button type="button" aria-label={ctx.copy(`Remove ${m.label}`, `移除 ${m.label}`, `${m.label} を外す`)} onClick={() => void remove(m.id)}><X size={12} aria-hidden="true" /></button>
          </span>
        );
      })}
      {failed ? <span className={styles.error}>{ctx.copy("Couldn't remove it. Try again.", "无法移除，请重试。", "外せませんでした。もう一度お試しください。")}</span> : null}
    </div>
  );
}

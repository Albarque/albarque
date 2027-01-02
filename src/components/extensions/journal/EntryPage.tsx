"use client";
import Image from "next/image";
import { useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Lock, Pencil, Sparkles, X, Zap } from "lucide-react";
import { hasAssistant } from "@/lib/extensions/edition";
import { mediaIds, parseRichText, serializeRichText, type RichDoc } from "@/lib/extensions/journal";
import type { RecordData } from "@/lib/extensions/records";
import type { JournalMention } from "@/lib/server/extensions/runtime";
import type { Copy } from "../copy";
import type { JournalCtx } from "./context";
import { Dialog } from "./Dialog";
import { formatDay, journalApi, markOptions, templateOf, type JournalConfig } from "./journal-client";
import { MentionChips } from "./Mentions";
import { MoreMenu, type MenuItem } from "./Popover";
import { RichTextView } from "./RichText";
import styles from "./journal.module.css";
/** Showing entries: the page an entry is on, its photos, and one entry to read. */

const FULL_DATE: Intl.DateTimeFormatOptions = { year: "numeric", month: "long", day: "numeric" };
export function Paper({ config, template, children, alba }: { config: JournalConfig; template: string | null; children: ReactNode; alba?: boolean }) {
  const look = templateOf(config.manifest, template);
  return <div className={styles.paper} data-paper={look?.paper ?? "plain"} data-font={look?.font ?? "sans"} data-accent={look?.accent ?? "ink"} data-alba={alba ? "true" : undefined}>{children}</div>;
}
/** An entry's photos in its layout. A press shows one large, with the others a key away. */
export function Photos({ extensionId, ids, layout, date, locale, onRemove, copy, eager, still }: {
  extensionId: string; ids: string[]; layout: string | null; date: string; locale: string; onRemove?: (id: string) => void; copy: Copy; eager?: boolean;
  /** On paper: no buttons. */
  still?: boolean;
}) {
  const [open, setOpen] = useState<string | null>(null);
  if (!ids.length) return null;
  const day = formatDay(date, locale, FULL_DATE);
  const name = (id: string) => (ids.length === 1 ? copy(`Photo, ${day}`, `照片，${day}`, `写真、${day}`)
    : copy(`Photo ${ids.indexOf(id) + 1} of ${ids.length}, ${day}`, `第 ${ids.indexOf(id) + 1} 张照片，共 ${ids.length} 张，${day}`, `写真 ${ids.indexOf(id) + 1}/${ids.length}、${day}`));
  const picture = (id: string) => <Image unoptimized width={720} height={720} style={{ height: "auto" }} src={journalApi.mediaSrc(extensionId, id)} alt={name(id)} loading={eager ? "eager" : "lazy"} />;
  return (
    <div className={styles.photos} data-layout={ids.length === 1 ? "single" : layout ?? "grid"}>
      {ids.map((id) => (
        <figure key={id} className={styles.photo}>
          {still ? picture(id) : <button type="button" className={styles.photoButton} data-photo={id} onClick={() => setOpen(id)} title={copy("See it larger", "放大查看", "大きく表示")}>{picture(id)}</button>}
          {onRemove ? <button type="button" className={styles.photoRemove} onClick={() => onRemove(id)} aria-label={`${copy("Remove", "移除", "外す")}: ${name(id)}`} title={copy("Remove", "移除", "外す")}><X size={14} aria-hidden="true" /></button> : null}
        </figure>
      ))}
      {open && ids.includes(open) ? <Lightbox src={journalApi.mediaSrc(extensionId, open)} name={name(open)} copy={copy} onClose={() => setOpen(null)}
        step={ids.length > 1 ? (by) => setOpen(ids[(ids.indexOf(open) + by + ids.length) % ids.length]) : undefined} /> : null}
    </div>
  );
}
function Lightbox({ src, name, onClose, step, copy }: { src: string; name: string; onClose: () => void; step?: (by: 1 | -1) => void; copy: Copy }) {
  return (
    <Dialog label={name} className={styles.lightbox} onClose={onClose}>
      <div className={styles.lightboxStage} onKeyDown={(e) => { if (step && (e.key === "ArrowRight" || e.key === "ArrowLeft")) { e.preventDefault(); step(e.key === "ArrowRight" ? 1 : -1); } }}>
        <button type="button" className={styles.lightboxClose} aria-label={copy("Close", "关闭", "閉じる")} onClick={onClose}><X size={18} aria-hidden="true" /></button>
        {step ? <button type="button" className={styles.lightboxStep} data-side="start" aria-label={copy("Previous photo", "上一张", "前の写真")} onClick={() => step(-1)}><ChevronLeft size={20} aria-hidden="true" /></button> : null}
        <Image unoptimized width={1280} height={960} style={{ width: "auto", height: "auto" }} src={src} alt={name} onClick={onClose} />
        {step ? <button type="button" className={styles.lightboxStep} data-side="end" aria-label={copy("Next photo", "下一张", "次の写真")} onClick={() => step(1)}><ChevronRight size={20} aria-hidden="true" /></button> : null}
      </div>
    </Dialog>
  );
}
/** Entries longer than this show their beginning, with a button for the rest. */
const LONG = 1600, OPENING = 900;
function opening(doc: RichDoc): RichDoc | null {
  if (doc.blocks.reduce((n, b) => n + b.text.length, 0) + doc.blocks.length * 40 <= LONG) return null;
  let length = 0;
  const count = doc.blocks.findIndex((b) => (length += b.text.length + 40) > OPENING) + 1;
  const last = doc.blocks[count - 1];
  const cut = last.text.length - (length - 40 - OPENING);
  const blocks = doc.blocks.slice(0, count - 1);
  return { v: 1, blocks: length - 40 > OPENING && cut > 80 ? [...blocks, { ...last, text: `${last.text.slice(0, last.text.lastIndexOf(" ", cut) > cut - 30 ? last.text.lastIndexOf(" ", cut) : cut)}…` }] : [...blocks, last] };
}
/**
 * One entry on its page, to read. `book`: as printed in a book, with no buttons or private mark and
 * photos loaded at once.
 */
export function EntryPage({ id, ctx, config, date, data, writtenAt, onEdit, menu, mentions, book, hideDate, shorten, terms }: {
  id?: string | null; ctx: JournalCtx; config: JournalConfig; date: string; data: RecordData; writtenAt?: string; onEdit?: () => void; menu?: MenuItem[]; mentions?: JournalMention[]; book?: boolean;
  /** The day is already the heading above. */
  hideDate?: boolean; shorten?: boolean; terms?: string[];
}) {
  const { fields } = config;
  const { copy, locale } = ctx;
  const [whole, setWhole] = useState(false);
  const mark = fields.mark ? markOptions(config, locale).find((m) => m.key === data[fields.mark!]) : undefined;
  const energy = fields.energy && typeof data[fields.energy] === "number" ? data[fields.energy] as number : null;
  const doc = parseRichText(data[fields.text]);
  const written = doc && serializeRichText(doc) ? doc : null;
  const start = written && shorten && !whole && !terms?.length ? opening(written) : null;
  const photos = fields.media ? mediaIds(data[fields.media]) : [];
  const byAlba = data[fields.author ?? "author"] === "alba";
  const isPrivate = !book && hasAssistant(ctx.manifest) && Boolean(fields.private && data[fields.private] === true);
  const recap = fields.recap ? data[fields.recap] : null;
  // The hour helps tell a day's entries apart, but only when it was written that day.
  const at = writtenAt && !book ? new Date(writtenAt) : null;
  const time = at && `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}` === date ? new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(at) : null;
  return (
    <Paper config={config} template={fields.template ? (data[fields.template] as string | null) : null} alba={byAlba}>
      <header className={styles.entryHead}>
        {hideDate ? null : <h3 className={styles.entryDate}>{formatDay(date, locale)}</h3>}
        {mark ? <span className={styles.entryMood}><span aria-hidden="true">{mark.icon}</span>{mark.label}</span> : null}
        {energy ? <span className={styles.entryFact} role="img" aria-label={copy(`Energy ${energy} of 5`, `精力 ${energy}/5`, `元気 ${energy}/5`)} title={copy(`Energy ${energy} of 5`, `精力 ${energy}/5`, `元気 ${energy}/5`)}><Zap size={12} aria-hidden="true" />{energy}</span> : null}
        {byAlba ? <span className={styles.badge}><Sparkles size={12} aria-hidden="true" />Alba</span> : null}
        {recap === "week" || recap === "year" ? <span className={styles.badge}>{recap === "week" ? copy("Week in review", "一周回顾", "1週間のふりかえり") : copy("Year in review", "年度回顾", "1年のふりかえり")}</span> : null}
        {isPrivate ? <span className={styles.badge} title={copy("Private from Alba", "不让 Alba 读", "Alba に非公開")}><Lock size={12} aria-hidden="true" />{copy("Private", "私密", "非公開")}</span> : null}
        {time ? <span className={styles.entryFact}>{time}</span> : null}
        {onEdit || menu?.length ? <span className={styles.entryActions}>
          {onEdit ? <button type="button" className={styles.quietButton} data-edit={id ?? ""} onClick={onEdit}><Pencil size={14} aria-hidden="true" />{copy("Edit", "编辑", "編集")}</button> : null}
          {menu?.length ? <MoreMenu label={copy("More", "更多", "その他")} items={menu} className={styles.quietIcon} /> : null}
        </span> : null}
      </header>
      {written ? <RichTextView doc={start ?? written} terms={terms} level={hideDate ? 3 : 4} done={copy("Done:", "已完成：", "完了：")} notDone={copy("To do:", "未完成：", "未完了：")} /> : null}
      {start ? <button type="button" className={styles.readAll} onClick={() => setWhole(true)}>{copy("Read all", "阅读全文", "すべて読む")}</button> : null}
      <Photos extensionId={config.manifest.id} ids={photos} layout={fields.layout ? (data[fields.layout] as string | null) : null} date={date} locale={locale} copy={copy} eager={book} still={book} />
      {mentions?.length ? <MentionChips ctx={ctx} mentions={mentions} /> : null}
    </Paper>
  );
}

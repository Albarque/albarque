"use client";
import Image from "next/image";
import { useBrowserState } from "@/lib/use-render-inputs";
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type ClipboardEvent, type DragEvent } from "react";
import { BookOpen, Camera, ChevronLeft, ChevronRight, ImagePlus, Lock, LockOpen, Paintbrush, Pencil, Plus, Search, Sparkles, Trash2, X, Zap } from "lucide-react";
import { joinMediaIds, lookBack, mediaIds, parseRichText, RICH_LIMITS, serializeRichText, type RichDoc } from "@/lib/extensions/journal";
import { PHOTO_LAYOUTS, type ExtensionManifest, type JournalFields } from "@/lib/extensions/manifest";
import type { RecordData } from "@/lib/extensions/records";
import type { JournalDay, JournalEntry, JournalMention, ResolvedBlock } from "@/lib/server/extensions/runtime";
import { text, type Copy } from "../copy";
import { RichTextEditor, RichTextView } from "./RichText";
import { DrawingCanvas } from "./DrawingCanvas";
import { MentionChips } from "./Mentions";
import { googlePhotosAvailable } from "@/lib/google-photos-availability";
import { GooglePhotosButton } from "./GooglePhotos";
import { VoiceButton } from "./Voice";
import { formatDay, journalApi, localToday, markOptions, preparePhoto, shiftMonth, templateOf, type JournalConfig } from "./journal-client";
import styles from "./journal.module.css";
export type JournalCtx = { manifest: ExtensionManifest; locale: string; copy: Copy; reload: () => void; setAt?: (date: string) => void };
type Block<T extends ResolvedBlock["type"]> = Extract<ResolvedBlock, { type: T }>;
type Saved = { id: string; data: RecordData; earlier?: boolean };
const configOf = (ctx: JournalCtx, block: { collection: string; fields: JournalFields }): JournalConfig => ({ manifest: ctx.manifest, collection: block.collection, fields: block.fields });
/* ---------- Showing an entry ---------- */

function Photos({ extensionId, ids, layout, onOpen, onRemove, copy, eager }: { extensionId: string; ids: string[]; layout: string | null; onOpen?: (id: string) => void; onRemove?: (id: string) => void; copy: Copy; eager?: boolean }) {
  if (!ids.length) return null;
  return (
    <div className={styles.photos} data-layout={ids.length === 1 ? "single" : layout ?? "grid"}>
      {ids.map((id) => (
        <figure key={id} className={styles.photo}>
          <button type="button" className={styles.photoButton} onClick={() => onOpen?.(id)} aria-label={copy("Open photo", "查看照片", "写真を開く")} disabled={!onOpen}>
            <Image unoptimized width={720} height={720} style={{ height: "auto" }} src={journalApi.mediaSrc(extensionId, id)} alt="" loading={eager ? "eager" : "lazy"} />
          </button>
          {onRemove ? <button type="button" className={styles.photoRemove} onClick={() => onRemove(id)} aria-label={copy("Remove photo", "移除照片", "写真を外す")}><X size={14} aria-hidden="true" /></button> : null}
        </figure>
      ))}
    </div>
  );
}
function Lightbox({ src, onClose, copy }: { src: string; onClose: () => void; copy: Copy }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className={styles.lightbox} onMouseDown={onClose} role="dialog" aria-modal="true" aria-label={copy("Photo", "照片", "写真")}>
      <Image unoptimized width={1280} height={960} style={{ width: "auto", height: "auto" }} src={src} alt="" />
      <button type="button" className={styles.lightboxClose} aria-label={copy("Close", "关闭", "閉じる")} onClick={onClose}><X size={18} aria-hidden="true" /></button>
    </div>
  );
}
function Paper({ config, template, children, compact, alba }: { config: JournalConfig; template: string | null; children: React.ReactNode; compact?: boolean; alba?: boolean }) {
  const look = templateOf(config.manifest, template);
  return <div className={styles.paper} data-paper={look?.paper ?? "plain"} data-font={look?.font ?? "sans"} data-accent={look?.accent ?? "ink"} data-compact={compact ? "true" : undefined} data-alba={alba ? "true" : undefined}>{children}</div>;
}
/** One entry on its page: date, mood, words and photos. */
/** `book`: as printed in a book: no private badge, photos load at once, no lightbox. */
export function EntryPage({ ctx, config, date, data, onEdit, onDelete, mentions, book }: { ctx: JournalCtx; config: JournalConfig; date: string; data: RecordData; onEdit?: () => void; onDelete?: (forget: boolean) => void; mentions?: JournalMention[]; book?: boolean }) {
  const { fields } = config;
  const [open, setOpen] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [forget, setForget] = useState(false);
  const marks = markOptions(config, ctx.locale);
  const mark = fields.mark ? marks.find((m) => m.key === data[fields.mark!]) : undefined;
  const energy = fields.energy && typeof data[fields.energy] === "number" ? data[fields.energy] as number : null;
  const doc = parseRichText(data[fields.text]);
  const photos = fields.media ? mediaIds(data[fields.media]) : [];
  const byAlba = data[fields.author ?? "author"] === "alba";
  const isPrivate = fields.private ? data[fields.private] === true : false;
  const learned = (mentions ?? []).some((m) => m.kind === "fact");
  return (
    <Paper config={config} template={fields.template ? (data[fields.template] as string | null) : null} alba={byAlba}>
      <header className={styles.entryHead}>
        <span className={styles.entryDate}>{formatDay(date, ctx.locale)}</span>
        {mark ? <span className={styles.entryMark} title={mark.label} aria-label={mark.label}>{mark.icon}</span> : null}
        {energy ? <span className={styles.entryEnergy} title={ctx.copy(`Energy ${energy} of 5`, `精力 ${energy}/5`, `元気 ${energy}/5`)}><Zap size={12} aria-hidden="true" />{energy}</span> : null}
        {byAlba ? <span className={styles.albaBadge}><Sparkles size={12} aria-hidden="true" />Alba</span> : null}
        {fields.recap && (data[fields.recap] === "week" || data[fields.recap] === "year") ? (
          <span className={styles.recapBadge}>{data[fields.recap] === "week" ? ctx.copy("Week in review", "一周回顾", "1週間のふりかえり") : ctx.copy("Year in review", "年度回顾", "1年のふりかえり")}</span>
        ) : null}
        {isPrivate && !book ? <span className={styles.privateBadge} title={ctx.copy("Private from Alba", "不让 Alba 读", "Alba に非公開")}><Lock size={12} aria-hidden="true" />{ctx.copy("Private", "私密", "非公開")}</span> : null}
        <span className={styles.toolGap} />
        {onEdit ? <button type="button" className="om-button om-button-quiet" onClick={onEdit}><Pencil size={14} aria-hidden="true" />{ctx.copy("Edit", "编辑", "編集")}</button> : null}
        {onDelete ? (confirm ? (
          <span className={styles.confirm}>
            {ctx.copy("Delete this entry?", "删除这篇日记？", "この日記を削除しますか？")}
            {learned ? <ForgetBox ctx={ctx} checked={forget} onChange={setForget} /> : null}
            <button type="button" className="om-button om-button-danger" onClick={() => onDelete(forget)}>{ctx.copy("Delete", "删除", "削除")}</button>
            <button type="button" className="om-button om-button-quiet" onClick={() => setConfirm(false)}>{ctx.copy("Cancel", "取消", "キャンセル")}</button>
          </span>
        ) : <button type="button" className="om-button om-button-quiet" aria-label={ctx.copy("Delete entry", "删除日记", "日記を削除")} onClick={() => setConfirm(true)}><Trash2 size={14} aria-hidden="true" /></button>) : null}
      </header>
      {doc && serializeRichText(doc) ? <RichTextView doc={doc} /> : null}
      <Photos extensionId={config.manifest.id} ids={photos} layout={fields.layout ? (data[fields.layout] as string | null) : null} onOpen={book ? undefined : setOpen} copy={ctx.copy} eager={book} />
      {open ? <Lightbox src={journalApi.mediaSrc(config.manifest.id, open)} onClose={() => setOpen(null)} copy={ctx.copy} /> : null}
      {mentions?.length ? <MentionChips ctx={ctx} mentions={mentions} /> : null}
    </Paper>
  );
}
/** "Also forget what Alba learned from it", offered when deleting an entry Alba learned from. */
function ForgetBox({ ctx, checked, onChange }: { ctx: JournalCtx; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className={styles.forget}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {ctx.copy("Also forget what Alba learned from it", "同时忘掉 Alba 从中学到的内容", "Alba がここから覚えたことも忘れる")}
    </label>
  );
}
/* ---------- Writing an entry ---------- */

type Draft = { mark: string | null; energy: number | null; doc: RichDoc; photos: string[]; template: string | null; layout: string | null; private: boolean | null };
type CompanionFlags = { learning: boolean | null; defaultPrivate: boolean };
function draftOf(config: JournalConfig, data: RecordData | undefined, companion?: CompanionFlags): Draft {
  const { fields } = config;
  const pick = (name?: string) => (name && typeof data?.[name] === "string" ? data[name] as string : null);
  return {
    mark: pick(fields.mark),
    energy: fields.energy && typeof data?.[fields.energy] === "number" ? data[fields.energy] as number : null,
    doc: parseRichText(data?.[fields.text]) ?? { v: 1, blocks: [{ t: "p", text: "" }] },
    photos: fields.media ? mediaIds(data?.[fields.media]) : [],
    template: pick(fields.template),
    layout: pick(fields.layout),
    // null: not chosen, so a new entry takes the user's default on the server.
    private: fields.private ? (data ? data[fields.private] === true : companion ? companion.defaultPrivate : null) : null,
  };
}
function dataOf(config: JournalConfig, draft: Draft): RecordData {
  const { fields } = config;
  const data: RecordData = { [fields.text]: serializeRichText(draft.doc) };
  if (fields.mark) data[fields.mark] = draft.mark;
  if (fields.energy) data[fields.energy] = draft.energy;
  if (fields.media) data[fields.media] = joinMediaIds(draft.photos);
  if (fields.template) data[fields.template] = draft.template;
  if (fields.layout) data[fields.layout] = draft.photos.length > 1 ? draft.layout : null;
  if (fields.private && draft.private !== null) data[fields.private] = draft.private;
  return data;
}
const hasContent = (draft: Draft, preview: RichDoc | null) =>
  Boolean(draft.mark || draft.energy || draft.photos.length || (draft.doc !== preview && serializeRichText(draft.doc)));
/**
 * The composer: a mood in one tap, words on a template, photos and drawings.
 * Every change is saved by itself, so a tired day takes one tap and nothing is
 * lost when the page closes.
 */
export function EntryEditor({ ctx, config, date, record, onSaved, onDeleted, autoFocus, companion, mentions }: { ctx: JournalCtx; config: JournalConfig; date: string; record: Saved | null; onSaved: (record: Saved) => void; onDeleted: (id: string) => void; autoFocus?: boolean; companion?: CompanionFlags; mentions?: JournalMention[] }) {
  const { copy, locale } = ctx;
  const { fields, manifest } = config;
  const [draft, setDraft] = useState<Draft>(() => draftOf(config, record?.data, companion));
  const [forget, setForget] = useState(false);
  const learned = (mentions ?? []).some((m) => m.kind === "fact");
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const [uploading, setUploading] = useState(0);
  const [drawing, setDrawing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [hasRecord, setHasRecord] = useState(Boolean(record?.id));
  const idRef = useRef<string | null>(record?.id ?? null);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(draft);
  // Editing creates a new document. Only our untouched prompts can be replaced or skipped.
  const preview = useRef<RichDoc | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const marks = markOptions(config, locale);
  const today = date === localToday();

  const persist = useCallback(() => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    chain.current = chain.current.then(async () => {
      const current = latest.current;
      if (!idRef.current && !hasContent(current, preview.current)) return;
      setStatus("saving");
      try {
        const data = dataOf(config, current);
        const saved = idRef.current
          ? await journalApi.update(manifest.id, config.collection, idRef.current, data)
          : await journalApi.add(manifest.id, config.collection, { ...data, date, ...(manifest.collections.find((c) => c.id === config.collection)?.fields.some((f) => f.name === "author") ? { author: "you" } : {}) });
        idRef.current = saved.id;
        setHasRecord(true);
        setStatus("saved");
        onSaved({ id: saved.id, data: saved.data });
      } catch {
        setStatus("failed");
      }
    });
    return chain.current;
  }, [config, date, manifest, onSaved]);

  // Save what is typed when the editor goes away.
  useEffect(() => () => { if (timer.current) void persist(); }, [persist]);

  const change = (patch: Partial<Draft>, at: "now" | "soon" = "now") => {
    const next = { ...latest.current, ...patch };
    latest.current = next;
    setDraft(next);
    if (at === "now") void persist();
    else {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void persist(), 900);
    }
  };

  const addPhotos = async (files: Blob[]) => {
    setProblem(null);
    const room = 12 - latest.current.photos.length;
    if (room <= 0) { setProblem(copy("An entry holds up to 12 photos.", "一篇日记最多 12 张照片。", "1つの日記に写真は12枚までです。")); return; }
    setUploading((n) => n + Math.min(files.length, room));
    for (const file of files.slice(0, room)) {
      try {
        const id = await journalApi.uploadMedia(manifest.id, file.type === "image/png" && file.size < 4_000_000 ? file : await preparePhoto(file));
        change({ photos: [...latest.current.photos, id], layout: latest.current.layout ?? "grid" });
      } catch {
        setProblem(copy("A photo couldn't be added. Most photo formats work, such as JPEG, PNG, WebP and GIF.", "有照片无法添加。支持 JPEG、PNG、WebP、GIF 等常见格式。", "追加できない写真がありました。JPEG、PNG、WebP、GIF などに対応しています。"));
      } finally {
        setUploading((n) => n - 1);
      }
    }
  };
  // Spoken words join the page as paragraphs, after what is already written.
  const addSpoken = (spoken: string) => {
    // A paragraph holds up to RICH_LIMITS.blockText characters, so a long ramble is split at a sentence end.
    const pieces = (p: string): string[] => p.length <= RICH_LIMITS.blockText ? [p]
      : [p.slice(0, cut(p)).trim(), ...pieces(p.slice(cut(p)).trim())];
    const cut = (p: string) => { const at = Math.max(...[". ", "。", "! ", "? ", "！", "？"].map((m) => p.lastIndexOf(m, RICH_LIMITS.blockText - 2))); return at > 200 ? at + 1 : RICH_LIMITS.blockText; };
    const paragraphs = spoken.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean).flatMap(pieces).filter(Boolean).map((p) => ({ t: "p" as const, text: p }));
    const kept = latest.current.doc.blocks.filter((b, i, all) => !(i === all.length - 1 && b.t === "p" && !b.text.trim()));
    change({ doc: { v: 1, blocks: [...kept, ...paragraphs] } });
  };
  const onFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])];
    event.target.value = "";
    void addPhotos(files);
  };
  // Paste a copied image, or drop image files from the desktop, anywhere on the composer.
  const [dropping, setDropping] = useState(false);
  const imagesIn = (list: DataTransfer | null) => [...(list?.files ?? [])].filter((f) => f.type.startsWith("image/"));
  const carriesFiles = (event: DragEvent) => [...(event.dataTransfer?.types ?? [])].includes("Files");
  const media = Boolean(fields.media);
  const onPasteImages = (event: ClipboardEvent<HTMLDivElement>) => {
    const images = media ? imagesIn(event.clipboardData) : [];
    if (!images.length) return;
    event.preventDefault();
    void addPhotos(images);
  };
  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!media || !carriesFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    if (!dropping) setDropping(true);
  };
  const onDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false);
  };
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!media || !carriesFiles(event)) return;
    event.preventDefault();
    setDropping(false);
    const images = imagesIn(event.dataTransfer);
    if (images.length) void addPhotos(images);
    else setProblem(copy("Only images can be added to an entry.", "日记里只能添加图片。", "日記に追加できるのは画像だけです。"));
  };

  const chooseTemplate = (id: string) => {
    const look = manifest.templates?.find((t) => t.id === id);
    let doc = latest.current.doc;
    if (doc === preview.current || !serializeRichText(doc)) {
      doc = look?.sections?.length
        ? { v: 1, blocks: look.sections.flatMap((s) => [{ t: "h" as const, text: text(s, locale) }, { t: id === "good_things" ? "li" as const : "p" as const, text: "" }]) }
        : { v: 1, blocks: [{ t: "p", text: "" }] };
      preview.current = doc;
    }
    // A template alone is not an entry yet; it is saved with the first words, mood or photo.
    change({ template: id, doc }, idRef.current ? "now" : "soon");
  };

  const remove = async () => {
    if (!idRef.current) return;
    try {
      await chain.current;
      await journalApi.remove(manifest.id, config.collection, idRef.current, forget);
      onDeleted(idRef.current);
    } catch {
      setStatus("failed");
    }
  };

  return (
    <div className={styles.composer} data-dropping={dropping || undefined} onPaste={onPasteImages} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}>
      {dropping ? <div className={styles.dropHint} aria-hidden="true"><ImagePlus size={28} />{copy("Drop photos to add them", "松开即可添加照片", "ドロップして写真を追加")}</div> : null}
      {fields.mark ? (
        <div className={styles.moodRow}>
          <span className={styles.moodPrompt}>{today ? copy("How was today?", "今天过得怎么样？", "今日はどんな日でしたか？") : copy("How was this day?", "这一天过得怎么样？", "この日はどんな日でしたか？")}</span>
          <div className={styles.moods} role="group" aria-label={copy("Mood", "心情", "気分")}>
            {marks.map((m) => (
              <button key={m.key} type="button" className={styles.mood} aria-pressed={draft.mark === m.key} title={m.label} onClick={() => change({ mark: draft.mark === m.key ? null : m.key })}>
                <span aria-hidden="true">{m.icon}</span><span className={styles.moodLabel}>{m.label}</span>
              </button>
            ))}
          </div>
          {fields.energy ? (
            <div className={styles.energy} role="group" aria-label={copy("Energy", "精力", "元気")}>
              <span className={styles.muted}>{copy("Energy", "精力", "元気")}</span>
              {[1, 2, 3, 4, 5].map((n) => (
                <button key={n} type="button" aria-pressed={draft.energy !== null && n <= draft.energy} aria-label={copy(`Energy ${n} of 5`, `精力 ${n}/5`, `元気 ${n}/5`)} onClick={() => change({ energy: draft.energy === n ? null : n })}><Zap size={14} aria-hidden="true" /></button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      <Paper config={config} template={draft.template} alba={record?.data[fields.author ?? "author"] === "alba"}>
        <RichTextEditor value={draft.doc} onChange={(doc) => change({ doc }, "soon")} copy={copy} autoFocus={autoFocus}
          placeholder={copy("Write about your day, or just add a photo…", "写写今天，或者只放一张照片…", "今日のことを書くか、写真を1枚追加するだけでも…")} />
        <Photos extensionId={manifest.id} ids={draft.photos} layout={draft.layout} copy={copy} onRemove={(id) => change({ photos: latest.current.photos.filter((p) => p !== id) })} />
        {uploading > 0 ? <p className={styles.muted}>{copy("Adding photos…", "正在添加照片…", "写真を追加中…")}</p> : null}
        {mentions?.length && !draft.private ? <MentionChips ctx={ctx} mentions={mentions} /> : null}
      </Paper>

      <div className={styles.composerTools}>
        {fields.media ? (
          <>
            <input ref={fileInput} type="file" accept="image/*" multiple hidden onChange={onFiles} />
            <button type="button" className="om-button om-button-secondary" onClick={() => fileInput.current?.click()}><ImagePlus size={15} aria-hidden="true" />{copy("Add photos", "添加照片", "写真を追加")}</button>
            {googlePhotosAvailable() ? <GooglePhotosButton extensionId={manifest.id} slug={manifest.toolPrefix} room={12 - draft.photos.length} copy={copy} beforeLeave={persist}
              onPicked={(ids) => change({ photos: [...latest.current.photos, ...ids].slice(0, 12), layout: latest.current.layout ?? "grid" })} /> : null}
            <button type="button" className="om-button om-button-secondary" onClick={() => setDrawing(true)}><Paintbrush size={15} aria-hidden="true" />{copy("Draw", "画画", "絵を描く")}</button>
          </>
        ) : null}
        {manifest.permissions.includes("ai") ? <VoiceButton extensionId={manifest.id} locale={locale} copy={copy} onText={addSpoken} /> : null}
        {fields.layout && draft.photos.length > 1 ? (
          <div className={styles.chips} role="group" aria-label={copy("Photo layout", "照片排版", "写真のレイアウト")}>
            {PHOTO_LAYOUTS.map((l) => {
              const label = text(manifest.collections.find((c) => c.id === config.collection)?.fields.find((f) => f.name === fields.layout)?.optionLabels?.[l], locale) || l;
              return <button key={l} type="button" className={styles.chip} aria-pressed={(draft.layout ?? "grid") === l} onClick={() => change({ layout: l })}>{label}</button>;
            })}
          </div>
        ) : null}
      </div>
      {problem ? <p className={styles.error}>{problem}</p> : null}

      {fields.template && manifest.templates?.length ? (
        <div className={styles.templates} role="group" aria-label={copy("Page", "页面", "ページ")}>
          {manifest.templates.map((t) => (
            <button key={t.id} type="button" className={styles.templateChip} aria-pressed={(draft.template ?? manifest.templates![0].id) === t.id} onClick={() => chooseTemplate(t.id)}>
              <span className={styles.templateSwatch} data-paper={t.paper} data-accent={t.accent} aria-hidden="true" />
              {text(t.label, locale)}
            </button>
          ))}
        </div>
      ) : null}

      <footer className={styles.composerFoot}>
        <span className={styles.muted} role="status" aria-live="polite">
          {status === "saving" ? copy("Saving…", "保存中…", "保存中…") : status === "saved" ? copy("Saved", "已保存", "保存しました") : status === "failed" ? <span className={styles.error}>{copy("Couldn't save. Check your connection and try again.", "无法保存，请稍后再试。", "保存できませんでした。もう一度お試しください。")}</span> : copy("Saved on this computer as you write", "边写边保存在这台电脑上", "書くたびにこのパソコンに保存されます")}
        </span>
        <span className={styles.toolGap} />
        {fields.private && companion && !companion.learning && <span className={styles.privacy}>
          <Lock size={14} aria-hidden="true" />{copy("Alba reading is off", "Alba 阅读已关闭", "Alba の読み取りはオフです")}
        </span>}
        {fields.private && companion?.learning && record?.earlier ?
          <span className={styles.privacy}><Lock size={14} aria-hidden />{copy("Earlier entry · excluded from reading", "早期日记 · 未纳入阅读", "過去の日記 · 読み取り対象外")}</span> :
        fields.private && companion?.learning ? (
          <button type="button" className={styles.privacy} aria-pressed={draft.private === true} onClick={() => change({ private: !draft.private }, idRef.current ? "now" : "soon")}
            title={draft.private ? copy("Alba won't read this entry. Click to let Alba read it.", "Alba 不会读这篇。点击允许 Alba 读。", "Alba はこの日記を読みません。クリックすると読めるようにします。") : copy("Alba may read this entry. Click to keep it private.", "Alba 可以读这篇。点击设为私密。", "Alba はこの日記を読めます。クリックで非公開にします。")}>
            {draft.private ? <Lock size={14} aria-hidden="true" /> : <LockOpen size={14} aria-hidden="true" />}
            {draft.private ? copy("Private from Alba", "不让 Alba 读", "Alba に非公開") : copy("Alba can read", "Alba 可以读", "Alba が読める")}
          </button>
        ) : null}
        {hasRecord ? (confirm ? (
          <span className={styles.confirm}>
            {copy("Delete this entry and its photos?", "删除这篇日记及其照片？", "この日記と写真を削除しますか？")}
            {learned ? <ForgetBox ctx={ctx} checked={forget} onChange={setForget} /> : null}
            <button type="button" className="om-button om-button-danger" onClick={() => void remove()}>{copy("Delete", "删除", "削除")}</button>
            <button type="button" className="om-button om-button-quiet" onClick={() => setConfirm(false)}>{copy("Cancel", "取消", "キャンセル")}</button>
          </span>
        ) : <button type="button" className="om-button om-button-quiet" onClick={() => setConfirm(true)}><Trash2 size={14} aria-hidden="true" />{copy("Delete", "删除", "削除")}</button>) : null}
      </footer>
      {drawing ? <DrawingCanvas copy={copy} onClose={() => setDrawing(false)} onSave={async (png) => { await addPhotos([png]); setDrawing(false); }} /> : null}
    </div>
  );
}
/* ---------- Blocks ---------- */

/** Today's page: the composer for today, and today's other entries. */
export function ComposerBlock({ block, ctx }: { block: Block<"composer">; ctx: JournalCtx }) {
  const config = configOf(ctx, block);
  const [entries, setEntries] = useState<Saved[]>(() => block.entries.map((e) => ({ id: e.id, data: e.data ?? {}, earlier: e.earlier })));
  const mentionsOf = (id: string | null) => block.entries.find((e) => e.id === id)?.mentions;
  const mine = entries.filter((e) => e.data.author !== "alba");
  const [currentId, setCurrentId] = useState<string | null>(mine[0]?.id ?? null);
  const [editorKey, setEditorKey] = useState(0);
  const onSaved = useCallback((saved: Saved) => {
    setCurrentId(saved.id);
    setEntries((list) => list.some((e) => e.id === saved.id) ? list.map((e) => (e.id === saved.id ? { ...e, ...saved } : e)) : [saved, ...list]);
  }, []);
  const current = entries.find((e) => e.id === currentId) ?? null;
  const others = entries.filter((e) => e.id !== currentId);
  const edit = (id: string | null) => { setCurrentId(id); setEditorKey((k) => k + 1); };
  return (
    <section className={styles.section}>
      <header className={styles.sectionHead}>
        <h2 className={styles.dayTitle}>{formatDay(block.date, ctx.locale)}</h2>
        {current ? <button type="button" className="om-button om-button-secondary" onClick={() => edit(null)}><Plus size={15} aria-hidden="true" />{ctx.copy("New entry", "新日记", "新しい日記")}</button> : null}
      </header>
      <EntryEditor key={editorKey} ctx={ctx} config={config} date={block.date} record={current} onSaved={onSaved} companion={block.companion} mentions={mentionsOf(currentId)}
        onDeleted={(id) => { setEntries((list) => list.filter((e) => e.id !== id)); edit(null); }} />
      {others.length ? (
        <div className={styles.stack}>
          <h3 className={styles.subhead}>{ctx.copy("Also today", "今天的其他日记", "今日のほかの日記")}</h3>
          {others.map((e) => <EntryPage key={e.id} ctx={ctx} config={config} date={block.date} data={e.data} onEdit={() => edit(e.id)} mentions={mentionsOf(e.id)} />)}
        </div>
      ) : null}
    </section>
  );
}
/** A day's entries in a dialog, to read, change, delete or add one. */
function DayDialog({ ctx, config, date, onClose }: { ctx: JournalCtx; config: JournalConfig; date: string; onClose: (changed: boolean) => void }) {
  const [entries, setEntries] = useState<Saved[] | null>(null);
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [failed, setFailed] = useState(false);
  const changed = useRef(false);
  useEffect(() => {
    journalApi.day(config.manifest.id, config.collection, date)
      .then((all) => {
        // Alba's entries waiting on Today's card are not part of the day yet.
        const records = all.filter((r) => !(config.fields.author && config.fields.status && r.data[config.fields.author] === "alba" && r.data[config.fields.status] === "proposed"));
        setEntries(records.map((r) => ({ id: r.id, data: r.data })));
        if (!records.length) setEditing("new");
      })
      .catch(() => setFailed(true));
  }, [config.manifest.id, config.collection, config.fields.author, config.fields.status, date]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(changed.current); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const onSaved = useCallback((saved: Saved) => {
    changed.current = true;
    setEntries((list) => (list ?? []).some((e) => e.id === saved.id) ? (list ?? []).map((e) => (e.id === saved.id ? saved : e)) : [saved, ...(list ?? [])]);
    setEditing(saved.id);
  }, []);
  const remove = async (id: string, forget: boolean) => {
    await journalApi.remove(config.manifest.id, config.collection, id, forget).then(() => {
      changed.current = true;
      setEntries((list) => (list ?? []).filter((e) => e.id !== id));
    }).catch(() => setFailed(true));
  };
  const future = date > localToday();
  return (
    <div className={styles.overlay} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(changed.current); }}>
      <div className={styles.daySheet} role="dialog" aria-modal="true" aria-labelledby="journal-day-title">
        <header className={styles.sectionHead}>
          <h2 id="journal-day-title" className={styles.dayTitle}>{formatDay(date, ctx.locale, { weekday: "long", year: "numeric", month: "long", day: "numeric" })}</h2>
          <button type="button" className={styles.close} aria-label={ctx.copy("Close", "关闭", "閉じる")} onClick={() => onClose(changed.current)}><X size={18} aria-hidden="true" /></button>
        </header>
        {failed ? <p className={styles.error}>{ctx.copy("This day could not load. Try again in a moment.", "无法加载这一天，请稍后再试。", "この日を読み込めませんでした。しばらくしてからもう一度お試しください。")}</p> : null}
        {entries === null && !failed ? <p className={styles.muted}>{ctx.copy("Loading…", "加载中…", "読み込み中…")}</p> : null}
        <div className={styles.stack}>
          {(entries ?? []).map((e) => editing === e.id
            ? <EntryEditor key={e.id} ctx={ctx} config={config} date={date} record={e} onSaved={onSaved} onDeleted={(id) => { changed.current = true; setEntries((list) => (list ?? []).filter((x) => x.id !== id)); setEditing(null); }} />
            : <EntryPage key={e.id} ctx={ctx} config={config} date={date} data={e.data} onEdit={() => setEditing(e.id)} onDelete={(forget) => void remove(e.id, forget)} />)}
          {editing === "new" && !future ? <EntryEditor ctx={ctx} config={config} date={date} record={null} onSaved={onSaved} onDeleted={() => setEditing(null)} autoFocus /> : null}
        </div>
        {entries && editing !== "new" && !future ? (
          <button type="button" className="om-button om-button-secondary" onClick={() => setEditing("new")}><Plus size={15} aria-hidden="true" />{ctx.copy("Write for this day", "为这一天写日记", "この日の日記を書く")}</button>
        ) : null}
        {future && entries?.length === 0 ? <p className={styles.muted}>{ctx.copy("This day hasn't happened yet.", "这一天还没到。", "この日はまだ来ていません。")}</p> : null}
      </div>
    </div>
  );
}
/** Opens a day: the day dialog, plus `?date=` in the address so Calendar can link here. */
export function useDay(ctx: JournalCtx, config: JournalConfig) {
  const [day, setDay] = useBrowserState<string | null>(null, () => {
    const requested = new URLSearchParams(window.location.search).get("date");
    return requested && /^\d{4}-\d{2}-\d{2}$/.test(requested) ? requested : null;
  });
  const close = useCallback((changed: boolean) => {
    setDay(null);
    const params = new URLSearchParams(window.location.search);
    if (params.has("date")) { params.delete("date"); window.history.replaceState(window.history.state, "", `${window.location.pathname}${params.size ? `?${params}` : ""}`); }
    if (changed) ctx.reload();
  }, [ctx, setDay]);
  const dialog = day ? <DayDialog ctx={ctx} config={config} date={day} onClose={close} /> : null;
  return { open: setDay, dialog };
}
const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];
export function MonthBlock({ block, ctx }: { block: Block<"month">; ctx: JournalCtx }) {
  const config = configOf(ctx, block);
  const { open, dialog } = useDay(ctx, config);
  const marks = markOptions(config, ctx.locale);
  const byDate = useMemo(() => new Map(block.days.map((d) => [d.date, d])), [block.days]);
  const first = `${block.month}-01`;
  const start = new Date(`${first}T00:00:00Z`).getUTCDay();
  const length = new Date(Date.UTC(Number(block.month.slice(0, 4)), Number(block.month.slice(5, 7)), 0)).getUTCDate();
  const today = localToday();
  const cells = [...Array(start).fill(null), ...Array.from({ length }, (_, i) => `${block.month}-${String(i + 1).padStart(2, "0")}`)];
  const weekday = (i: number) => new Intl.DateTimeFormat(ctx.locale, { weekday: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2026, 1, 1 + i)));
  const written = block.days.length;
  return (
    <section className={styles.section}>
      <header className={styles.sectionHead}>
        <h2 className={styles.dayTitle}>{formatDay(first, ctx.locale, { year: "numeric", month: "long" })}</h2>
        <span className={styles.muted}>{ctx.copy(`${written} ${written === 1 ? "day" : "days"} written`, `写了 ${written} 天`, `${written}日分`)}</span>
        <span className={styles.toolGap} />
        <MonthNav ctx={ctx} at={first} step={(n) => shiftMonth(first, n)} />
      </header>
      <div className={styles.monthGrid} role="grid" aria-label={formatDay(first, ctx.locale, { year: "numeric", month: "long" })}>
        {WEEKDAYS.map((i) => <div key={i} className={styles.monthWeekday} role="columnheader">{weekday(i)}</div>)}
        {cells.map((date, i) => {
          if (!date) return <div key={`blank-${i}`} className={styles.monthBlank} />;
          const day = byDate.get(date);
          const mark = marks.find((m) => m.key === day?.mark);
          const label = `${formatDay(date, ctx.locale)}${mark ? `, ${mark.label}` : ""}${day ? "" : `, ${ctx.copy("no entry", "没有日记", "日記なし")}`}`;
          return (
            <button key={date} type="button" role="gridcell" className={styles.monthDay} data-today={date === today ? "true" : undefined} data-has={day ? "true" : undefined} data-alba={day?.alba ? "true" : undefined} data-future={date > today ? "true" : undefined}
              aria-label={label} onClick={() => open(date)} disabled={date > today && !day}>
              {day?.media ? <Image unoptimized width={144} height={144} className={styles.monthPhoto} src={journalApi.mediaSrc(config.manifest.id, day.media)} alt="" loading="lazy" /> : null}
              <span className={styles.monthNumber}>{Number(date.slice(8))}</span>
              {mark ? <span className={styles.monthMark} aria-hidden="true">{mark.icon}</span> : day && !day.media ? <span className={styles.monthDot} aria-hidden="true" /> : null}
            </button>
          );
        })}
      </div>
      {dialog}
    </section>
  );
}
function MonthNav({ ctx, at, step, unit = "month" }: { ctx: JournalCtx; at: string; step: (n: number) => string; unit?: "month" | "year" }) {
  const today = localToday();
  const next = step(1);
  const prevLabel = unit === "month" ? ctx.copy("Previous month", "上个月", "前の月") : ctx.copy("Previous year", "上一年", "前の年");
  const nextLabel = unit === "month" ? ctx.copy("Next month", "下个月", "次の月") : ctx.copy("Next year", "下一年", "次の年");
  return (
    <div className={styles.nav}>
      <button type="button" className="om-button om-button-secondary" aria-label={prevLabel} onClick={() => ctx.setAt?.(step(-1))}><ChevronLeft size={16} aria-hidden="true" /></button>
      <button type="button" className="om-button om-button-secondary" onClick={() => ctx.setAt?.(today)} disabled={at.slice(0, unit === "month" ? 7 : 4) === today.slice(0, unit === "month" ? 7 : 4)}>{unit === "month" ? ctx.copy("This month", "本月", "今月") : ctx.copy("This year", "今年", "今年")}</button>
      <button type="button" className="om-button om-button-secondary" aria-label={nextLabel} onClick={() => ctx.setAt?.(next)} disabled={next > today}><ChevronRight size={16} aria-hidden="true" /></button>
    </div>
  );
}
/** A year as 12 rows of small squares, coloured by mood. */
export function PixelsBlock({ block, ctx }: { block: Block<"pixels">; ctx: JournalCtx }) {
  const config = configOf(ctx, block);
  const { open, dialog } = useDay(ctx, config);
  const marks = markOptions(config, ctx.locale);
  const byDate = useMemo(() => new Map(block.days.map((d) => [d.date, d])), [block.days]);
  const today = localToday();
  const year = Number(block.year);
  const level = (day: JournalDay | undefined) => {
    const index = marks.findIndex((m) => m.key === day?.mark);
    return index < 0 ? (day ? "text" : undefined) : String(Math.round((index / Math.max(1, marks.length - 1)) * 4));
  };
  const counts = marks.map((m) => ({ ...m, count: block.days.filter((d) => d.mark === m.key).length }));
  const monthName = (m: number) => new Intl.DateTimeFormat(ctx.locale, { month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(year, m, 1)));
  return (
    <section className={styles.section}>
      <header className={styles.sectionHead}>
        <h2 className={styles.dayTitle}>{block.label}</h2>
        <span className={styles.muted}>{ctx.copy(`${block.year} · ${block.days.length} ${block.days.length === 1 ? "day" : "days"} written`, `${block.year} 年 · 写了 ${block.days.length} 天`, `${block.year}年 · ${block.days.length}日分`)}</span>
        <span className={styles.toolGap} />
        <MonthNav ctx={ctx} at={`${block.year}-01-01`} step={(n) => `${year + n}-01-01`} unit="year" />
      </header>
      <div className={styles.pixels} role="grid" aria-label={ctx.copy(`Moods in ${block.year}`, `${block.year} 年的心情`, `${block.year}年の気分`)}>
        <span />
        {Array.from({ length: 31 }, (_, d) => <span key={d} className={styles.pixelHead}>{(d + 1) % 5 === 0 || d === 0 ? d + 1 : ""}</span>)}
        {Array.from({ length: 12 }, (_, m) => {
          const days = new Date(Date.UTC(year, m + 1, 0)).getUTCDate();
          return [
            <span key={`m${m}`} className={styles.pixelMonth}>{monthName(m)}</span>,
            ...Array.from({ length: 31 }, (_, d) => {
              if (d >= days) return <span key={`${m}-${d}`} />;
              const date = `${block.year}-${String(m + 1).padStart(2, "0")}-${String(d + 1).padStart(2, "0")}`;
              const day = byDate.get(date);
              const mark = marks.find((x) => x.key === day?.mark);
              return <button key={date} type="button" className={styles.pixel} data-level={level(day)} data-future={date > today ? "true" : undefined} disabled={date > today}
                aria-label={`${formatDay(date, ctx.locale)}${mark ? `, ${mark.label}` : day ? "" : `, ${ctx.copy("no entry", "没有日记", "日記なし")}`}`} title={`${formatDay(date, ctx.locale, { month: "short", day: "numeric" })}${mark ? ` ${mark.icon}` : ""}`} onClick={() => open(date)} />;
            }),
          ];
        })}
      </div>
      <ul className={styles.legend}>
        {counts.map((m, i) => <li key={m.key}><span className={styles.pixel} data-level={String(Math.round((i / Math.max(1, marks.length - 1)) * 4))} aria-hidden="true" />{m.icon} {m.label} <span className={styles.muted}>{m.count}</span></li>)}
        <li><span className={styles.pixel} data-level="text" aria-hidden="true" />{ctx.copy("No mood", "未选心情", "気分なし")}</li>
      </ul>
      {dialog}
    </section>
  );
}
const PAGE = 30;
/** Every entry, newest first, with search and filters. */
export function TimelineBlock({ block, ctx }: { block: Block<"timeline">; ctx: JournalCtx }) {
  const config = configOf(ctx, block);
  const { open, dialog } = useDay(ctx, config);
  const marks = markOptions(config, ctx.locale);
  const [query, setQuery] = useState("");
  const [mark, setMark] = useState<string | null>(null);
  const [photosOnly, setPhotosOnly] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const words = query.trim().toLowerCase();
  const filtered = block.entries.filter((e) => (!words || e.excerpt.toLowerCase().includes(words)) && (!mark || e.mark === mark) && (!photosOnly || e.media.length));
  return (
    <section className={styles.section}>
      <div className={styles.filters}>
        <label className={styles.search}>
          <Search size={15} aria-hidden="true" />
          <input type="search" value={query} onChange={(e) => { setQuery(e.target.value); setShown(PAGE); }} placeholder={ctx.copy("Search your diary", "搜索日记", "日記を検索")} aria-label={ctx.copy("Search your diary", "搜索日记", "日記を検索")} />
        </label>
        <div className={styles.chips} role="group" aria-label={ctx.copy("Mood", "心情", "気分")}>
          {marks.map((m) => <button key={m.key} type="button" className={styles.chip} aria-pressed={mark === m.key} title={m.label} aria-label={m.label} onClick={() => setMark(mark === m.key ? null : m.key)}>{m.icon}</button>)}
          <button type="button" className={styles.chip} aria-pressed={photosOnly} onClick={() => setPhotosOnly((v) => !v)}><Camera size={14} aria-hidden="true" />{ctx.copy("Photos", "有照片", "写真あり")}</button>
        </div>
      </div>
      {!block.entries.length ? <p className={styles.empty}>{ctx.copy("Your entries will appear here.", "你的日记会显示在这里。", "日記はここに表示されます。")}</p>
        : !filtered.length ? <p className={styles.empty}>{ctx.copy("No entries match.", "没有匹配的日记。", "一致する日記はありません。")}</p> : null}
      <ol className={styles.timeline}>
        {filtered.slice(0, shown).map((e, index) => {
          const month = e.date.slice(0, 7);
          const heading = month !== filtered[index - 1]?.date.slice(0, 7) ? <li key={`h-${month}`} className={styles.timelineMonth}>{formatDay(`${month}-01`, ctx.locale, { year: "numeric", month: "long" })}</li> : null;
          return [heading, <TimelineItem key={e.id} entry={e} ctx={ctx} config={config} onOpen={() => open(e.date)} marks={marks} />];
        })}
      </ol>
      {filtered.length > shown ? <button type="button" className="om-button om-button-secondary" onClick={() => setShown((n) => n + PAGE)}>{ctx.copy("Show more", "显示更多", "さらに表示")}</button> : null}
      {block.truncated ? <p className={styles.muted}>{ctx.copy("Showing your most recent 2,000 entries.", "显示最近的 2,000 篇日记。", "最近の2,000件を表示しています。")}</p> : null}
      {dialog}
    </section>
  );
}
function TimelineItem({ entry, ctx, config, onOpen, marks }: { entry: JournalEntry; ctx: JournalCtx; config: JournalConfig; onOpen: () => void; marks: ReturnType<typeof markOptions> }) {
  const mark = marks.find((m) => m.key === entry.mark);
  return (
    <li>
      <button type="button" className={styles.timelineItem} onClick={onOpen}>
        <span className={styles.timelineDate}>
          <strong>{Number(entry.date.slice(8))}</strong>
          <span>{formatDay(entry.date, ctx.locale, { weekday: "short" })}</span>
        </span>
        <span className={styles.timelineBody}>
          {mark ? <span className={styles.timelineMark} title={mark.label}>{mark.icon}</span> : null}
          <span className={styles.timelineText}>{entry.excerpt || (entry.media.length ? ctx.copy("Photos", "照片", "写真") : mark?.label ?? "")}</span>
        </span>
        {entry.media.length ? (
          <span className={styles.timelineThumbs}>
            {entry.media.slice(0, 3).map((id) => <Image unoptimized width={56} height={56} key={id} src={journalApi.mediaSrc(config.manifest.id, id)} alt="" loading="lazy" />)}
          </span>
        ) : null}
      </button>
    </li>
  );
}
/** Entries from this day a month ago, six months ago and in earlier years. Hidden when there are none. */
export function OnThisDayBlock({ block, ctx }: { block: Block<"onthisday">; ctx: JournalCtx }) {
  const config = configOf(ctx, block);
  const { open, dialog } = useDay(ctx, config);
  const marks = markOptions(config, ctx.locale);
  if (!block.entries.length) return dialog;
  return (
    <section className={styles.onThisDay}>
      <h3 className={styles.subhead}><BookOpen size={15} aria-hidden="true" />{block.label}</h3>
      <div className={styles.memories}>
        {block.entries.map((e) => {
          const back = lookBack(block.date, e.date) ?? "";
          const years = Number(back.slice(0, -1));
          const ago = back === "1m" ? ctx.copy("A month ago", "一个月前", "1か月前") : back === "6m" ? ctx.copy("6 months ago", "半年前", "半年前")
            : ctx.copy(years === 1 ? "1 year ago" : `${years} years ago`, `${years} 年前`, `${years}年前`);
          const mark = marks.find((m) => m.key === e.mark);
          return (
            <button key={e.id} type="button" className={styles.memory} onClick={() => open(e.date)}>
              {e.media[0] ? <Image unoptimized width={72} height={72} src={journalApi.mediaSrc(config.manifest.id, e.media[0])} alt="" loading="lazy" /> : null}
              <span className={styles.memoryText}>
                <strong>{ago}{mark ? ` ${mark.icon}` : ""}</strong>
                <span>{e.excerpt || formatDay(e.date, ctx.locale, { year: "numeric", month: "long", day: "numeric" })}</span>
              </span>
            </button>
          );
        })}
      </div>
      {dialog}
    </section>
  );
}

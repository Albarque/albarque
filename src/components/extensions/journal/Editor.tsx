"use client";
import dynamic from "next/dynamic";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ChangeEvent, type ClipboardEvent, type DragEvent } from "react";
import { CalendarDays, Check, Heading2, ImagePlus, LayoutTemplate, List, ListChecks, Lock, LockOpen, Paintbrush, Quote, RotateCcw, Smile, Trash2, Undo2, Zap } from "lucide-react";
import { hasAssistant } from "@/lib/extensions/edition";
import { googlePhotosAvailable } from "@/lib/google-photos-availability";
import { emptyDoc, joinMediaIds, MEDIA_LIMIT, mediaIds, parseRichText, serializeRichText, type RichBlockType, type RichDoc } from "@/lib/extensions/journal";
import { PHOTO_LAYOUTS } from "@/lib/extensions/manifest";
import type { RecordData } from "@/lib/extensions/records";
import type { JournalMention } from "@/lib/server/extensions/runtime";
import { text } from "../copy";
import type { JournalCtx } from "./context";
import type { EntryDraft } from "./drafts";
import { Paper, Photos } from "./EntryPage";
import { GooglePhotosButton } from "./GooglePhotos";
import { journalApi, markOptions, preparePhoto, templateOf, type JournalConfig } from "./journal-client";
import { MentionChips } from "./Mentions";
import { MoreMenu, Popover, useToolbar, type MenuItem } from "./Popover";
import { UNDO_TIME } from "./removals";
import { RichTextEditor, type RichTextHandle } from "./RichText";
import { appendText, fits } from "./rich-text-edits";
import { VoiceButton } from "./Voice";
import styles from "./journal.module.css";

const DrawingCanvas = dynamic(() => import("./DrawingCanvas").then((m) => m.DrawingCanvas));
const EMOJI = ["❤️", "✨", "🌸", "☀️", "🌧️", "🌙", "☕", "🍜", "🎂", "🎉", "📚", "🏃", "✈️", "🐱", "🐶", "🌿", "🎵", "💤"];
export type EntryExtras = { mentions?: JournalMention[]; earlier?: boolean };
/** Whether the reader may turn the private mark on this entry on or off. */
export type Privacy = { learning: boolean | null; defaultPrivate: boolean };
export const useDraft = (draft: EntryDraft) => useSyncExternalStore(draft.subscribe, draft.getState, draft.getState);

/** A page style's questions, ready to answer. */
function promptsOf(config: JournalConfig, template: string | null, locale: string): RichDoc {
  const look = config.manifest.templates?.find((t) => t.id === template);
  if (!look?.sections?.length) return emptyDoc();
  return { v: 1, blocks: look.sections.flatMap((s) => [{ t: "h" as const, text: text(s, locale) }, { t: look.id === "good_things" ? "li" as const : "p" as const, text: "" }]) };
}
/**
 * Writing one entry: a mood in one tap, words on a page, photos and drawings.
 * Every change is saved by itself (drafts.ts), so a tired day takes one tap and
 * nothing is lost when the window closes or the diary locks.
 */
export function EntryEditor({ ctx, config, draft, autoFocus, companion, extras, onDelete, onMove, onDone }: {
  ctx: JournalCtx; config: JournalConfig; draft: EntryDraft; autoFocus?: boolean; companion?: Privacy; extras?: EntryExtras;
  onDelete?: () => void; onMove?: () => void;
  /** Back to reading it. */
  onDone?: () => void;
}) {
  const { copy, locale } = ctx;
  const { fields, manifest } = config;
  const { status, id } = useDraft(draft);
  const assistant = hasAssistant(manifest);
  const { date } = draft.target;
  const pick = (name: string | undefined) => (name && typeof draft.data[name] === "string" ? draft.data[name] as string : null);
  const [mark, setMark] = useState(() => pick(fields.mark));
  const [energy, setEnergy] = useState(() => (fields.energy && typeof draft.data[fields.energy] === "number" ? draft.data[fields.energy] as number : null));
  const [template, setTemplate] = useState(() => pick(fields.template));
  const [layout, setLayout] = useState(() => pick(fields.layout));
  const [isPrivate, setPrivate] = useState(() => Boolean(fields.private && draft.data[fields.private]));
  const [photos, setPhotos] = useState(() => (fields.media ? mediaIds(draft.data[fields.media]) : []));
  const [doc, setDoc] = useState<RichDoc>(() => (draft.data[fields.text] ? parseRichText(draft.data[fields.text]) ?? emptyDoc() : promptsOf(config, pick(fields.template), locale)));
  const [removed, setRemoved] = useState<string | null>(null);
  const [uploading, setUploading] = useState(0);
  const [drawing, setDrawing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [type, setType] = useState<RichBlockType | null>(null);
  const editor = useRef<RichTextHandle>(null);
  const bar = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const kept = useRef(photos);
  const toolbar = useToolbar(bar);
  const marks = markOptions(config, locale);

  useEffect(() => draft.hold(), [draft]);
  // Another window locked the diary: the page asks for the PIN, and the words wait here.
  const { reload } = ctx;
  useEffect(() => { if (status === "locked") reload(); }, [status, reload]);

  const write = (patch: RecordData, when?: "now" | "soon") => draft.write(patch, when);
  const writeDoc = (next: RichDoc, look = template, when: "now" | "soon" = "soon") => {
    setDoc(next);
    const words = serializeRichText(next);
    // Questions nobody answered are part of the page, not something written.
    write({ [fields.text]: words === serializeRichText(promptsOf(config, look, locale)) ? null : words }, when);
  };
  const writePhotos = (next: string[], look = layout) => {
    kept.current = next;
    setPhotos(next);
    if (fields.media) write({ [fields.media]: joinMediaIds(next), ...(fields.layout ? { [fields.layout]: next.length > 1 ? look ?? "grid" : null } : {}) });
  };

  /* A removed photo leaves the page at once and the diary a little later, so Undo can bring it back. */
  const removal = useRef<{ id: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  const finish = useRef(() => {});
  useLayoutEffect(() => {
    finish.current = () => {
      const waiting = removal.current;
      if (!waiting) return;
      clearTimeout(waiting.timer);
      removal.current = null;
      setRemoved(null);
      writePhotos(kept.current.filter((p) => p !== waiting.id));
    };
  });
  const removePhoto = (photo: string) => {
    finish.current();
    removal.current = { id: photo, timer: setTimeout(() => finish.current(), UNDO_TIME) };
    setRemoved(photo);
  };
  const undoPhoto = () => {
    clearTimeout(removal.current?.timer);
    removal.current = null;
    setRemoved(null);
  };
  useEffect(() => () => finish.current(), []);
  const visible = photos.filter((p) => p !== removed);

  /** Add photos one after another. Resolves to how many were kept. */
  const addPhotos = async (files: Blob[]) => {
    setProblem(null);
    const room = MEDIA_LIMIT - kept.current.length;
    if (room <= 0) { setProblem(copy(`An entry holds up to ${MEDIA_LIMIT} photos.`, `一篇日记最多 ${MEDIA_LIMIT} 张照片。`, `1つの日記に写真は${MEDIA_LIMIT}枚までです。`)); return 0; }
    const chosen = files.slice(0, room);
    const problems = new Set<string>();
    let added = 0;
    if (files.length > room) problems.add(copy(`An entry holds up to ${MEDIA_LIMIT} photos, so ${files.length - room} weren't added.`, `一篇日记最多 ${MEDIA_LIMIT} 张照片，有 ${files.length - room} 张没有添加。`, `1つの日記に写真は${MEDIA_LIMIT}枚までなので、${files.length - room}枚は追加しませんでした。`));
    setUploading((n) => n + chosen.length);
    for (const file of chosen) {
      let photo: Blob | null = null;
      try {
        photo = file.type === "image/png" && file.size < 4_000_000 ? file : await preparePhoto(file);
        writePhotos([...kept.current, await journalApi.uploadMedia(manifest.id, photo)]);
        added++;
      } catch {
        const name = file instanceof File ? file.name : "";
        problems.add(photo ? copy("A photo couldn't be saved. Try adding it again.", "有照片无法保存，请重新添加。", "保存できない写真がありました。もう一度追加してください。")
          : copy(`${name || "A file"} isn't a photo this app can open. JPEG, PNG, WebP and GIF work.`, `无法打开${name ? `「${name}」` : "这个文件"}。支持 JPEG、PNG、WebP 和 GIF。`, `${name || "ファイル"} は開けません。JPEG、PNG、WebP、GIF に対応しています。`));
      } finally {
        setUploading((n) => n - 1);
      }
    }
    if (problems.size) setProblem([...problems].join(" "));
    return added;
  };
  const onFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])];
    event.target.value = "";
    void addPhotos(files);
  };
  // Paste a copied image, or drop image files from the desktop, anywhere on the entry.
  const [dropping, setDropping] = useState(false);
  const media = Boolean(fields.media);
  const imagesIn = (data: DataTransfer | null) => [...(data?.files ?? [])].filter((f) => f.type.startsWith("image/"));
  const carriesFiles = (event: DragEvent) => [...(event.dataTransfer?.types ?? [])].includes("Files");
  const onPaste = (event: ClipboardEvent<HTMLDivElement>) => {
    // Documents and web pages often come with a picture of the text; the text is what was meant.
    const images = media && !event.defaultPrevented && !event.clipboardData.getData("text/plain") ? imagesIn(event.clipboardData) : [];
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
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!media || !carriesFiles(event)) return;
    event.preventDefault();
    setDropping(false);
    const images = imagesIn(event.dataTransfer);
    if (images.length) void addPhotos(images);
    else setProblem(copy("Only images can be added to an entry.", "日记里只能添加图片。", "日記に追加できるのは画像だけです。"));
  };

  const chooseTemplate = (next: string) => {
    const untouched = !serializeRichText(doc) || serializeRichText(doc) === serializeRichText(promptsOf(config, template, locale));
    setTemplate(next);
    if (fields.template) write({ [fields.template]: next });
    if (untouched) writeDoc(promptsOf(config, next, locale), next, "now");
    setTimeout(() => editor.current?.focus(untouched ? "answer" : "end"), 0);
  };
  const tooLong = copy("This entry is full. Start another one for the rest.", "这篇日记已经写满了，请另写一篇。", "この日記はいっぱいです。続きは新しい日記に書いてください。");
  const addSpoken = (spoken: string) => {
    const next = appendText(doc, spoken);
    if (fits(next)) writeDoc(next, template, "now"); else setProblem(tooLong);
  };
  const styleButton = (value: RichBlockType, label: string, Icon: typeof List) => (
    <button type="button" className={styles.tool} aria-pressed={type === value} title={label} aria-label={label} onMouseDown={(e) => e.preventDefault()} onClick={() => editor.current?.setType(value)}><Icon size={16} aria-hidden="true" /></button>
  );
  const look = templateOf(manifest, template);
  const menu: MenuItem[] = [
    ...(onMove ? [{ label: copy("Move to another day", "移到另一天", "別の日に移す"), icon: <CalendarDays size={15} aria-hidden="true" />, run: onMove }] : []),
    ...(onDelete ? [{ label: copy("Delete", "删除", "削除"), icon: <Trash2 size={15} aria-hidden="true" />, danger: true, run: onDelete }] : []),
  ];
  const saying = status === "failed" ? copy("Not saved yet. Trying again.", "还没保存，正在重试。", "まだ保存できていません。再試行しています。")
    : status === "refused" ? copy("This entry couldn't be saved as it is. It may be too long.", "这篇日记无法按现在的样子保存，可能太长了。", "この日記はこのままでは保存できません。長すぎるのかもしれません。")
    : status === "locked" ? copy("Diary is locked. This is saved when you unlock it.", "日记已上锁，解锁后会保存。", "日記はロックされています。解除すると保存されます。")
    : status === "waiting" || status === "saving" ? copy("Saving…", "保存中…", "保存中…")
    : id ? copy("Saved", "已保存", "保存しました") : copy("Saves as you write", "边写边保存", "書くと自動で保存されます");

  return (
    <div className={styles.writer} data-dropping={dropping || undefined} onPaste={onPaste} onDragOver={onDragOver} onDrop={onDrop}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false); }}>
      {dropping ? <div className={styles.dropHint} aria-hidden="true"><ImagePlus size={28} />{copy("Drop photos to add them", "松开即可添加照片", "ドロップして写真を追加")}</div> : null}
      {fields.mark ? (
        <div className={styles.feel}>
          <div className={styles.moods} role="group" aria-label={copy("Mood", "心情", "気分")}>
            {marks.map((m) => (
              <button key={m.key} type="button" className={styles.mood} aria-label={m.label} title={m.label} aria-pressed={mark === m.key} onClick={() => { const next = mark === m.key ? null : m.key; setMark(next); write({ [fields.mark!]: next }); }}>
                <span aria-hidden="true">{m.icon}</span><span className={styles.moodLabel}>{m.label}</span>
              </button>
            ))}
          </div>
          {fields.energy ? (
            <div className={styles.energy} role="group" aria-label={copy("Energy", "精力", "元気")}>
              <span className={styles.muted} aria-hidden="true">{copy("Energy", "精力", "元気")}</span>
              {[1, 2, 3, 4, 5].map((n) => (
                <button key={n} type="button" data-on={energy !== null && n <= energy ? "true" : undefined} aria-pressed={energy === n} aria-label={copy(`Energy ${n} of 5`, `精力 ${n}/5`, `元気 ${n}/5`)}
                  onClick={() => { const next = energy === n ? null : n; setEnergy(next); write({ [fields.energy!]: next }); }}><Zap size={15} aria-hidden="true" /></button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      <Paper config={config} template={template} alba={draft.data[fields.author ?? "author"] === "alba"}>
        <RichTextEditor ref={editor} value={doc} onChange={(next) => { setProblem((p) => (p === tooLong ? null : p)); writeDoc(next); }} onType={setType} onRefused={() => setProblem(tooLong)} autoFocus={autoFocus}
          label={copy("Your entry", "日记正文", "日記の本文")} placeholder={copy("Write about your day…", "写写今天…", "今日のことを書く…")} />
        <Photos extensionId={manifest.id} ids={visible} layout={layout} date={date} locale={locale} copy={copy} onRemove={removePhoto} />
        {fields.layout && visible.length > 1 ? (
          <div className={styles.chips} role="group" aria-label={copy("Photo layout", "照片排版", "写真のレイアウト")}>
            {PHOTO_LAYOUTS.map((l) => (
              <button key={l} type="button" className={styles.chip} aria-pressed={(layout ?? "grid") === l} onClick={() => { setLayout(l); write({ [fields.layout!]: l }); }}>
                {text(manifest.collections.find((c) => c.id === config.collection)?.fields.find((f) => f.name === fields.layout)?.optionLabels?.[l], locale) || l}
              </button>
            ))}
          </div>
        ) : null}
        {uploading > 0 ? <p className={styles.muted} role="status">{copy("Adding photos…", "正在添加照片…", "写真を追加中…")}</p> : null}
        {removed ? <p className={styles.note} role="status">{copy("Photo removed.", "已移除照片。", "写真を外しました。")}<button type="button" className={styles.link} onClick={undoPhoto}><Undo2 size={14} aria-hidden="true" />{copy("Undo", "撤销", "元に戻す")}</button></p> : null}
        {extras?.mentions?.length && !isPrivate ? <MentionChips ctx={ctx} mentions={extras.mentions} /> : null}
      </Paper>
      {problem ? <p className={styles.error} role="alert">{problem}</p> : null}

      <div className={styles.bar}>
        <div ref={bar} className={styles.tools} role="toolbar" aria-label={copy("Page tools", "页面工具", "ページのツール")} {...toolbar}>
          {media ? (
            <>
              <input ref={fileInput} type="file" accept="image/*" multiple hidden onChange={onFiles} />
              <button type="button" className={styles.tool} data-wide="" onClick={() => fileInput.current?.click()}><ImagePlus size={16} aria-hidden="true" /><span>{copy("Photos", "照片", "写真")}</span></button>
              {googlePhotosAvailable() ? <GooglePhotosButton extensionId={manifest.id} slug={manifest.toolPrefix} room={MEDIA_LIMIT - photos.length} copy={copy} beforeLeave={() => draft.flush()}
                onPicked={(ids) => writePhotos([...kept.current, ...ids].slice(0, MEDIA_LIMIT))} /> : null}
              <button type="button" className={styles.tool} title={copy("Draw", "画画", "絵を描く")} aria-label={copy("Draw", "画画", "絵を描く")} onClick={() => setDrawing(true)}><Paintbrush size={16} aria-hidden="true" /></button>
            </>
          ) : null}
          {assistant && manifest.permissions.includes("ai") ? <VoiceButton extensionId={manifest.id} locale={locale} copy={copy} onText={addSpoken} /> : null}
          <span className={styles.rule} />
          {styleButton("h", copy("Heading", "标题", "見出し"), Heading2)}
          {styleButton("li", copy("List", "列表", "リスト"), List)}
          {styleButton("todo", copy("Checklist", "清单", "チェックリスト"), ListChecks)}
          {styleButton("quote", copy("Quote", "引用", "引用"), Quote)}
          <Popover label={copy("Emoji", "表情", "絵文字")} keepFocus icon={<Smile size={16} aria-hidden="true" />}>
            {(close) => <div className={styles.emoji}>{EMOJI.map((e) => <button key={e} type="button" onClick={() => { editor.current?.insert(e); close(); }}>{e}</button>)}</div>}
          </Popover>
          {fields.template && manifest.templates?.length ? (
            <Popover label={copy("Page style", "页面样式", "ページのスタイル")} icon={<LayoutTemplate size={16} aria-hidden="true" />}>
              {(close) => (
                <div className={styles.looks}>
                  {manifest.templates!.map((t) => (
                    <button key={t.id} type="button" className={styles.look} aria-pressed={look?.id === t.id} onClick={() => { close(); chooseTemplate(t.id); }}>
                      <span className={styles.swatch} data-paper={t.paper} data-accent={t.accent} aria-hidden="true" />{text(t.label, locale)}
                    </button>
                  ))}
                </div>
              )}
            </Popover>
          ) : null}
        </div>
        <span className={styles.space} />
        <span className={styles.status} role="status" data-tone={status === "failed" || status === "refused" ? "bad" : undefined}>{status === "saved" ? <Check size={13} aria-hidden="true" /> : null}{saying}</span>
        {status === "failed" ? <button type="button" className={styles.link} onClick={() => void draft.retry()}><RotateCcw size={13} aria-hidden="true" />{copy("Try now", "立即重试", "今すぐ再試行")}</button> : null}
        {assistant && fields.private && companion?.learning ? (extras?.earlier ? (
          <span className={styles.status}><Lock size={13} aria-hidden="true" />{copy("Earlier entry, not read by Alba", "早期日记，Alba 不会读", "過去の日記（Alba は読みません）")}</span>
        ) : (
          <button type="button" className={styles.privacy} aria-pressed={isPrivate} onClick={() => { setPrivate(!isPrivate); write({ [fields.private!]: !isPrivate }); }}
            title={isPrivate ? copy("Alba won't read this entry. Click to let Alba read it.", "Alba 不会读这篇。点击允许 Alba 读。", "Alba はこの日記を読みません。クリックすると読めるようにします。") : copy("Alba may read this entry. Click to keep it private.", "Alba 可以读这篇。点击设为私密。", "Alba はこの日記を読めます。クリックで非公開にします。")}>
            {isPrivate ? <Lock size={14} aria-hidden="true" /> : <LockOpen size={14} aria-hidden="true" />}
            {isPrivate ? copy("Private from Alba", "不让 Alba 读", "Alba に非公開") : copy("Alba can read", "Alba 可以读", "Alba が読める")}
          </button>
        )) : null}
        {onDone ? <button type="button" className="om-button om-button-secondary" onClick={onDone}>{copy("Done", "完成", "完了")}</button> : null}
        {id && menu.length ? <MoreMenu label={copy("More", "更多", "その他")} items={menu} /> : null}
      </div>
      {drawing ? <DrawingCanvas copy={copy} onClose={() => setDrawing(false)} onSave={async (png) => { const kept = await addPhotos([png]) > 0; if (kept) setDrawing(false); return kept; }} /> : null}
    </div>
  );
}

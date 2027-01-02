"use client";
import dynamic from "next/dynamic";
import { useEffect, useRef, useState, useSyncExternalStore, type ChangeEvent, type ClipboardEvent, type DragEvent } from "react";
import { CalendarDays, Check, Heading2, ImagePlus, LayoutTemplate, List, ListChecks, Lock, LockOpen, Paintbrush, Quote, RotateCcw, Smile, Trash2, Undo2, Zap } from "lucide-react";
import { hasAssistant } from "@/lib/extensions/edition";
import { CameraButton } from "../Camera";
import { googlePhotosAvailable } from "@/lib/google-photos-availability";
import { emptyDoc, MEDIA_LIMIT, mediaIds, parseRichText, serializeRichText, type RichBlockType, type RichDoc } from "@/lib/extensions/journal";
import { PHOTO_LAYOUTS } from "@/lib/extensions/manifest";
import type { RecordData } from "@/lib/extensions/records";
import type { JournalMention } from "@/lib/server/extensions/runtime";
import { text, type Copy } from "../copy";
import type { JournalCtx } from "./context";
import type { EntryDraft } from "./drafts";
import { Paper, Photos } from "./EntryPage";
import { GooglePhotosButton } from "./GooglePhotos";
import { journalApi, markOptions, preparePhoto, templateOf, type JournalConfig } from "./journal-client";
import { MentionChips } from "./Mentions";
import { MoreMenu, Popover, useToolbar, type MenuItem } from "./Popover";
import { removeEntry } from "./removals";
import { RichTextEditor, type RichTextHandle } from "./RichText";
import { goOn, type Item } from "./items";
import { appendText, fits } from "./rich-text-edits";
import { VoiceButton } from "./Voice";
import styles from "./journal.module.css";

const DrawingCanvas = dynamic(() => import("./DrawingCanvas").then((m) => m.DrawingCanvas));
const EMOJI = ["❤️", "✨", "🌸", "☀️", "🌧️", "🌙", "☕", "🍜", "🎂", "🎉", "📚", "🏃", "✈️", "🐱", "🐶", "🌿", "🎵", "💤"];
export type EntryExtras = { mentions?: JournalMention[]; earlier?: boolean };
/** Whether the reader may turn the private mark on this entry on or off. */
export type Privacy = { learning: boolean | null; defaultPrivate: boolean };
export const useDraft = (draft: EntryDraft) => useSyncExternalStore(draft.subscribe, draft.getState, draft.getState);

export function Adding({ copy }: { copy: Copy }) {
  return <p className={styles.muted} role="status">{copy("Adding photos…", "正在添加照片…", "写真を追加中…")}</p>;
}
/** How to tick a checklist item without leaving the words. */
function keys(copy: Copy) {
  const key = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘+Enter" : "Ctrl+Enter";
  return copy(`${key} ticks this item`, `按 ${key} 勾选这一项`, `${key} でこの項目にチェック`);
}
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
export function EntryEditor({ ctx, config, draft, autoFocus, companion, extras, onDelete, onMove, onDone, onAnother }: {
  ctx: JournalCtx; config: JournalConfig; draft: EntryDraft; autoFocus?: boolean; companion?: Privacy; extras?: EntryExtras;
  onDelete?: () => void; onMove?: () => void;
  /** What was said didn't fit here, so it is in this new entry. */
  onAnother?: (item: Item) => void;
  /** Back to reading it. */
  onDone?: () => void;
}) {
  const { copy, locale } = ctx;
  const { fields, manifest } = config;
  // The draft is the entry. Only the words are also kept here, because the caret is in them.
  const { status, id, data, adding, aside, words, note, over } = useDraft(draft);
  const setProblem = (note: string | null) => draft.say(note);
  const assistant = hasAssistant(manifest);
  const { date } = draft.target;
  const pick = (name: string | undefined, from = data) => (name && typeof from[name] === "string" ? from[name] as string : null);
  const mark = pick(fields.mark), template = pick(fields.template), layout = pick(fields.layout);
  const energy = fields.energy && typeof data[fields.energy] === "number" ? data[fields.energy] as number : null;
  const isPrivate = Boolean(fields.private && data[fields.private]);
  const photos = fields.media ? mediaIds(data[fields.media]) : [];
  const wordsOf = (from: RecordData): RichDoc => (from[fields.text] ? parseRichText(from[fields.text]) ?? emptyDoc() : promptsOf(config, pick(fields.template, from), locale));
  const [me] = useState(() => ({}));
  const [doc, setDoc] = useState(() => wordsOf(data));
  const [theirs, setTheirs] = useState<RichDoc | null>(null);
  const [turn, setTurn] = useState(words.turn);
  if (words.turn !== turn) {
    setTurn(words.turn);
    // Written somewhere else: in another view of this entry, in another window, or by a transcript.
    if (words.by !== me) {
      const next = wordsOf(data);
      setDoc(next);
      setTheirs(next);
    }
  }
  const [drawing, setDrawing] = useState(false);
  const [type, setType] = useState<RichBlockType | null>(null);
  const editor = useRef<RichTextHandle>(null);
  const bar = useRef<HTMLDivElement>(null);
  /** Stays in view at the bottom, over the end of a long page. */
  const bottom = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const undo = useRef<HTMLButtonElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const toolbar = useToolbar(bar);
  const top = useRef<HTMLDivElement>(null);
  const pageTools = useToolbar(top);
  const marks = markOptions(config, locale);

  const { collection } = config;
  useEffect(() => draft.hold(() => {
    if (draft.entryId) removeEntry({ extensionId: manifest.id, collection, id: draft.entryId, date: draft.target.date, forget: false });
  }), [draft, manifest.id, collection]);
  // Another window locked the diary: the page asks for the PIN, and the words wait here.
  const { reload } = ctx;
  useEffect(() => { if (status === "locked") reload(); }, [status, reload]);

  const write = (patch: RecordData, when?: "now" | "soon") => draft.write(patch, when, me);
  /** Questions nobody answered are part of the page, not something written. Undo can bring back those of the style before. */
  const textOf = (next: RichDoc) => {
    const written = ({ blocks }: RichDoc) => JSON.stringify(blocks.filter((b) => b.text.trim()));
    const asked = [null, ...(manifest.templates ?? []).map((t) => t.id)].map((look) => written(promptsOf(config, look, locale)));
    return { [fields.text]: asked.includes(written(next)) ? null : serializeRichText(next) };
  };
  const writeDoc = (next: RichDoc) => { setDoc(next); write(textOf(next), "soon"); };

  /* ---------- Photos ---------- */

  const full = copy(`An entry holds up to ${MEDIA_LIMIT} photos.`, `一篇日记最多 ${MEDIA_LIMIT} 张照片。`, `1つの日記に写真は${MEDIA_LIMIT}枚までです。`);
  const leftOut = (n: number) => copy(`An entry holds up to ${MEDIA_LIMIT} photos, so ${n} ${n === 1 ? "wasn't" : "weren't"} added.`, `一篇日记最多 ${MEDIA_LIMIT} 张照片，有 ${n} 张没有添加。`, `1つの日記に写真は${MEDIA_LIMIT}枚までなので、${n}枚は追加しませんでした。`);
  const problem = note ?? (over ? leftOut(over) : null);
  // The button that was pressed is gone with its photo, so the keyboard carries on from Undo. Once that is gone too, it is the photo again, or what is next to where it was.
  const before = useRef(aside);
  useEffect(() => {
    const returned = !aside && before.current;
    before.current = aside;
    if (document.activeElement && document.activeElement !== document.body) return;
    const find = (wanted: string) => page.current?.querySelector<HTMLElement>(wanted);
    if (aside) undo.current?.focus();
    else if (returned) {
      const photo = find(`[data-photo="${returned}"]`);
      // Undo brings it back, perhaps out of sight. When the time to undo runs out, someone may be reading elsewhere.
      if (photo) photo.focus(); else (find("[data-photo]") ?? find("[data-photos]"))?.focus({ preventScroll: true });
    }
  }, [aside]);
  /** Resolves once the diary is open again, to whether the entry is still there. */
  const unlocked = () => { if (draft.open) reload(); return draft.opened(); };
  /** Like words, a photo is sent again after the connection failed, and once the diary is open if its lock refused it. */
  const upload = async (photo: Blob, unwanted?: AbortSignal): Promise<string> => {
    for (let attempt = 0; draft.usable && !unwanted?.aborted;) {
      try {
        return await journalApi.uploadMedia(manifest.id, photo);
      } catch (error) {
        const { status } = error as { status?: number };
        if (status === 423) await unlocked();
        else if (status !== undefined || !await draft.again(attempt++)) throw error;
      }
    }
    throw new Error("gone");
  };
  /** Add photos one after another, even after this page is left, unless they are `unwanted` by then. Resolves to what went wrong, if anything did. */
  const addPhotos = async (files: Blob[], unwanted?: AbortSignal): Promise<string | null> => {
    setProblem(null);
    const room = Math.max(0, draft.room);
    if (!room) { setProblem(full); return full; }
    const chosen = files.slice(0, room);
    const problems = new Set<string>();
    if (files.length > room) problems.add(leftOut(files.length - room));
    const arrived = draft.expect(chosen.length);
    unwanted?.addEventListener("abort", () => { for (const _ of chosen) arrived(); });
    for (const file of chosen) {
      let photo: Blob | null = null;
      try {
        photo = file.type === "image/png" && file.size < 4_000_000 ? file : await preparePhoto(file);
        const id = await upload(photo, unwanted);
        if (unwanted?.aborted) return null;
        if (!draft.addPhotos([id])) problems.add(full);
      } catch {
        if (unwanted?.aborted) return null;
        const name = file instanceof File ? file.name : "";
        problems.add(photo ? copy("A photo couldn't be saved. Try adding it again.", "有照片无法保存，请重新添加。", "保存できない写真がありました。もう一度追加してください。")
          : copy(`${name || "A file"} isn't a photo this app can open. JPEG, PNG, WebP and GIF work.`, `无法打开${name ? `「${name}」` : "这个文件"}。支持 JPEG、PNG、WebP 和 GIF。`, `${name || "ファイル"} は開けません。JPEG、PNG、WebP、GIF に対応しています。`));
      } finally {
        arrived();
      }
    }
    const problem = [...problems].join(" ") || null;
    if (problem) setProblem(problem);
    return problem;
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
    const untouched = !textOf(doc)[fields.text];
    if (untouched) setDoc(promptsOf(config, next, locale));
    write({ [fields.template!]: next, ...(untouched ? { [fields.text]: null } : {}) });
    setTimeout(() => editor.current?.focus(untouched ? "answer" : "back"), 0);
  };
  const tooLong = copy("This entry is full. Start another one for the rest.", "这篇日记已经写满了，请另写一篇。", "この日記はいっぱいです。続きは新しい日記に書いてください。");
  const wentOn = copy("This entry is full, so what you said is in a new entry for the same day.", "这篇日记已经写满了，你说的内容已放进同一天的新日记。", "この日記はいっぱいなので、話した内容は同じ日の新しい日記に入れました。");
  const addAnother = (spoken: string) => {
    const item = goOn(config, draft, spoken, extras?.earlier);
    setProblem(item ? wentOn : tooLong);
    if (item) onAnother?.(item);
  };
  /** A transcript can take a while, so it goes after what is written by then, on the page or in the draft of one that was left. */
  const addSpoken = (spoken: string) => {
    if (editor.current) { editor.current.append(spoken); return; }
    const next = appendText(wordsOf(draft.data), spoken);
    if (fits(next)) draft.write(textOf(next)); else addAnother(spoken);
  };
  /** The drawing on its way to the entry. It can still be thrown away. */
  const drawn = useRef<AbortController>(null);
  const addDrawing = async (png: Blob) => {
    const { signal } = drawn.current = new AbortController();
    const kept = !await addPhotos([png], signal);
    if (signal.aborted) return true;
    if (kept) setDrawing(false);
    return kept || (draft.room > 0 ? false : full);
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
    <div ref={page} className={styles.writer} data-dropping={dropping || undefined} onPaste={onPaste} onDragOver={onDragOver} onDrop={onDrop}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false); }}>
      {dropping ? <div className={styles.dropHint} aria-hidden="true"><ImagePlus size={28} />{copy("Drop photos to add them", "松开即可添加照片", "ドロップして写真を追加")}</div> : null}
      {fields.mark ? (
        <div className={styles.feel}>
          <div className={styles.moods} role="group" aria-label={copy("Mood", "心情", "気分")}>
            {marks.map((m) => (
              <button key={m.key} type="button" className={styles.mood} aria-label={m.label} title={m.label} aria-pressed={mark === m.key} onClick={() => write({ [fields.mark!]: mark === m.key ? null : m.key })}>
                <span aria-hidden="true">{m.icon}</span><span className={styles.moodLabel}>{m.label}</span>
              </button>
            ))}
          </div>
          {fields.energy ? (
            <div className={styles.energy} role="group" aria-label={copy("Energy", "精力", "元気")}>
              <span className={styles.muted} aria-hidden="true">{copy("Energy", "精力", "元気")}</span>
              {[1, 2, 3, 4, 5].map((n) => (
                <button key={n} type="button" data-on={energy !== null && n <= energy ? "true" : undefined} aria-pressed={energy === n} aria-label={copy(`Energy ${n} of 5`, `精力 ${n}/5`, `元気 ${n}/5`)}
                  onClick={() => write({ [fields.energy!]: energy === n ? null : n })}><Zap size={15} aria-hidden="true" /></button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      <div ref={top} className={styles.pageTools} role="toolbar" aria-label={copy("Add to the page", "添加到页面", "ページに追加")} data-tour="diary-page-tools" {...pageTools}>
        {fields.template && manifest.templates?.length ? (
          <Popover label={copy("Template", "模板", "テンプレート")} shown={copy(`Template: ${text(look?.label, locale) || "Plain page"}`, `模板：${text(look?.label, locale) || "空白页"}`, `テンプレート：${text(look?.label, locale) || "無地"}`)} icon={<LayoutTemplate size={16} aria-hidden="true" />}>
            {(close) => (
              <div className={styles.looks}>
                {manifest.templates!.map((t) => (
                  <button key={t.id} type="button" className={styles.look} aria-label={text(t.label, locale)} aria-pressed={look?.id === t.id} onClick={() => { close(); chooseTemplate(t.id); }}>
                    <span className={styles.swatch} data-paper={t.paper} data-accent={t.accent} aria-hidden="true" />
                    <span className={styles.lookText}><span>{text(t.label, locale)}</span>{t.sections?.length ? <span className={styles.lookAbout} aria-hidden="true">{t.sections.map((s) => text(s, locale)).join(" · ")}</span> : null}</span>
                  </button>
                ))}
              </div>
            )}
          </Popover>
        ) : null}
        {media ? (
          <>
            <input ref={fileInput} type="file" accept="image/*" multiple hidden onChange={onFiles} />
            <button type="button" className={styles.tool} data-wide="" data-photos="" onClick={() => fileInput.current?.click()}><ImagePlus size={16} aria-hidden="true" /><span>{copy("Photos", "照片", "写真")}</span></button>
            {googlePhotosAvailable() ? <GooglePhotosButton extensionId={manifest.id} slug={manifest.toolPrefix} room={draft.room} copy={copy} beforeLeave={() => draft.flush()}
              onPicked={(ids) => { const over = ids.length - draft.addPhotos(ids); if (over) setProblem(leftOut(over)); }} /> : null}
            <CameraButton copy={copy} className={styles.tool} onPhoto={(photo) => void addPhotos([photo])} />
            <button type="button" className={styles.tool} data-wide="" onClick={() => { if (draft.room > 0) setDrawing(true); else setProblem(full); }}><Paintbrush size={16} aria-hidden="true" /><span>{copy("Draw", "画画", "絵を描く")}</span></button>
          </>
        ) : null}
      </div>

      <Paper config={config} template={template} alba={data[fields.author ?? "author"] === "alba"}>
        <RichTextEditor ref={editor} cover={bottom} emptyItem={copy("Empty item", "空白项", "空の項目")} value={doc} theirs={theirs} onChange={(next) => { if ([tooLong, wentOn].includes(draft.getState().note ?? "")) setProblem(null); writeDoc(next); }} onType={setType} onRefused={() => setProblem(tooLong)} onLeftOver={addAnother} autoFocus={autoFocus}
          label={copy("Your entry", "日记正文", "日記の本文")} placeholder={copy("Write about your day…", "写写今天…", "今日のことを書く…")} />
        <Photos extensionId={manifest.id} ids={photos} layout={layout} date={date} locale={locale} copy={copy} onRemove={(photo) => { setProblem(null); draft.removePhoto(photo); }} />
        {fields.layout && photos.length > 1 ? (
          <div className={styles.chips} role="group" aria-label={copy("Photo layout", "照片排版", "写真のレイアウト")}>
            {PHOTO_LAYOUTS.map((l) => (
              <button key={l} type="button" className={styles.chip} aria-pressed={(layout ?? "grid") === l} onClick={() => write({ [fields.layout!]: l })}>
                {text(manifest.collections.find((c) => c.id === config.collection)?.fields.find((f) => f.name === fields.layout)?.optionLabels?.[l], locale) || l}
              </button>
            ))}
          </div>
        ) : null}
        {adding ? <Adding copy={copy} /> : null}
        {aside ? <p className={styles.note} role="status">{copy("Photo removed.", "已移除照片。", "写真を外しました。")}<button type="button" ref={undo} className={styles.link} onClick={() => draft.returnPhoto()}><Undo2 size={14} aria-hidden="true" />{copy("Undo", "撤销", "元に戻す")}</button></p> : null}
        {extras?.mentions?.length && !isPrivate ? <MentionChips ctx={ctx} mentions={extras.mentions} /> : null}
      </Paper>

      <div ref={bottom} className={styles.bar}>
        {problem ? <p className={styles.barNote} role="alert">{problem}</p> : null}
        <div ref={bar} className={styles.tools} role="toolbar" aria-label={copy("Text style", "文字样式", "文字のスタイル")} {...toolbar}>
          {assistant && manifest.permissions.includes("ai") ? <VoiceButton extensionId={manifest.id} locale={locale} copy={copy} onText={addSpoken} onLocked={unlocked} /> : null}
          {styleButton("h", copy("Heading", "标题", "見出し"), Heading2)}
          {styleButton("li", copy("List", "列表", "リスト"), List)}
          {styleButton("todo", copy("Checklist", "清单", "チェックリスト"), ListChecks)}
          {styleButton("quote", copy("Quote", "引用", "引用"), Quote)}
          <Popover label={copy("Emoji", "表情", "絵文字")} keepFocus icon={<Smile size={16} aria-hidden="true" />}>
            {(close) => <div className={styles.emoji}>{EMOJI.map((e) => <button key={e} type="button" onClick={() => { editor.current?.insert(e); close(); }}>{e}</button>)}</div>}
          </Popover>
        </div>
        {type === "todo" ? <span className={styles.keyHint}>{keys(copy)}</span> : null}
        <span className={styles.space} />
        <span className={styles.status} role="status" data-tone={status === "failed" || status === "refused" ? "bad" : undefined}>{status === "saved" ? <Check size={13} aria-hidden="true" /> : null}{saying}</span>
        {status === "failed" ? <button type="button" className={styles.link} onClick={() => void draft.retry()}><RotateCcw size={13} aria-hidden="true" />{copy("Try now", "立即重试", "今すぐ再試行")}</button> : null}
        {assistant && fields.private && companion?.learning ? (extras?.earlier ? (
          <span className={styles.status}><Lock size={13} aria-hidden="true" />{copy("Earlier entry, not read by Alba", "早期日记，Alba 不会读", "過去の日記（Alba は読みません）")}</span>
        ) : (
          <button type="button" className={styles.privacy} aria-pressed={isPrivate} onClick={() => write({ [fields.private!]: !isPrivate })}
            title={isPrivate ? copy("Alba won't read this entry. Click to let Alba read it.", "Alba 不会读这篇。点击允许 Alba 读。", "Alba はこの日記を読みません。クリックすると読めるようにします。") : copy("Alba may read this entry. Click to keep it private.", "Alba 可以读这篇。点击设为私密。", "Alba はこの日記を読めます。クリックで非公開にします。")}>
            {isPrivate ? <Lock size={14} aria-hidden="true" /> : <LockOpen size={14} aria-hidden="true" />}
            {isPrivate ? copy("Private from Alba", "不让 Alba 读", "Alba に非公開") : copy("Alba can read", "Alba 可以读", "Alba が読める")}
          </button>
        )) : null}
        {onDone ? <button type="button" className="om-button om-button-secondary" onClick={onDone}>{copy("Done", "完成", "完了")}</button> : null}
        {id && menu.length ? <MoreMenu label={copy("More", "更多", "その他")} items={menu} /> : null}
      </div>
      {drawing ? <DrawingCanvas copy={copy} onClose={() => { drawn.current?.abort(); setDrawing(false); }} onSave={addDrawing} /> : null}
    </div>
  );
}

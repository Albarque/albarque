"use client";
import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { CheckSquare, Heading2, List, Pilcrow, Quote, Smile } from "lucide-react";
import { RICH_LIMITS, type RichBlock, type RichBlockType, type RichDoc } from "@/lib/extensions/journal";
import type { Copy } from "../copy";
import styles from "./journal.module.css";
type EditBlock = RichBlock & { key: number };
const STICKERS = ["❤️", "✨", "🌸", "☀️", "🌧️", "🌙", "☕", "🍜", "🎂", "🎉", "📚", "🏃", "✈️", "🐱", "🐶", "🌿", "🎵", "💤"];
let nextKey = 1;
const withKeys = (blocks: RichBlock[]): EditBlock[] => blocks.map((b) => ({ ...b, key: nextKey++ }));
const plain = (blocks: EditBlock[]): RichDoc => ({ v: 1, blocks: blocks.map(({ key: _key, ...b }) => { void _key; return b; }) });
/**
 * A small block editor: paragraphs, headings, lists, checklists and quotes,
 * each a plain text area. Enter starts a new block (a list keeps going),
 * Backspace at the start joins blocks. No HTML is ever produced.
 */
export function RichTextEditor({ value, onChange, copy, placeholder, autoFocus }: { value: RichDoc; onChange: (doc: RichDoc) => void; copy: Copy; placeholder: string; autoFocus?: boolean }) {
  const [blocks, setBlocks] = useState<EditBlock[]>(() => withKeys(value.blocks));
  const [focused, setFocused] = useState<number | null>(null);
  const [stickers, setStickers] = useState(false);
  const refs = useRef(new Map<number, HTMLTextAreaElement>());
  const pendingFocus = useRef<{ key: number; at: number } | null>(autoFocus ? { key: blocks[blocks.length - 1].key, at: Number.MAX_SAFE_INTEGER } : null);
  const lastSent = useRef(value);

  // A new document from outside (another entry, a template) replaces the blocks.
  useEffect(() => {
    if (value === lastSent.current) return;
    lastSent.current = value;
    setBlocks(withKeys(value.blocks));
  }, [value]);

  useLayoutEffect(() => {
    for (const area of refs.current.values()) fit(area);
    const target = pendingFocus.current;
    if (!target) return;
    const area = refs.current.get(target.key);
    if (!area) return;
    pendingFocus.current = null;
    area.focus();
    const at = Math.min(target.at, area.value.length);
    area.setSelectionRange(at, at);
  });

  const commit = (next: EditBlock[]) => {
    setBlocks(next);
    const doc = plain(next);
    lastSent.current = doc;
    onChange(doc);
  };
  const update = (key: number, patch: Partial<RichBlock>) => commit(blocks.map((b) => (b.key === key ? { ...b, ...patch } : b)));
  const setType = (type: RichBlockType) => {
    const key = focused ?? blocks[blocks.length - 1].key;
    commit(blocks.map((b) => (b.key === key ? { t: type, text: b.text, key: b.key, ...(type === "todo" ? { done: false } : {}) } : b)));
    pendingFocus.current = { key, at: refs.current.get(key)?.selectionStart ?? Number.MAX_SAFE_INTEGER };
  };
  const insertText = (text: string) => {
    const key = focused ?? blocks[blocks.length - 1].key;
    const area = refs.current.get(key);
    const block = blocks.find((b) => b.key === key)!;
    const at = area?.selectionStart ?? block.text.length;
    update(key, { text: (block.text.slice(0, at) + text + block.text.slice(area?.selectionEnd ?? at)).slice(0, RICH_LIMITS.blockText) });
    pendingFocus.current = { key, at: at + text.length };
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>, index: number) => {
    // Never act while an input method (Chinese, Japanese) is composing: Enter there picks a word.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    const block = blocks[index];
    const area = event.currentTarget;
    const start = area.selectionStart, end = area.selectionEnd;
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if ((block.t === "li" || block.t === "todo" || block.t === "quote") && !block.text) {
        // An empty list item ends the list.
        commit(blocks.map((b, i) => (i === index ? { t: "p", text: "", key: b.key } : b)));
        return;
      }
      if (blocks.length >= RICH_LIMITS.blocks) return;
      const nextType: RichBlockType = block.t === "li" || block.t === "todo" ? block.t : "p";
      const created: EditBlock = { t: nextType, text: block.text.slice(end), key: nextKey++, ...(nextType === "todo" ? { done: false } : {}) };
      const next = [...blocks];
      next.splice(index, 1, { ...block, text: block.text.slice(0, start) }, created);
      commit(next);
      pendingFocus.current = { key: created.key, at: 0 };
      return;
    }
    if (event.key === "Backspace" && start === 0 && end === 0) {
      if (block.t !== "p") {
        event.preventDefault();
        commit(blocks.map((b, i) => (i === index ? { t: "p", text: b.text, key: b.key } : b)));
        pendingFocus.current = { key: block.key, at: 0 };
        return;
      }
      if (index > 0) {
        event.preventDefault();
        const previous = blocks[index - 1];
        const next = [...blocks];
        next.splice(index - 1, 2, { ...previous, text: (previous.text + block.text).slice(0, RICH_LIMITS.blockText) });
        commit(next);
        pendingFocus.current = { key: previous.key, at: previous.text.length };
      }
      return;
    }
    if (event.key === "ArrowUp" && start === 0 && index > 0) {
      event.preventDefault();
      pendingFocus.current = { key: blocks[index - 1].key, at: Number.MAX_SAFE_INTEGER };
      setBlocks([...blocks]);
    }
    if (event.key === "ArrowDown" && end === block.text.length && index < blocks.length - 1) {
      event.preventDefault();
      pendingFocus.current = { key: blocks[index + 1].key, at: 0 };
      setBlocks([...blocks]);
    }
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>, index: number) => {
    const text = event.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n");
    if (!text.includes("\n")) return;
    event.preventDefault();
    const block = blocks[index];
    const area = event.currentTarget;
    const lines = text.split("\n");
    const before = block.text.slice(0, area.selectionStart), after = block.text.slice(area.selectionEnd);
    const created = lines.map((line, i) => ({ t: i === 0 ? block.t : (block.t === "h" || block.t === "quote" ? "p" : block.t), text: (i === 0 ? before + line : line).slice(0, RICH_LIMITS.blockText), key: i === 0 ? block.key : nextKey++ } as EditBlock));
    const last = created[created.length - 1];
    const caret = last.text.length;
    last.text = (last.text + after).slice(0, RICH_LIMITS.blockText);
    const next = [...blocks];
    next.splice(index, 1, ...created);
    commit(next.slice(0, RICH_LIMITS.blocks));
    pendingFocus.current = { key: last.key, at: caret };
  };

  const focusedType = blocks.find((b) => b.key === focused)?.t;
  const tool = (type: RichBlockType, label: string, Icon: typeof Pilcrow) => (
    <button type="button" className={styles.toolButton} aria-pressed={focusedType === type} title={label} aria-label={label}
      onMouseDown={(e) => e.preventDefault()} onClick={() => setType(type)}><Icon size={15} aria-hidden="true" /></button>
  );

  return (
    <div className={styles.editor}>
      <div className={styles.toolbar} role="toolbar" aria-label={copy("Text style", "文字样式", "文字のスタイル")}>
        {tool("p", copy("Text", "正文", "本文"), Pilcrow)}
        {tool("h", copy("Heading", "标题", "見出し"), Heading2)}
        {tool("li", copy("List", "列表", "リスト"), List)}
        {tool("todo", copy("Checklist", "待办清单", "チェックリスト"), CheckSquare)}
        {tool("quote", copy("Quote", "引用", "引用"), Quote)}
        <span className={styles.toolGap} />
        <button type="button" className={styles.toolButton} aria-expanded={stickers} title={copy("Stickers", "贴纸", "ステッカー")} aria-label={copy("Stickers", "贴纸", "ステッカー")}
          onMouseDown={(e) => e.preventDefault()} onClick={() => setStickers((v) => !v)}><Smile size={15} aria-hidden="true" /></button>
      </div>
      {stickers ? (
        <div className={styles.stickers}>
          {STICKERS.map((s) => <button key={s} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => insertText(s)}>{s}</button>)}
        </div>
      ) : null}
      <div className={styles.blocks}>
        {blocks.map((block, index) => (
          <div key={block.key} className={styles.blockRow} data-type={block.t}>
            {block.t === "li" ? <span className={styles.bullet} aria-hidden="true">•</span> : null}
            {block.t === "todo" ? <input type="checkbox" className={styles.todoBox} checked={Boolean(block.done)} aria-label={copy("Done", "完成", "完了")} onChange={(e) => update(block.key, { done: e.target.checked })} /> : null}
            <textarea
              ref={(el) => { if (el) refs.current.set(block.key, el); else refs.current.delete(block.key); }}
              className={styles.blockInput}
              data-type={block.t}
              data-done={block.t === "todo" && block.done ? "true" : undefined}
              rows={1}
              value={block.text}
              maxLength={RICH_LIMITS.blockText}
              placeholder={blocks.length === 1 && index === 0 ? placeholder : block.t === "h" ? copy("Heading", "标题", "見出し") : undefined}
              aria-label={index === 0 ? placeholder : undefined}
              onFocus={() => setFocused(block.key)}
              onChange={(e) => update(block.key, { text: e.target.value.replace(/\n/g, " ") })}
              onKeyDown={(e) => onKeyDown(e, index)}
              onPaste={(e) => onPaste(e, index)}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
function fit(area: HTMLTextAreaElement) {
  area.style.height = "auto";
  area.style.height = `${area.scrollHeight}px`;
}
/** A rich text document as the page shows it. */
export function RichTextView({ doc }: { doc: RichDoc }) {
  const groups: { type: RichBlockType; blocks: RichBlock[] }[] = [];
  for (const block of doc.blocks) {
    const last = groups[groups.length - 1];
    if (last && last.type === block.t && (block.t === "li" || block.t === "todo")) last.blocks.push(block);
    else groups.push({ type: block.t, blocks: [block] });
  }
  return (
    <div className={styles.richView}>
      {groups.map((group, i) => {
        if (group.type === "li") return <ul key={i}>{group.blocks.map((b, j) => <li key={j}>{b.text}</li>)}</ul>;
        if (group.type === "todo") return <ul key={i} className={styles.todoList}>{group.blocks.map((b, j) => <li key={j} data-done={b.done ? "true" : undefined}><span aria-hidden="true">{b.done ? "☑" : "☐"}</span> {b.text}</li>)}</ul>;
        const b = group.blocks[0];
        if (!b.text.trim()) return null;
        if (group.type === "h") return <h4 key={i}>{b.text}</h4>;
        if (group.type === "quote") return <blockquote key={i}>{b.text}</blockquote>;
        return <p key={i}>{b.text}</p>;
      })}
    </div>
  );
}

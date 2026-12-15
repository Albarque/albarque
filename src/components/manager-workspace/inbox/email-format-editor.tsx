"use client";
import { lazy, Suspense, useEffect, useId, useRef, useState, type HTMLAttributes, type ReactNode } from "react";
import { Bold, Italic, Link, List, ListOrdered } from "lucide-react";
import { useLocale } from "next-intl";
import { safeEmailLink } from "@/lib/email-format-link";
import styles from "./mailbox-panel.module.css";
import { SavedRepliesMenu } from "@/components/email/saved-replies";
import { insertSavedReplyText } from "@/lib/email-saved-replies";
const Preview = lazy(() => import("./email-format-preview"));
const icons = [Bold, Italic, Link, List, ListOrdered] as const;
const labels = {
  en: { message: "Message", tools: "Message formatting", actions: ["Bold", "Italic", "Insert link", "Bulleted list", "Numbered list"], preview: "Preview", edit: "Edit message", loading: "Loading preview…", url: "Link URL", add: "Add link", cancel: "Cancel", invalid: "Enter an HTTP or HTTPS URL.", linkText: "Link text" },
  ja: { message: "メッセージ", tools: "メッセージの書式", actions: ["太字", "斜体", "リンクを挿入", "箇条書き", "番号付きリスト"], preview: "プレビュー", edit: "メッセージを編集", loading: "プレビューを読み込み中…", url: "リンク先 URL", add: "リンクを追加", cancel: "キャンセル", invalid: "HTTP または HTTPS の URL を入力してください。", linkText: "リンクのテキスト" },
  zh: { message: "邮件正文", tools: "正文格式", actions: ["粗体", "斜体", "插入链接", "项目符号列表", "编号列表"], preview: "预览", edit: "编辑正文", loading: "正在加载预览…", url: "链接网址", add: "添加链接", cancel: "取消", invalid: "请输入 HTTP 或 HTTPS 网址。", linkText: "链接文字" },
};
type Selection = { start: number; end: number };
type Formatting = 0 | 1 | 2 | 3 | 4;
export function EmailFormatEditor({ value, onChange, placeholder, disabled, allowFormatting = true, signature, fileDrop, savedReplies, ariaLabel, rows = 5 }: {
  value: string;
  onChange: (text: string) => void;
  placeholder: string;
  disabled: boolean;
  allowFormatting?: boolean;
  signature?: ReactNode;
  /** Accessible name for the text area when the surrounding card needs a more specific one than "Message". */
  ariaLabel?: string;
  rows?: number;
  fileDrop?: Pick<HTMLAttributes<HTMLDivElement>, "onPaste" | "onDragOver" | "onDragLeave" | "onDrop">;
  /** Shows the Saved replies menu in the toolbar; a chosen reply goes in at the caret. */
  savedReplies?: { userId: string; accountId?: string | null; language?: string | null; recipientName?: string | null };
}) {
  const locale = useLocale();
  const copy = labels[locale === "ja" ? "ja" : locale.startsWith("zh") ? "zh" : "en"];
  const editor = useRef<HTMLTextAreaElement>(null);
  const urlInput = useRef<HTMLInputElement>(null);
  const pendingSelection = useRef<Selection | null>(null);
  const linkSelection = useRef<Selection | null>(null);
  const inputId = useId();
  const [preview, setPreview] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [invalid, setInvalid] = useState(false);

  useEffect(() => {
    if (!pendingSelection.current || !editor.current) return;
    const { start, end } = pendingSelection.current;
    pendingSelection.current = null;
    editor.current.focus();
    editor.current.setSelectionRange(start, end);
  }, [value, preview, linkOpen]);

  useEffect(() => {
    if (linkOpen) urlInput.current?.focus();
  }, [linkOpen]);

  function select(start: number, end: number) {
    editor.current?.focus();
    editor.current?.setSelectionRange(start, end);
  }

  function replace(start: number, end: number, inserted: string, selection: Selection) {
    const next = value.slice(0, start) + inserted + value.slice(end);
    if (next === value) {
      select(selection.start, selection.end);
      return;
    }
    pendingSelection.current = selection;
    onChange(next);
  }

  function format(action: Formatting) {
    if (disabled || preview || !editor.current) return;
    const { selectionStart: start, selectionEnd: end } = editor.current;
    if (action === 2) {
      linkSelection.current = { start, end };
      setUrl("");
      setInvalid(false);
      setLinkOpen(true);
      return;
    }
    if (action === 0 || action === 1) {
      const marker = action === 0 ? "**" : "_";
      const selected = value.slice(start, end);
      if (selected && value.slice(start - marker.length, start) === marker && value.slice(end, end + marker.length) === marker) {
        replace(start - marker.length, end + marker.length, selected, { start: start - marker.length, end: end - marker.length });
      } else {
        const leading = selected.match(/^\s*/)?.[0] ?? "";
        const trimmed = selected.trim();
        const trailing = trimmed ? selected.match(/\s*$/)?.[0] ?? "" : "";
        const cursor = start + leading.length + marker.length;
        replace(start, end, leading + marker + trimmed + marker + trailing, { start: cursor, end: cursor + trimmed.length });
      }
      return;
    }
    const first = start === 0 ? 0 : value.lastIndexOf("\n", start - 1) + 1;
    const nextBreak = value.indexOf("\n", Math.max(first, end > start && value[end - 1] === "\n" ? end - 1 : end));
    const last = nextBreak < 0 ? value.length : nextBreak;
    const lines = value.slice(first, last).split("\n");
    const currentMarker = action === 3 ? /^\s*[-+*]\s+/ : /^\s*\d+[.)]\s+/;
    const remove = lines.every(line => currentMarker.test(line));
    const newLines = lines.map((line, index) => {
      const text = line.replace(/^\s*(?:[-+*]|\d+[.)])\s+/, "");
      return remove ? text : `${action === 3 ? "-" : `${index + 1}.`} ${text}`;
    });
    const inserted = newLines.join("\n");
    const cursor = Math.max(first, Math.min(first + inserted.length, start + inserted.length - (last - first)));
    replace(first, last, inserted, start === end ? { start: cursor, end: cursor } : { start: first, end: first + inserted.length });
  }

  function insertSavedReply(text: string) {
    if (disabled) return;
    const element = preview ? null : editor.current;
    const result = insertSavedReplyText(value, element ? { start: element.selectionStart, end: element.selectionEnd } : null, text);
    if (preview) setPreview(false);
    replace(result.replaced.start, result.replaced.end, result.replaced.inserted, result.selection);
  }

  function closeLink() {
    const selection = linkSelection.current;
    if (selection) select(selection.start, selection.end);
    setLinkOpen(false);
  }

  function addLink() {
    const href = safeEmailLink(url);
    const selection = linkSelection.current;
    if (!href || !selection) {
      setInvalid(true);
      return;
    }
    const { start, end } = selection;
    const label = value.slice(start, end).trim().replace(/\s*\n\s*/g, " ") || copy.linkText;
    const escapedLabel = label.replace(/[\\[\]]/g, "\\$&");
    const markdown = `[${escapedLabel}](<${href}>)`;
    replace(start, end, markdown, { start: start + 1, end: start + 1 + escapedLabel.length });
    setLinkOpen(false);
  }

  return (
    <div className={styles.editor}>
      <label htmlFor={inputId}>{copy.message}</label>
      {allowFormatting || savedReplies ? (
        <div role="group" aria-label={copy.tools} className={styles.toolbar}>
          {allowFormatting ? icons.map((Icon, index) => (
            <button key={copy.actions[index]} type="button" aria-label={copy.actions[index]} title={copy.actions[index]}
              disabled={disabled || preview || linkOpen} onMouseDown={event => event.preventDefault()}
              onClick={() => format(index as Formatting)}>
              <Icon size={16} aria-hidden="true" />
            </button>
          )) : null}
          {savedReplies ? <SavedRepliesMenu {...savedReplies} text={value} disabled={disabled || linkOpen} onInsert={insertSavedReply} /> : null}
          {allowFormatting ? <button type="button" className={styles.previewToggle} disabled={disabled || linkOpen || (!preview && !value.trim())}
            onClick={() => {
              if (preview) pendingSelection.current = { start: value.length, end: value.length };
              setPreview(!preview);
            }}>
            {preview ? copy.edit : copy.preview}
          </button> : null}
        </div>
      ) : null}
      {linkOpen ? (
        <div className={styles.linkControls}>
          <label>
            {copy.url}
            <input ref={urlInput} value={url} inputMode="url" placeholder="https://"
              aria-invalid={invalid || undefined} aria-describedby={invalid ? inputId + "-link-error" : undefined}
              onChange={event => { setUrl(event.target.value); setInvalid(false); }}
              onKeyDown={event => {
                if (event.key === "Enter") { event.preventDefault(); addLink(); }
                if (event.key === "Escape") { event.stopPropagation(); closeLink(); }
              }} />
          </label>
          <button type="button" className="om-button om-button-secondary" onClick={addLink}>{copy.add}</button>
          <button type="button" className="om-button om-button-quiet" onClick={closeLink}>{copy.cancel}</button>
          {invalid ? <p id={inputId + "-link-error"} role="alert">{copy.invalid}</p> : null}
        </div>
      ) : null}
      <div className={signature ? styles.editorBox : undefined} {...fileDrop}>
      {preview ? (
        <div role="region" aria-label={copy.preview} className={styles.preview}>
          <Suspense fallback={<p role="status">{copy.loading}</p>}><Preview text={value} /></Suspense>
        </div>
      ) : (
        <textarea id={inputId} ref={editor} rows={rows} aria-label={ariaLabel} disabled={disabled} placeholder={placeholder} value={value}
          onChange={event => onChange(event.target.value)}
          onKeyDown={event => {
            if (!allowFormatting || disabled || event.altKey || !(event.ctrlKey || event.metaKey)) return;
            const key = event.key.toLowerCase();
            if (key === "b" || key === "i" || key === "k") {
              event.preventDefault();
              format(key === "b" ? 0 : key === "i" ? 1 : 2);
            }
          }} />
      )}
      {signature}
      </div>
    </div>
  );
}

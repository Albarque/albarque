"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useProductTransport } from "@/lib/product-transport/context";
import { localizedCopy } from "@/lib/preferences";
import { useLocale } from "next-intl";
import { isMostlyRewritten, diffText, type TextChange } from "@/lib/text-diff";
import { useEffect, useMemo, useRef, useState } from "react";
import { Sparkles } from "lucide-react";
/** A changed line break is invisible on its own, so it is drawn as an arrow. */
function visibleBreaks({ kind, text }: TextChange) {
  if (text.trim() || !text.includes("\n")) return text;
  return text.replaceAll("\n", kind === "removed" ? "↵" : "↵\n");
}
/** The revised text with what it adds and removes; <ins>/<del> alone are rarely announced by screen readers. */
function MarkedRevision({ changes, addedLabel, removedLabel }: { changes: TextChange[]; addedLabel: string; removedLabel: string }) {
  return <p>{changes.map((change, index) => {
    if (change.kind === "same") return <span key={index}>{change.text}</span>;
    const Mark = change.kind === "added" ? "ins" : "del";
    return <Mark key={index}>
      <span className="om-sr-only">{` [${change.kind === "added" ? addedLabel : removedLabel}: `}</span>
      {visibleBreaks(change)}
      <span className="om-sr-only">{"] "}</span>
    </Mark>;
  })}</p>;
}
export function EmailRevision({ text, onApply, disabled, managerName }: { text: string; onApply: (value: string) => void; disabled?: boolean; managerName?: string }) {
  const { emailTools } = useProductTransport();
  const locale = useLocale();
  const lc = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  const request = useRef<AbortController | null>(null);
  const [activeInstructions, setActiveInstructions] = useState("");
  const [instructionsOpen, setInstructionsOpen] = useState(false);
  const [instructions, setInstructions] = useState("");
  const [revision, setRevision] = useState("");
  const [marksChoice, setMarksChoice] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // Editing the draft withdraws the revision, so the marks always compare with the text it would replace.
  const draftChanged = useInputsChanged(text);
  if (draftChanged) {
    setRevision("");
    setError("");
    setBusy(false);
    if (!text.trim()) {
      setInstructionsOpen(false);
      setInstructions("");
      setActiveInstructions("");
    }
  }
  // While that reset is pending, `revision` is still the old one and not worth comparing.
  const changes = useMemo(() => revision && !draftChanged ? diffText(text, revision) : [], [text, revision, draftChanged]);
  const hasMarks = changes.some((change) => change.kind !== "same");
  const mostlyRewritten = useMemo(() => isMostlyRewritten(changes), [changes]);
  const showMarks = hasMarks && (marksChoice ?? !mostlyRewritten);
  useEffect(() => () => { request.current?.abort(); request.current = null; }, [text]);

  async function revise(customInstructions = instructions) {
    if (!text.trim()) return;
    const normalized = customInstructions.trim();
    if (request.current && normalized === activeInstructions) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setActiveInstructions(normalized);
    setInstructionsOpen(true);
    setBusy(true);
    setError("");
    setRevision("");
    setMarksChoice(null);
    try {
      const result = await emailTools.revise(text, controller.signal, normalized || undefined);
      if (controller.signal.aborted) return;
      if (!result.revision?.trim()) throw new Error(lc("No revision was returned. Try again.", "没有返回修改结果。请重试。", "修正案が返されませんでした。もう一度お試しください。"));
      if (result.revision.trim() === text.trim()) setError(lc("No changes suggested.", "没有修改建议。", "修正の提案はありません。"));
      else setRevision(result.revision);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : lc("Could not revise this message.", "无法修改这封邮件。", "このメールを修正できませんでした。"));
    } finally {
      if (request.current === controller) { request.current = null; setBusy(false); }
    }
  }

  const labelName = managerName || "AI";
  const revisingLabel = lc("Revising…", "正在修改…", "修正中…");
  const reviseLabel = lc(`Revise with ${labelName}`, `用 ${labelName} 修改`, `${labelName} で修正`);
  const samePendingInstructions = busy && instructions.trim() === activeInstructions;

  return <>
    {revision ? <div className="om-composer-revision" role="region" aria-label={lc("Suggested revision", "建议的修改", "修正案")}>
      <strong>{lc("Suggested revision", "建议的修改", "修正案")}</strong>
      {mostlyRewritten && !showMarks ? <small>{lc("Most of the text was rewritten, so changes are not marked.", "大部分内容已重写，因此未标记修改之处。", "大部分が書き直されたため、変更箇所は表示していません。")}</small> : null}
      {showMarks ? <MarkedRevision changes={changes} addedLabel={lc("Added", "新增", "追加")} removedLabel={lc("Removed", "删除", "削除")} /> : <p>{revision}</p>}
      <div className="om-row-actions">
        <button type="button" className="om-button om-button-secondary" disabled={disabled} onClick={() => { onApply(revision); setRevision(""); setInstructionsOpen(false); setInstructions(""); setActiveInstructions(""); }}>{lc("Use revision", "使用修改", "修正案を使う")}</button>
        <button type="button" className="om-button om-button-quiet" onClick={() => setRevision("")}>{lc("Dismiss", "忽略", "閉じる")}</button>
        {hasMarks ? <button type="button" className="om-button om-button-quiet" onClick={() => setMarksChoice(!showMarks)}>{showMarks ? lc("Hide changes", "隐藏修改标记", "変更箇所を隠す") : lc("Show changes", "显示修改标记", "変更箇所を表示")}</button> : null}
      </div>
    </div> : busy ? <p className="om-composer-revision om-draft-progress-status" role="status" aria-live="polite">
      {localizedCopy(
        locale,
        `${managerName || "Alba"} is revising your draft…`,
        `${managerName || "Alba"} 正在修改草稿…`,
        `${managerName || "Alba"} が下書きを修正しています…`,
      )}
    </p> : error ? <p className="om-composer-revision quiet" role="status">{error}</p> : null}
    {instructionsOpen ? <div className="om-draft-request om-revise-request">
      <input
        aria-label={lc("Revision instructions", "修改说明", "修正指示")}
        placeholder={localizedCopy(locale, "Optional revision instructions", "可选修改说明", "任意の修正指示")}
        value={instructions}
        disabled={disabled}
        onChange={(event) => setInstructions(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            if (!disabled && text.trim() && !samePendingInstructions) void revise(instructions);
          }
        }}
      />
      <button type="button" className="om-button om-button-secondary om-composer-revise" disabled={disabled || !text.trim() || samePendingInstructions} onClick={() => void revise(instructions)}>
        <Sparkles size={15} aria-hidden="true" /> {samePendingInstructions ? revisingLabel : reviseLabel}
      </button>
      <button
        type="button"
        className="om-button om-button-quiet"
        disabled={disabled}
        onClick={() => {
          request.current?.abort();
          request.current = null;
          setActiveInstructions("");
          setBusy(false);
          setError("");
          setInstructionsOpen(false);
          setInstructions("");
        }}
      >
        {lc("Cancel", "取消", "キャンセル")}
      </button>
    </div> : <button type="button" className="om-button om-button-secondary om-composer-revise" disabled={disabled || busy || !text.trim()} onClick={() => void revise("")}>
      <Sparkles size={15} aria-hidden="true" /> {busy ? revisingLabel : reviseLabel}
    </button>}
  </>;
}

"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useProductTransport } from "@/lib/product-transport/context";
import { localizedCopy } from "@/lib/preferences";
import { useLocale } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Sparkles } from "lucide-react";
export function EmailRevision({ text, onApply, disabled, managerName }: { text: string; onApply: (value: string) => void; disabled?: boolean; managerName?: string }) {
  const { emailTools } = useProductTransport();
  const locale = useLocale();
  const lc = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  const request = useRef<AbortController | null>(null);
  const [activeInstructions, setActiveInstructions] = useState("");
  const [instructionsOpen, setInstructionsOpen] = useState(false);
  const [instructions, setInstructions] = useState("");
  const [revision, setRevision] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  if (useInputsChanged(text)) {
    setRevision("");
    setError("");
    setBusy(false);
    if (!text.trim()) {
      setInstructionsOpen(false);
      setInstructions("");
      setActiveInstructions("");
    }
  }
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
      <p>{revision}</p>
      <div className="om-row-actions">
        <button type="button" className="om-button om-button-secondary" disabled={disabled} onClick={() => { onApply(revision); setRevision(""); setInstructionsOpen(false); setInstructions(""); setActiveInstructions(""); }}>{lc("Use revision", "使用修改", "修正案を使う")}</button>
        <button type="button" className="om-button om-button-quiet" onClick={() => setRevision("")}>{lc("Dismiss", "忽略", "閉じる")}</button>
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

"use client";
import { useState } from "react";
import { useLocale } from "next-intl";
import { localizedCopy } from "@/lib/preferences";
import { linkChoices, linkableMutation } from "@/lib/proposal-link";
import type { ReviewPacketSummary, Workspace } from "@/lib/types";
export function LinkExisting({packet, workspace, hint, busy, confirm}: {
  packet: ReviewPacketSummary; workspace: Workspace; hint?: string; busy: boolean;
  confirm: (link: {linkId:string; linkVersion:string; linkMutationId:string}) => void;
}) {
  const locale = useLocale();
  const l = (en:string,zh:string,ja:string) => localizedCopy(locale,en,zh,ja);
  const [selection, select] = useState("");
  const mutation = linkableMutation(packet);
  if (!mutation) return null;
  const choices = linkChoices(packet, workspace, hint);
  const selected = choices.find(c => c.id + ":" + c.updatedAt === selection);
  if (!choices.length && !hint) return null;
  const prompt = l("Choose the existing record","选择已有记录","登録済みの記録を選択");
  return <details className="om-today-evidence" open={!!hint}>
    <summary>{l("Already saved?", "已保存？", "登録済みですか？")}</summary>
    {!choices.length ? <p>{l("No eligible records found. Dismiss separately if already handled.",
      "未找到可关联的记录。如果已处理，可单独忽略此建议。","該当する記録がありません。対応済みなら提案を閉じてください。")}</p> : <>
      <p>{l("Link this proposal and its source email, if any. The saved details stay unchanged.",
        "关联此建议及其来源邮件（如有）。已保存的内容保持不变。","提案と元のメール（ある場合）を関連付けます。登録内容は変更しません。")}</p>
      <select aria-label={prompt} style={{maxWidth:"100%"}} value={selected ? selection : ""} disabled={busy}
        onChange={e => select(e.target.value)}>
        <option value="">{prompt}</option>
        {choices.map(c => <option key={c.id} value={c.id + ":" + c.updatedAt}>{[c.title,c.detail].filter(Boolean).join(" · ")}</option>)}
      </select>{" "}
      <button type="button" className="om-button om-button-secondary" disabled={!selected || busy}
        onClick={() => selected && confirm({linkId:selected.id,linkVersion:selected.updatedAt,linkMutationId:mutation.id})}>
        {l("Link and dismiss","关联并忽略","関連付けて閉じる")}
      </button>
    </>}
  </details>;
}

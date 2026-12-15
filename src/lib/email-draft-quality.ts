export type EmailDraftIssue = "broken_text" | "stray_tokens" | "placeholder";
/** Conservative signals, not a claim that language or facts have been verified. */
export function emailDraftIssues(text: string): EmailDraftIssue[] {
 const issues: EmailDraftIssue[] = [];
 if (/\uFFFD|[\u0000-\u0008\u000b\u000c\u000e-\u001f]|<\|(?:im_start|im_end|endoftext|assistant|analysis)[^>]*>|[}\]][\^][{\-—]|\}\s*\{/u.test(text)) issues.push("broken_text");
 // Exclude addresses, links, code-like identifiers and explicit placeholders before
 // looking for alphabetic fragments accidentally glued into Japanese prose.
 const prose = text.replace(/https?:\/\/\S+|[\w.+-]+@[\w.-]+|\{\{[^}]*\}\}|[\w]+[_/][\w/]+/g, "");
 if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(prose) && (/\b(?:or|and|but)[A-Z][a-z]{4,}\b|[a-z]{8,}[A-Z][a-z]{4,}|[A-Za-z]{24,}/u.test(prose) || /\p{Script=Hangul}/u.test(prose))) issues.push("stray_tokens");
 if (/\{\{[^}]+\}\}|\{name\}|\[(?:[^\]\n]*(?:decision|confirm|insert|your |TBD|TODO|要確認|未定|判断|填写|待确认)[^\]\n]*)\]|\b(?:TBD|TODO)\b/i.test(text)) issues.push("placeholder");
 return issues;
}
export function emailDraftReviewText(issues: EmailDraftIssue[], locale?: string): string {
 if (locale === "ja") {
  const labels = {
   broken_text: "文字化けや書式の崩れの可能性",
   stray_tokens: "別の言語の断片が混じっている可能性",
   placeholder: "未入力の箇所や未確定の内容",
  };
  return "送信前に下書きを確認してください。確認事項：" + issues.map(issue => labels[issue]).join("、") + "。";
 }
 const zh = locale === "zh-CN";
 const reasons = issues.map(issue => ({
  broken_text: zh ? "可能存在损坏的文字或符号" : "possible broken text or syntax",
  stray_tokens: zh ? "可能混入无关的语言片段" : "possible stray language fragments",
  placeholder: zh ? "仍有占位内容或待确认的决定" : "unresolved placeholders or decisions",
 })[issue]);
 return zh ? `邮件草稿需要审核：${reasons.join("；")}。请在发送前检查。` : `Email draft needs review: ${reasons.join("; ")}. Check it before sending.`;
}

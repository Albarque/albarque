import type { EmailDraftState, PendingEmailDraft } from "./types";
import { localizedCopy } from "./preferences";
/** Status label for a Sent row; mail sent from another app has no Albarque delivery tracking. */
export function sentMailStatus(item: Pick<PendingEmailDraft, "origin" | "state">, locale: string) {
  if (item.origin !== "mailbox") return emailDeliveryStatus(item.state, locale);
  return {
    label: localizedCopy(locale, "Sent from your mailbox", "从邮箱发送", "メールボックスから送信"),
    detail: localizedCopy(locale, "Sent outside Albarque and synced from your mailbox's Sent folder.", "在 Albarque 之外发送，已从邮箱的已发送文件夹同步。", "Albarque 以外から送信され、メールボックスの送信済みフォルダから同期されました。"),
    hint: undefined,
    canSend: false,
  };
}
/** `locale` is the interface locale; `true` and `false` are the older Chinese/English switch. */
export function emailDeliveryStatus(state: EmailDraftState, locale: string | boolean) {
  const index = typeof locale === "boolean" ? (locale ? 1 : 0) : locale.startsWith("zh") ? 1 : locale.startsWith("ja") ? 2 : 0;
  const labels: Record<EmailDraftState, [string, string, string]> = {
    draft: ["Not sent", "待发送", "未送信"], rejected: ["Discarded", "已弃用", "破棄済み"],
    sending: ["Sending", "发送中", "送信中"], sent: ["Sent", "已发送", "送信済み"],
    delivered: ["Delivered", "已送达", "配信済み"], failed: ["Send failed", "发送失败", "送信に失敗しました"],
    bounced: ["Bounced", "已退信", "不達"], complained: ["Complaint received", "收到投诉", "苦情を受信"],
    delivery_unknown: ["Send result pending confirmation", "发送结果待确认", "送信結果の確認待ち"],
  };
  const details: Partial<Record<EmailDraftState, [string, string, string]>> = {
    sending: ["Sending is in progress. Do not send again; refresh the status shortly.", "正在发送，请勿再次发送，稍后刷新状态。", "送信中です。再送信せず、少し待ってから状態を更新してください。"],
    delivery_unknown: ["The message may already have been sent. Check Sent in the original mailbox and refresh the status before taking any further action. Do not resend.", "邮件可能已经发出。请先检查原邮箱的已发送文件夹，再刷新状态；请勿重复发送。", "すでに送信されている可能性があります。元のメールボックスの送信済みを確認し、状態を更新してから次の操作をしてください。再送信はしないでください。"],
    failed: ["Your draft is saved. Review the sending account and try again when ready.", "草稿已保留，请检查发件邮箱后重试。", "下書きは保存されています。送信アカウントを確認してから、もう一度お試しください。"],
  };
  // Shown as a tooltip: a normal send needs no visible caveat.
  const hints: Partial<Record<EmailDraftState, [string, string, string]>> = {
    sent: ["The provider accepted this message. This does not confirm delivery to the recipient.", "服务商已接受邮件，尚不代表收件人已收到。", "プロバイダーがこのメールを受け付けました。受信者に届いたことを示すものではありません。"],
  };
  return { label: labels[state][index], detail: details[state]?.[index], hint: hints[state]?.[index],
    canSend: ["draft", "failed", "bounced", "complained"].includes(state) };
}

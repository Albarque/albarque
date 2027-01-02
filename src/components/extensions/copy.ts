import { hasAssistant } from "@/lib/extensions/edition";
import { localize, type ExtensionManifest, type ExtensionPermission, type Localized } from "@/lib/extensions/manifest";
export type Copy = (en: string, zh: string, ja: string) => string;
export function copyFor(locale: string): Copy {
  return (en, zh, ja) => (locale === "zh-CN" ? zh : locale === "ja" ? ja : en);
}
export function text(value: Localized | undefined, locale: string) {
  return localize(value, locale);
}
/** Permissions only an assistant uses. Nothing in an edition without one reads, sends or shows anything through them. */
const ASSISTANT_ONLY: readonly ExtensionPermission[] = ["ai", "ai.vision", "chat.attachments", "context.read", "notifications", "workspace.propose"];
/**
 * The permissions this edition does something with, for the consent sheet to list.
 * Installing still grants every permission in the manifest.
 */
export function usedPermissions(manifest: Pick<ExtensionManifest, "permissions" | "skill">) {
  return hasAssistant(manifest) ? manifest.permissions : manifest.permissions.filter((p) => !ASSISTANT_ONLY.includes(p));
}
/** Without an assistant no mail is read for new records; only the senders of records already saved from mail are looked up. */
function savedMailCopy(copy: Copy) {
  return {
    title: copy("Read-only email access", "只读邮件权限", "メールの読み取り専用アクセス"),
    detail: copy(
      "This edition doesn't add records from your mail. For records that already came from mail, it looks up only the sender's address.",
      "这个版本不会从邮件中添加记录。对于以前来自邮件的记录，只会查看发件人地址。",
      "この版ではメールから記録を追加しません。以前にメールから追加された記録について、送信元のアドレスだけを確認します。",
    ),
  };
}
/** What each permission means, in the words the consent sheet uses. */
/** `suggests`: the extension offers senders to add, found from recent senders and subjects. */
export function permissionCopy(permission: ExtensionPermission | string, copy: Copy, suggests = false, assistant = true) {
  if (permission === "mail.match" && !assistant) return savedMailCopy(copy);
  switch (permission) {
    case "ai": return {
      title: copy("Uses your AI provider", "使用你的 AI 服务", "あなたの AI プロバイダーを使用"),
      detail: copy("Alba runs it with the model you chose in Settings. The cost shows on the AI usage page.", "Alba 会用你在设置中选择的模型运行它，费用显示在 AI 用量页面。", "設定で選んだモデルで Alba が動かします。費用は AI 使用量ページに表示されます。"),
    };
    case "ai.vision": return {
      title: copy("Sends photos you share to your AI provider", "把你分享的照片发送给你的 AI 服务", "共有した写真を AI プロバイダーに送信"),
      detail: copy("Only photos you send in a chat while this extension is in use. It needs a model that can read images.", "仅限使用此扩展时你在对话中发送的照片。需要能识别图片的模型。", "この拡張機能を使うときにチャットで送った写真だけです。画像を読めるモデルが必要です。"),
    };
    case "chat.attachments": return {
      title: copy("Reads what you attach in chat", "读取你在对话中附加的内容", "チャットの添付ファイルを読み取り"),
      detail: copy("Images and files you send to Alba while this extension is open.", "此扩展打开时你发给 Alba 的图片和文件。", "この拡張機能を開いている間に Alba に送った画像やファイル。"),
    };
    case "notifications": return {
      title: copy("Can show notifications", "可以显示通知", "通知を表示できます"),
      detail: copy("You can turn these off in its settings.", "你可以在它的设置中关闭。", "設定でオフにできます。"),
    };
    case "mail.match": return {
      title: copy("Reads only the mail you choose", "只读取你选择的邮件", "選んだメールだけを読み取り"),
      detail: suggests
        ? copy("Mail from the senders you pick, read-only, and it can't send, move or delete anything. To suggest senders, Albarque checks the sender and subject of recent mail in the workspace, without AI; it never opens other mail.", "只读取你挑选的发件人的邮件，且只读，也不能发送、移动或删除任何邮件。为了推荐发件人，Albarque 会在工作区查看近期邮件的发件人和主题，不使用 AI；不会打开其他邮件。", "選んだ差出人からのメールだけを読み取り専用で扱い、送信・移動・削除はできません。送信元の候補を出すため、Albarque はワークスペースで最近のメールの差出人と件名だけを AI を使わずに確認します。他のメールは開きません。")
        : copy("Mail from the senders you pick, read-only. It never sees any other mail, and can't send, move or delete anything.", "只读取你挑选的发件人的邮件，且只读。它看不到其他邮件，也不能发送、移动或删除任何邮件。", "選んだ差出人からのメールだけを読み取り専用で扱います。他のメールは見えず、送信・移動・削除はできません。"),
    };
    case "media": return {
      title: copy("Keeps photos and drawings you add", "保存你添加的照片和手绘", "追加した写真や絵を保存"),
      detail: copy("They are stored with your diary. Text search excludes the photos.", "文件与日记一起保存。文字搜索不包含照片。", "日記と一緒に保存します。本文検索には写真は含まれません。"),
    };
    case "context.read": return {
      title: copy("Searchable in chat and Today", "可在聊天与今天中搜索", "チャットと今日で検索可能"),
      detail: copy("Chat can send matching text from records marked for sharing with your assistant to your AI provider. To include this source in automatic suggestions, select it under “Suggest automatically” in Today.",
        "聊天时可将标记为与助手分享的记录中的相关文字发送给 AI 服务商。如需自动提供有关此来源的建议，请在「今天」的「自动提供建议」中选择此来源。",
        "アシスタントと共有する設定の記録から、関連する文章をチャットで AI プロバイダーに送信できます。このソースを自動提案に含めるには、「今日」の「自動で提案する」で選択してください。"),
    };
    case "workspace.propose": return {
      title: copy("Suggests calendar events, contacts and memories", "建议日历事件、联系人和记忆", "カレンダーの予定、連絡先、メモリーを提案"),
      detail: copy("Each one waits in Approvals until you say yes.", "每一项都会在“待批准”中等你确认。", "どれも承認するまで「承認待ち」に置かれます。"),
    };
    case "maps": return {
      title: copy("Shows places on an OpenStreetMap map", "在 OpenStreetMap 地图上显示地点", "OpenStreetMap の地図に場所を表示"),
      detail: copy("Only when you open the map: map pictures load from OpenStreetMap, and, if you agree, place names are looked up there. Nothing else is sent.", "只在你打开地图时：从 OpenStreetMap 载入地图；经你同意后，会在那里查找地点名称。不会发送其他内容。", "地図を開いたときだけ、OpenStreetMap から地図を読み込み、同意すれば場所の名前をそこで検索します。それ以外は送信しません。"),
    };
    default: return { title: permission, detail: "" };
  }
}
/** The AI row also discloses photo processing when vision is enabled. */
export function permissionSummary(p: ExtensionPermission, copy: Copy, manifest: ExtensionManifest, suggests: boolean) {
  const { permissions } = manifest;
  if (p === "ai") {
    if (manifest.companion) return {
      title: copy("Your AI provider", "你的 AI 服务", "AI プロバイダー"),
      detail: copy("Only if you turn on Alba, your AI provider receives non-private entries without photos.", "仅在开启 Alba 后，非私密日记才会发送给 AI 服务，不含照片。", "Alba をオンにした場合のみ、非公開にしていない日記を写真なしで AI プロバイダーに送ります。"),
    };
    const vision = permissions.includes("ai.vision");
    const mail = permissions.includes("mail.match");
    const data = [copy("entries", "记录", "記録")];
    if (vision) data.push(copy("shared photos", "分享的照片", "共有した写真"));
    if (mail) data.push(copy("matched emails", "匹配的邮件", "対象のメール"));
    return {
      title: copy("Your AI provider", "你的 AI 服务", "AI プロバイダー"),
      detail: copy(
        "Receives " + new Intl.ListFormat("en").format(data) + " when Alba processes them.",
        "Alba 处理时会将" + data.join("、") + "发送给你的 AI 服务。",
        "Alba が処理するときに" + data.join("、") + "を送信します。",
      ),
    };
  }
  if (p === "mail.match" && !hasAssistant(manifest)) return savedMailCopy(copy);
  if (p === "mail.match") return {
    title: copy("Read-only email access", "只读邮件权限", "メールの読み取り専用アクセス"),
    detail: suggests
      ? copy("Reads mail from selected senders only. Checks recent senders and subjects for suggestions.", "只读取所选发件人的邮件。查看近期邮件的发件人和主题以提供建议。", "選んだ差出人のメールだけを読みます。候補の提案には最近の差出人と件名を確認します。")
      : copy("Reads mail from selected senders only.", "只读取所选发件人的邮件。", "選んだ差出人のメールだけを読みます。"),
  };
  if (p === "chat.attachments") return {
    title: copy("Chat attachments", "聊天附件", "チャットの添付ファイル"),
    detail: copy("Reads files and images you share while using this extension.", "读取使用本扩展时你在聊天中分享的文件和图片。", "この拡張機能の使用中に共有したファイルや画像を読み取ります。"),
  };
  return permissionCopy(p, copy, suggests);
}
export function tierCopy(tier: string, copy: Copy) {
  if (tier === "official") return copy("Official", "官方", "公式");
  if (tier === "verified") return copy("Verified", "已审核", "審査済み");
  return copy("Community", "社区", "コミュニティ");
}

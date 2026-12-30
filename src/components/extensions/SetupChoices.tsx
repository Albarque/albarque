import { useState } from "react";
import { Link2 } from "lucide-react";
import { accessKey, canLink, chatRead, linked, NUTRITION, WORKOUT, type SetupChoice } from "@/lib/extensions/access";
import { EXPENSE_BOOK } from "@/lib/extensions/bills";
import { hasAssistant } from "@/lib/extensions/edition";
import { companionSettings } from "@/lib/extensions/companion";
import { guessCurrency, COMMON_CURRENCIES } from "./format";
import { text, type Copy } from "./copy";
import type { ExtensionListing } from "./extensions-client";
import styles from "./extensions.module.css";
export function useSetup(listing: ExtensionListing, partner: ExtensionListing | undefined, locale: string) {
  const { manifest, install } = listing;
  const fresh = !install || !!install.settings?.pendingSetup;
  const money = manifest.id === EXPENSE_BOOK;
  const diary = !!manifest.companion;
  const separate = !diary && (money || !!manifest.context);
  const old = install?.settings?.companion;
  // Without an assistant the switches aren't shown: a new install stores them off, an existing one keeps its choices.
  const off = fresh && !hasAssistant(manifest);
  const [senders, setSenders] = useState(false);
  const [choice, set] = useState<SetupChoice>(() => ({
    expected: install ? accessKey(install) : null,
    version: manifest.version,
    read: diary ? !!old?.learning : install?.settings?.access?.read ?? !(off || (fresh && separate)),
    ...(separate && { chat: !off && chatRead(install?.settings?.access) }),
    log: install?.settings?.access?.log ?? !fresh,
    ...(partner?.install && install && linked(install, partner.install, hasAssistant(manifest)) ? { partner: accessKey(partner.install) } : {}),
    ...(diary ? { companion: companionSettings(old ? { ...old, learning: old.learning ?? false } : { learning: false, defaultPrivate: true,
      prompts: false, recaps: false, albaEntries: false }) } : {}),
    ...(fresh && money ? { initial: { currency: guessCurrency(locale), limit_alerts: false } as SetupChoice["initial"] } : {}),
    ...(fresh && manifest.id === WORKOUT ? { initial: { days_per_week: 3, focus: "consistency" } as SetupChoice["initial"] } : {}),
  }));
  return { choice, set, senders, setSenders, fresh, money, diary };
}
export function PartnerBadge({ partner, listing, copy: c, locale }: {
  partner: ExtensionListing; listing: ExtensionListing; copy: Copy; locale: string;
}) {
  const a = listing.install, b = partner.install;
  const active = a && b && linked(a, b, hasAssistant(listing.manifest)) && partner.state === "ready" && listing.state === "ready";
  const paused = a && b && (a.settings.access?.partner === accessKey(b) || b.settings.access?.partner === accessKey(a));
  return <span className={styles.compat}><Link2 size={14} aria-hidden />{active ? c("Connected to", "已连接", "連携中") :
    paused ? c("Paused", "已暂停", "一時停止中") : c("Works with", "可联动", "連携可能")} {text(partner.manifest.name, locale)}</span>;
}
export function SetupChoices({ listing, partner, setup, copy: c, locale }: {
  listing: ExtensionListing; partner?: ExtensionListing; setup: ReturnType<typeof useSetup>; copy: Copy; locale: string;
}) {
  const { choice: x, set, senders, setSenders, fresh, money, diary } = setup;
  const { manifest: m } = listing;
  const nutrition = m.id === NUTRITION;
  const config = m.collections.find(f => f.id === (nutrition ? "profile" : "settings"));
  // Without an assistant there is nobody to switch on, and nothing that sends limit alerts.
  const assistant = hasAssistant(m);
  const d = assistant ? x.companion : undefined;
  const chat = x.chat ?? x.read;
  const toggle = (label: string, on: boolean | undefined, update: (v: boolean) => void, hint?: string) =>
    <label className={styles.choice}><span>{label}{hint && <small>{hint}</small>}</span>
      <input role="switch" type="checkbox" checked={!!on} onChange={e => update(e.target.checked)} /></label>;
  const ready = partner?.install?.settings.access && partner.state === "ready" && canLink(partner.install, assistant) &&
    partner.install.version === partner.manifest.version && !listing.install?.settings?.lockSummary;
  const patch = (value: Partial<typeof d>) => set({ ...x, companion: { ...d, ...value } });
  return <div className={styles.choices}>
    {assistant && m.permissions.includes("ai") && !diary && toggle(
      c("Let Alba read my records in chat", "允许 Alba 在聊天时读取记录", "チャットで Alba が記録を読む"), chat,
      enabled => set({ ...x, ...(x.chat === undefined ? { read: enabled } : { chat: enabled }), log: false, partner: undefined }),
      c("Relevant information can go to your AI provider.", "相关信息可能发送给你的 AI 服务。", "関連する情報が AI プロバイダーに送信されることがあります。"))}
    {assistant && x.chat !== undefined && toggle(money
      ? c("Allow mail capture, imports and AI sorting", "允许邮件记账、导入和 AI 分类", "メールからの記録、取り込み、AI による分類を許可")
      : c("Use shared records in Today and background reviews", "允许今日和后台审阅使用共享记录", "今日とバックグラウンドの確認で共有記録を使う"),
      x.read, read => { set({ ...x, read }); if (!read) setSenders(false); })}
    {assistant && money && !fresh && <small className={styles.muted}>{x.read
      ? c("Previously approved mail senders can resume automatic capture.", "之前批准的邮件发件人可恢复自动记账。", "以前に承認した送信元の自動記録が再開できます。")
      : c("Mail capture and AI sorting will pause. Your sender list is kept.", "邮件记账和 AI 分类将暂停，保留发件人列表。", "メールからの記録と AI による分類を一時停止し、送信元一覧は保持します。")}</small>}
    {assistant && chat && !diary && m.tools.some(t => t.kind === "insert") && toggle(
      c("Save entries I ask Alba to log", "直接保存我要求 Alba 记录的条目", "依頼した記録を Alba が保存"), x.log, log => set({ ...x, log }),
      c("Otherwise Alba suggests entries for you to add.", "关闭后，Alba 只建议你手动添加。", "オフの場合は提案のみで、保存は手動です。"))}
    {d && <>
      {toggle(c("Search non-private diary text in chat", "在聊天中搜索非私密日记正文", "チャットで非公開でない日記の本文を検索"), d.chatSearch,
        chatSearch => set({ ...x, companion: { ...d, chatSearch }, includeEarlierChat: false }),
        c("Matching text can go to your AI provider. Photos stay out.", "相关文字可能发送给 AI 服务，不包括照片。", "一致する文章は AI プロバイダーに送信される場合があります。写真は対象外です。"))}
      {d.chatSearch && toggle(c("Include earlier entries in chat", "聊天时包括较早的日记", "チャットで過去の日記も含める"),
        x.includeEarlierChat ?? d.chatReadingSince === null, includeEarlierChat => set({ ...x, includeEarlierChat }))}
      {toggle(c("Let Alba read non-private entries in the background", "允许 Alba 在后台阅读非私密日记", "バックグラウンドで Alba が非公開でない日記を読む"),
        x.read, read => set({ ...x, read, includeEarlier: false, companion: { ...d, learning: read } }))}
      {toggle(c("Start new entries as private", "新日记默认私密", "新しい日記は非公開"), d.defaultPrivate, defaultPrivate => patch({ defaultPrivate }))}
      {x.read && toggle(c("Include earlier non-private entries", "包括较早的非私密日记", "以前の非公開でない日記も含める"), x.includeEarlier ?? (d.learning === true && !d.readingSince),
        includeEarlier => set({ ...x, includeEarlier }))}
      {toggle(c("Daily writing reminder", "每日写作提醒", "毎日の通知"), d.reminder, reminder => patch({ reminder }))}
      {d.reminder && <input type="time" required aria-label={c("Reminder time", "提醒时间", "通知時刻")} value={d.reminderTime} onChange={e => patch({ reminderTime: e.target.value })} />}
      {x.read && <details className={styles.detailDisclosure}><summary>{c("Companion options", "陪伴选项", "サポートの設定")}</summary>
        {toggle(c("Evening question", "晚间提问", "夜の質問"), d.prompts, prompts => patch({ prompts }))}
        {toggle(c("Diary entries from my calendar", "根据日历撰写日记", "予定から日記を書く"), d.albaEntries, albaEntries => patch({ albaEntries }))}
        {toggle(c("Weekly and yearly recaps", "每周和年度回顾", "週と年の振り返り"), d.recaps, recaps => patch({ recaps }))}
        <p>{c("Evening features can send eligible calendar details to your provider.", "晚间功能可能将允许使用的日程发送给 AI 服务。", "夜の機能では対象の予定が AI プロバイダーに送られることがあります。")}</p>
      </details>}
    </>}
    {fresh && nutrition && toggle(c("Set up daily targets", "设置每日目标", "1日の目標を設定"), !!x.initial,
      on => set({ ...x, initial: on ? {} : undefined }), c("Optional. Log meals without a profile.", "可选。无需资料也能记录饮食。", "任意。プロフィールなしでも食事を記録できます。"))}
    {x.initial && config && <div className={styles.setupFields}>
      {config.fields.filter(f => (f.required || money) && (assistant || f.name !== "limit_alerts")).map(f => {
        const field = f.name;
        const value = x.initial?.[field];
        const update = (v: string | boolean | number | null) => set({ ...x, initial: { ...x.initial, [field]: v } });
        const title = text(f.label, locale) + (f.unit ? " (" + f.unit + ")" : "");
        if (f.type === "boolean") return <div key={field} className={styles.wide}>{toggle(title, !!value, update,
          c("Desktop alerts can show category and amount.", "桌面通知可能显示类别和金额。", "デスクトップ通知にはカテゴリと金額が表示されます。"))}</div>;
        return <label key={field}>{title}
          {f.type === "enum" ? <select required value={String(value ?? "")} onChange={e => update(e.target.value)}>
            <option value="">—</option>{f.options?.map(o => <option key={o} value={o}>{text(f.optionLabels?.[o], locale) || o}</option>)}</select>
          : f.format === "currency" ? <><input required list="setup-currencies" maxLength={3} pattern="[A-Z]{3}" value={String(value ?? "")} onChange={e => update(e.target.value.toUpperCase())}/>
            <datalist id="setup-currencies">{COMMON_CURRENCIES.map(o => <option key={o}>{o}</option>)}</datalist></>
          : <input type="number" required={f.required} min={f.min} max={f.max} step={f.type === "integer" ? 1 : "any"} value={String(value ?? "")}
              onChange={e => update(e.target.value === "" ? null : Number(e.target.value))} />}
        </label>;
      })}
    </div>}
    {assistant && money && x.read && toggle(c("Choose mail senders next", "接着选择邮件发件人", "続けて送信元を選ぶ"), senders, setSenders)}
    {partner && <div className={styles.connection}>
      <PartnerBadge {...{ partner, listing, locale, copy: c }} />
      {(chat || !assistant) && ready ? toggle(assistant ? c("Connect for combined advice", "连接并提供综合建议", "連携してアドバイスを受ける")
        : c("Show training and meals together", "将训练与饮食放在一起查看", "運動と食事をまとめて表示"), !!x.partner,
        yes => set({ ...x, partner: yes ? accessKey(partner.install!) : undefined }),
        !assistant ? c("Both pages show your sessions, meal times and totals. Nothing is sent anywhere.", "两个页面都会显示训练记录、用餐时间和营养总量。不会发送到任何地方。", "両方のページに運動の記録、食事時刻、合計を表示します。どこかに送られることはありません。")
        : c("Alba can use session patterns, meal times and totals together. Changes to goals require approval.", "Alba 可结合训练规律、用餐时间和营养总量。调整目标须经确认。", "運動傾向と食事時刻、合計を組み合わせます。目標の変更には承認が必要です。"))
        : <small>{!assistant ? c("Both extensions need to be installed and turned on. A PIN lock pauses the connection.", "两项扩展均需安装并开启。PIN 锁会暂停连接。", "両方をインストールしてオンにする必要があります。PIN ロック中は連携が止まります。")
          : c("Both extensions need Alba reading enabled. A PIN lock pauses the connection.", "两项扩展均需开启 Alba 阅读。PIN 锁会暂停连接。", "両方で Alba の読み取りが必要です。PIN ロック中は連携が止まります。")}</small>}
    </div>}
  </div>;
}

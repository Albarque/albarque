"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { BookHeart, MessageCircleQuestion, Sparkles } from "lucide-react";
import type { CompanionSettings } from "@/lib/extensions/companion";
import { hasAssistant } from "@/lib/extensions/edition";
import type { ResolvedBlock } from "@/lib/server/extensions/runtime";
import { ASSISTANT_NAME } from "@/lib/assistant-name";
import { companionApi, formatDay } from "./journal-client";
import { EntryPage, type JournalCtx } from "./Journal";
import styles from "./journal.module.css";
type Block<T extends ResolvedBlock["type"]> = Extract<ResolvedBlock, { type: T }>;
/* ---------- Today: the first-run question, the evening question, Alba's entries ---------- */

function FirstRun({ ctx, onDone }: { ctx: JournalCtx; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const choose = (learning: boolean) => {
    setBusy(true);
    companionApi.settings(ctx.manifest.id, { learning }).then(onDone).catch(() => { setFailed(true); setBusy(false); });
  };
  const c = ctx.copy;
  return (
    <section className={styles.companionCard} aria-labelledby="companion-first-run">
      <h2 id="companion-first-run" className={styles.companionTitle}><Sparkles size={16} aria-hidden="true" />{c(`Let ${ASSISTANT_NAME} help with your diary?`, `让 ${ASSISTANT_NAME} 帮你写日记吗？`, `${ASSISTANT_NAME} に日記を手伝ってもらいますか？`)}</h2>
      <ul className={styles.companionList}>
        <li>{c("Spots to-dos and promises in what you write, and suggests calendar events you approve.", "从你写的内容里找出待办和承诺，建议日历事件，由你批准。", "書いた内容からやることや約束を見つけ、カレンダーの予定を提案します（承認制）。")}</li>
        <li>{c("Links the people and places you mention, and suggests things to remember about you.", "关联你提到的人和地点，并建议记住关于你的事。", "書いた人や場所をリンクし、あなたについて覚えておくことを提案します。")}</li>
        <li>{c(`Each evening, can write a short entry from your calendar, for you to keep or delete, and may ask one question after a few quiet days.`, "每天晚上，可以根据你的日历写一小段日记，由你保留或删除；几天没写时可能问你一个问题。", "毎晩、カレンダーから短い日記を書いて提案します（保存も削除も自由）。数日書いていないときは質問を1つすることがあります。")}</li>
        <li>{c(`Entries you mark private are never sent to your AI provider. ${ASSISTANT_NAME} never changes what you wrote.`, `标为私密的日记永远不会发送给你的 AI 服务。${ASSISTANT_NAME} 不会修改你写的内容。`, `非公開にした日記は AI プロバイダーに送られません。${ASSISTANT_NAME} があなたの文章を変えることはありません。`)}</li>
      </ul>
      <div className={styles.companionActions}>
        <button type="button" className="om-button om-button-primary" disabled={busy} onClick={() => choose(true)}>{c("Turn on", "开启", "オンにする")}</button>
        <button type="button" className="om-button om-button-quiet" disabled={busy} onClick={() => choose(false)}>{c("Not now", "暂不", "今はしない")}</button>
        <span className={styles.muted}>{c("You can change this any time under Alba and privacy.", "随时可以在「Alba 与隐私」中更改。", "「Alba とプライバシー」でいつでも変更できます。")}</span>
      </div>
      {failed ? <p className={styles.error}>{c("Couldn't save. Try again.", "无法保存，请重试。", "保存できませんでした。もう一度お試しください。")}</p> : null}
    </section>
  );
}
function Question({ ctx, prompt, onDone }: { ctx: JournalCtx; prompt: { id: string; date: string; question: string }; onDone: () => void }) {
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const send = (value: string | null) => {
    setBusy(true);
    companionApi.answer(ctx.manifest.id, prompt.id, value).then(onDone).catch(() => { setFailed(true); setBusy(false); });
  };
  return (
    <section className={styles.companionCard} aria-labelledby={`question-${prompt.id}`}>
      <h2 id={`question-${prompt.id}`} className={styles.companionTitle}><MessageCircleQuestion size={16} aria-hidden="true" />{prompt.question}</h2>
      <textarea className={styles.answer} value={answer} rows={3} maxLength={4000} onChange={(e) => setAnswer(e.target.value)}
        aria-label={ctx.copy("Your answer", "你的回答", "あなたの答え")} placeholder={ctx.copy(`A line or two is plenty. ${ASSISTANT_NAME} uses it for tonight's entry.`, `一两句就好，${ASSISTANT_NAME} 会用在今晚的日记里。`, `1〜2行で十分です。${ASSISTANT_NAME} が今夜の日記に使います。`)} />
      <div className={styles.companionActions}>
        <button type="button" className="om-button om-button-primary" disabled={busy || !answer.trim()} onClick={() => send(answer)}>{ctx.copy("Answer", "回答", "答える")}</button>
        <button type="button" className="om-button om-button-quiet" disabled={busy} onClick={() => send(null)}>{ctx.copy("Skip", "跳过", "スキップ")}</button>
      </div>
      {failed ? <p className={styles.error}>{ctx.copy("Couldn't save. Try again.", "无法保存，请重试。", "保存できませんでした。もう一度お試しください。")}</p> : null}
    </section>
  );
}
/** Drafts already brought into view, so that rereading the page never moves it again. */
const brought = new Set<string>();
function Proposal({ ctx, block, entry, first, onDone }: { ctx: JournalCtx; block: Block<"companion">; entry: Block<"companion">["proposals"][number]; first: boolean; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // It arrives above the conversation that asked for it, where the browser would keep it scrolled out of sight.
    if (!entry.asked || brought.has(entry.id)) return;
    brought.add(entry.id);
    card.current?.scrollIntoView?.({ block: "nearest" });
  }, [entry.asked, entry.id]);
  const decide = (decision: "keep" | "discard" | "always") => {
    setBusy(true);
    companionApi.decide(ctx.manifest.id, entry.id, decision).then(onDone).catch(() => { setFailed(true); setBusy(false); });
  };
  return (
    <div ref={card} className={styles.proposal}>
      <p className={styles.subhead}><BookHeart size={14} aria-hidden="true" />{entry.recap === "week"
        ? ctx.copy(`${ASSISTANT_NAME} looked back on your week. Keep it?`, `${ASSISTANT_NAME} 回顾了你的这一周，要保留吗？`, `${ASSISTANT_NAME} が今週をふりかえりました。残しますか？`)
        : entry.recap === "year"
          ? ctx.copy(`${ASSISTANT_NAME} looked back on your year. Keep it?`, `${ASSISTANT_NAME} 回顾了你的这一年，要保留吗？`, `${ASSISTANT_NAME} が今年をふりかえりました。残しますか？`)
          : ctx.copy(`${ASSISTANT_NAME} wrote this for ${formatDay(entry.date, ctx.locale)}. Keep it?`, `${ASSISTANT_NAME} 为${formatDay(entry.date, ctx.locale)}写了这篇，要保留吗？`, `${ASSISTANT_NAME} が${formatDay(entry.date, ctx.locale)}の日記を書きました。残しますか？`)}</p>
      <EntryPage ctx={ctx} config={{ manifest: ctx.manifest, collection: block.collection, fields: block.fields }} date={entry.date} data={entry.data ?? {}} />
      <div className={styles.companionActions}>
        <button type="button" className="om-button om-button-primary" disabled={busy} onClick={() => decide("keep")}>{ctx.copy("Keep", "保留", "残す")}</button>
        <button type="button" className="om-button om-button-secondary" disabled={busy} onClick={() => decide("discard")}>{ctx.copy("Discard", "丢弃", "破棄")}</button>
        {first ? <button type="button" className="om-button om-button-quiet" disabled={busy} onClick={() => decide("always")}>{ctx.copy("Keep, and write these for me from now on", "保留，以后直接帮我写", "残して、今後は自動で書いてもらう")}</button> : null}
      </div>
      <p className={styles.muted}>{ctx.copy("Not kept within 3 days, it is deleted. Once kept, you can edit it like your own.", "3 天内未保留会被删除。保留后可以像自己的日记一样编辑。", "3日以内に残さなければ削除されます。残したあとは自分の日記と同じように編集できます。")}</p>
      {failed ? <p className={styles.error}>{ctx.copy("Couldn't save. Try again.", "无法保存，请重试。", "保存できませんでした。もう一度お試しください。")}</p> : null}
    </div>
  );
}
export function CompanionBlock({ block, ctx }: { block: Block<"companion">; ctx: JournalCtx }) {
  if (block.settings.learning === null && !block.proposals.length) return <FirstRun ctx={ctx} onDone={ctx.reload} />;
  if (!block.prompt && !block.proposals.length) return null;
  return (
    <div className={styles.companion}>
      {block.prompt ? <Question ctx={ctx} prompt={block.prompt} onDone={ctx.reload} /> : null}
      {block.proposals.map((entry, i) => <Proposal key={entry.id} ctx={ctx} block={block} entry={entry} first={i === 0 && !entry.asked && Boolean(block.settings.learning) && block.settings.mode === "propose"} onDone={ctx.reload} />)}
    </div>
  );
}
/* ---------- Settings ---------- */

function Toggle({ label, detail, checked, disabled, onChange }: { label: string; detail?: string; checked: boolean; disabled?: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className={styles.setting}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span><strong>{label}</strong>{detail ? <span className={styles.muted}>{detail}</span> : null}</span>
    </label>
  );
}
export function CompanionSettingsBlock({ block, ctx }: { block: Block<"companionSettings">; ctx: JournalCtx }) {
  const [settings, setSettings] = useState<CompanionSettings>(block.settings);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const c = ctx.copy;
  // Saves go out one at a time, in order, so a quick second change can't be overwritten by an
  // earlier reply. What the page shows is the last confirmed settings plus the changes still on
  // their way, so a failed save drops only its own change.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const pending = useRef<Partial<CompanionSettings>[]>([]);
  const confirmed = useRef<CompanionSettings>(block.settings);
  const shown = () => pending.current.reduce<CompanionSettings>((all, patch) => ({ ...all, ...patch }), confirmed.current);
  const save = (patch: Partial<CompanionSettings>) => {
    pending.current.push(patch);
    setSettings(shown());
    setStatus("saving");
    queue.current = queue.current.then(() => companionApi.settings(ctx.manifest.id, patch)).then((s) => {
      confirmed.current = s;
      pending.current = pending.current.filter((p) => p !== patch);
      setSettings(shown());
      if (!pending.current.length) setStatus("saved");
    }, () => {
      pending.current = pending.current.filter((p) => p !== patch);
      setSettings(shown());
      setStatus("failed");
    });
  };
  const on = settings.learning === true;
  if (!hasAssistant(ctx.manifest)) return (
    <section className={styles.section}>
      <h2 className={styles.dayTitle}>{c("Privacy", "隐私", "プライバシー")}</h2>
      <p className={styles.settingsNote}>{c("Your entries, photos and drawings are kept in Albarque's data folder. This edition has no assistant, so nothing you write is sent anywhere.",
        "日记、照片和手绘都保存在 Albarque 的数据文件夹里。这个版本没有助手，你写的内容不会发送到任何地方。",
        "日記・写真・絵は Albarque のデータフォルダーに保存されます。この版にアシスタントはなく、書いた内容がどこかに送られることはありません。")}</p>
      <p className={styles.settingsNote}><Link className={styles.link} href="/extensions?tab=installed">{c("Export or delete your diary", "导出或删除日记", "日記の書き出しと削除")}</Link></p>
    </section>
  );
  return (
    <section className={styles.section}>
      {ctx.manifest.permissions.includes("notifications") ? (
        <>
          <h2 className={styles.dayTitle}>{c("Daily reminder", "每日提醒", "毎日のリマインダー")}</h2>
          <div className={styles.settings}>
            <Toggle label={c("Remind me to write", "提醒我写日记", "日記を書くよう知らせる")}
              detail={c(`A notification at this time on days you haven't written yet. It never shows what you wrote, and works without ${ASSISTANT_NAME}.`, `在还没写日记的日子，到这个时间发一条通知。通知不会显示日记内容，不需要 ${ASSISTANT_NAME} 也能用。`, `まだ書いていない日に、この時刻に通知します。日記の内容は表示されず、${ASSISTANT_NAME} なしでも使えます。`)}
              checked={settings.reminder} onChange={(reminder) => save({ reminder })} />
            <label className={styles.setting}>
              <span><strong>{c("Reminder time", "提醒时间", "通知の時刻")}</strong></span>
              <input type="time" value={settings.reminderTime} disabled={!settings.reminder} onChange={(e) => { if (/^\d{2}:\d{2}$/.test(e.target.value)) save({ reminderTime: e.target.value }); }} className={styles.timeInput} />
            </label>
          </div>
        </>
      ) : null}
      <h2 className={styles.dayTitle}>{block.label}</h2>
      <div className={styles.settings}>
        <Toggle label={c(`Let ${ASSISTANT_NAME} read my diary in the background`, `允许 ${ASSISTANT_NAME} 在后台读我的日记`, `${ASSISTANT_NAME} がバックグラウンドで日記を読む`)}
          detail={c(`${ASSISTANT_NAME} reads non-private entries through your AI provider after you finish writing. Chat access is separate.`, `${ASSISTANT_NAME} 会在你写完后通过 AI 服务阅读非私密日记。聊天访问单独设置。`, `書き終えたあと、非公開でない日記を ${ASSISTANT_NAME} が AI プロバイダーで読みます。チャットは別に設定します。`)}
          checked={on} onChange={(learning) => save({ learning })} />
        {ctx.manifest.companion && <Toggle
          label={c("Search entries in chat", "在聊天中搜索日记", "チャットで日記を検索")}
          detail={c("Your AI provider can receive matching non-private text without photos. Turning this on includes new entries. Manage earlier entries in extension settings.",
            "AI 服务商可收到匹配的非私密文字，不包括照片。开启时仅包括新日记，可在扩展设置中选择包括较早的日记。",
            "一致する非公開でない文章が AI プロバイダーに送信されることがあります。写真は対象外です。オンにすると新しい日記が対象になります。過去の日記は拡張機能の設定で選べます。")}
          checked={!!settings.chatSearch} onChange={(chatSearch) => save({ chatSearch })} />}
        <Toggle label={c("New entries are private", "新日记默认私密", "新しい日記を非公開にする")}
          detail={c(`Each new entry starts private from ${ASSISTANT_NAME}; open the lock on one to share it.`, `每篇新日记默认不让 ${ASSISTANT_NAME} 读；在单篇上打开锁即可分享。`, `新しい日記は最初から ${ASSISTANT_NAME} に非公開。共有したい日記だけ鍵を外します。`)}
          checked={settings.defaultPrivate} disabled={!on} onChange={(defaultPrivate) => save({ defaultPrivate })} />
        <Toggle label={c(`${ASSISTANT_NAME} writes an entry each evening`, `${ASSISTANT_NAME} 每晚写一篇`, `${ASSISTANT_NAME} が毎晩日記を書く`)}
          detail={c("From your calendar and your answers, never from email. Days with nothing on are skipped.", "根据你的日历和回答，不使用邮件。没有安排的日子会跳过。", "カレンダーとあなたの答えから書きます。メールは使いません。予定のない日は書きません。")}
          checked={on && settings.albaEntries} disabled={!on} onChange={(albaEntries) => save({ albaEntries })} />
        <fieldset className={styles.settingGroup} disabled={!on || (!settings.albaEntries && !settings.recaps)}>
          <legend>{c(`${ASSISTANT_NAME}'s entries`, `${ASSISTANT_NAME} 的日记`, `${ASSISTANT_NAME} の日記`)}</legend>
          <label className={styles.setting}><input type="radio" name="companion-mode" checked={settings.mode === "propose"} onChange={() => save({ mode: "propose" })} />
            <span><strong>{c("Propose", "先提议", "提案")}</strong><span className={styles.muted}>{c("A card on Today to keep or discard. Gone after 3 days if you don't keep it.", "在「今天」显示卡片，由你保留或丢弃，3 天不保留就删除。", "「今日」にカードを表示。3日以内に残さなければ削除。")}</span></span></label>
          <label className={styles.setting}><input type="radio" name="companion-mode" checked={settings.mode === "auto"} onChange={() => save({ mode: "auto" })} />
            <span><strong>{c("Auto-write", "自动写入", "自動で書く")}</strong><span className={styles.muted}>{c("Goes straight into your diary, marked as Alba's. Delete any you don't want.", "直接写进日记并标注为 Alba 写的，不想要的可以删除。", "Alba の日記として直接保存。不要なものは削除できます。")}</span></span></label>
        </fieldset>
        <Toggle label={c("Weekly and yearly recaps", "每周和年度回顾", "毎週と毎年のふりかえり")}
          detail={c(`On Sunday evening and on 31 December, ${ASSISTANT_NAME} looks back over your entries (never private ones) with a few of your photos. Uses the same mode as above.`, `每周日晚上和 12 月 31 日，${ASSISTANT_NAME} 会用你的日记（不含私密日记）和几张照片写一段回顾，方式与上面相同。`, `日曜の夜と12月31日に、${ASSISTANT_NAME} が日記（非公開は除く）と写真数枚でふりかえりを書きます。方式は上と同じです。`)}
          checked={on && settings.recaps} disabled={!on} onChange={(recaps) => save({ recaps })} />
        {ctx.manifest.permissions.includes("maps") ? (
          <Toggle label={c("Look up places on OpenStreetMap", "在 OpenStreetMap 上查找地点", "OpenStreetMap で場所を検索")}
            detail={c("To pin places on the Map, their names (nothing else) are looked up on OpenStreetMap when you open it.", "为了在“地图”上标出地点，打开地图时会在 OpenStreetMap 上查找地名（只发送地名）。", "「地図」に場所を置くため、地図を開いたときに場所の名前（それだけ）を OpenStreetMap で検索します。")}
            checked={settings.placeLookups} onChange={(placeLookups) => save({ placeLookups })} />
        ) : null}
        <Toggle label={c("Ask me one question in the evening", "晚上问我一个问题", "夜に質問を1つする")}
          detail={c("Only after 3 days without writing, at most once a day, and not again the next day if you skip it.", "只在连续 3 天没写时问，每天最多一次；跳过后第二天不会再问。", "3日書いていないときだけ、1日1回まで。スキップした翌日は聞きません。")}
          checked={on && settings.prompts} disabled={!on} onChange={(prompts) => save({ prompts })} />
        <label className={styles.setting}>
          <span><strong>{c("Evening time", "晚间时间", "夜の時刻")}</strong><span className={styles.muted}>{c(`When ${ASSISTANT_NAME} asks its question. Its entry comes an hour later.`, `${ASSISTANT_NAME} 提问的时间，日记在一小时后写。`, `${ASSISTANT_NAME} が質問する時刻。日記はその1時間後です。`)}</span></span>
          <input type="time" value={settings.evening} disabled={!on} onChange={(e) => { if (/^\d{2}:\d{2}$/.test(e.target.value)) save({ evening: e.target.value }); }} className={styles.timeInput} />
        </label>
      </div>
      <p className={styles.muted} role="status" aria-live="polite">
        {status === "saving" ? c("Saving…", "保存中…", "保存中…") : status === "saved" ? c("Saved", "已保存", "保存しました") : status === "failed" ? <span className={styles.error}>{c("Couldn't save. Try again.", "无法保存，请重试。", "保存できませんでした。もう一度お試しください。")}</span> : null}
      </p>
      {block.error && on ? <p className={styles.error}>{c(`${ASSISTANT_NAME} couldn't read your diary last time. Check your AI provider in Settings.`, `${ASSISTANT_NAME} 上次未能读取日记，请在设置中检查 AI 服务。`, `${ASSISTANT_NAME} は前回日記を読めませんでした。設定で AI プロバイダーを確認してください。`)}</p> : null}
      <p className={`${styles.muted} ${styles.settingsNote}`}>{c("Calendar events, new contacts and memories always wait for your approval. Known people and places are linked as chips you can remove. Deleting an entry removes its chips, and can also remove what was learned from it.", "日历事件、新联系人和记忆始终需要你批准。已知的人和地点会以可移除的标签关联。删除日记会移除其标签，也可以一并删除从中学到的内容。", "カレンダーの予定、新しい連絡先、メモリーは常にあなたの承認待ちです。知っている人や場所は外せるチップとしてリンクされます。日記を削除するとチップも消え、そこから覚えたことも削除できます。")}</p>
    </section>
  );
}

"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useEffect, useState } from "react";
import { useLocale } from "next-intl";
import { useProductTransport } from "@/lib/product-transport/context";
import { localizedCopy } from "@/lib/preferences";
/** Settings: the newsletter senders whose mail is read with AI instead of by rules alone. */
export function ReadWithAiSenders() {
  const { email } = useProductTransport();
  const locale = useLocale();
  const lc = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  const [senders, setSenders] = useState<string[]>();
  const [failed, setFailed] = useState(false);
  const [stopFailed, setStopFailed] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const list = email.readWithAiSenders, stop = email.stopReadingSenderWithAi;
  if (useInputsChanged(list, attempt)) { setFailed(false); }
  useEffect(() => {
    if (!list) return;
    let live = true;
    list("error").then(found => { if (live) setSenders(found); }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [list, attempt]);
  if (!list || !stop) return null;
  return <section className="om-card" aria-labelledby="read-with-ai-senders-title" style={{ marginTop: "var(--space-4)" }}>
    <h3 id="read-with-ai-senders-title" className="om-section-title">{lc("Newsletters read with AI", "由 AI 阅读的订阅邮件", "AI で読むニュースレター")}</h3>
    <p className="om-hint">{lc(
      "Newsletters and other bulk mail are sorted by rules, without AI. Mail from these senders is read with AI like mail from a person. To add one, open one of their emails and choose \"Read mail from … with AI\".",
      "订阅邮件等群发邮件按规则分类，不经 AI。下列发件人的邮件会像个人邮件一样由 AI 阅读。要添加发件人，打开他们的一封邮件，选择“用 AI 阅读……的邮件”。",
      "ニュースレターなどの一斉送信メールは AI を使わずルールで仕分けられます。ここにある送信元のメールは、個人からのメールと同じように AI が読みます。追加するには、その送信元のメールを開いて「… のメールを AI で読む」を選んでください。",
    )}</p>
    {failed && !senders ? <p role="alert">{lc("Couldn't load this list. ", "无法加载此列表。", "一覧を読み込めませんでした。")}
      <button type="button" className="om-button om-button-secondary" onClick={() => setAttempt(value => value + 1)}>{lc("Try again", "重试", "再試行")}</button></p>
      : !senders ? <p role="status" className="om-hint">{lc("Loading…", "加载中…", "読み込み中…")}</p>
      : !senders.length ? <p className="om-hint">{lc("No senders yet.", "还没有发件人。", "送信元はまだありません。")}</p>
      : <ul role="list" className="om-list">
        {senders.map(sender => <li key={sender} className="om-object-row">
          <span className="om-object-row-body">{sender}</span>
          <button type="button" className="om-button om-button-secondary" disabled={busy === sender} onClick={async () => {
            setBusy(sender);
            setStopFailed(undefined);
            try { await stop(sender, "error"); setSenders(current => current?.filter(item => item !== sender)); }
            catch { setStopFailed(sender); }
            finally { setBusy(undefined); }
          }}>{lc("Stop", "停止", "やめる")}</button>
          {stopFailed === sender ? <span role="alert">{lc("That didn't work. Try again.", "操作失败，请重试。", "うまくいきませんでした。もう一度お試しください。")}</span> : null}
        </li>)}
      </ul>}
  </section>;
}

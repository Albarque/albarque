"use client";
import Image from "next/image";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { lookBack } from "@/lib/extensions/journal";
import type { Block, JournalCtx } from "./context";
import { configOf } from "./context";
import { DayPages, dayName, DaySteps, focusNext, LoadedDay, useDay } from "./Day";
import { ExtensionAgent } from "../ExtensionAgent";
import { useGuideOpen } from "../walkthrough/open";
import { formatDay, journalApi, localToday, markOptions } from "./journal-client";
import { useRemovals } from "./removals";
import styles from "./journal.module.css";

/** The memory that had the keyboard when the view was drawn anew. */
let left: string | undefined;
/** Whether to put the caret on the page: not on a touch screen, and never away from something already in use. */
function mayFocus() {
  if (typeof window === "undefined" || !window.matchMedia?.("(pointer: fine)").matches) return false;
  const active = document.activeElement;
  // The guide opens this page from its own card, and the next step is on that card. A memory keeps the keyboard when the view is drawn anew.
  return !active || active === document.body || (active.tagName === "BUTTON" && !active.matches(":focus-visible") && !active.closest('[role="dialog"], [data-memory]'));
}
/** Today's page, ready to write on, with the days before it one step away. */
export function ComposerBlock({ block, ctx }: { block: Block<"composer">; ctx: JournalCtx }) {
  const { copy, locale } = ctx;
  const config = configOf(ctx, block);
  const [date, setDate] = useState(block.date);
  // Once another day has been open, today is read again too, so nothing written since is missing.
  const [reread, setReread] = useState(false);
  const [write, setWrite] = useState(false);
  const [focus] = useState(mayFocus);
  // An empty page folds away beside a conversation. Once a day has writing it stays, also after a deletion, for Undo.
  const [filled, setFilled] = useState<string>();
  const onFilled = useCallback(() => setFilled(date), [date]);
  const go = useCallback((next: string) => { setDate(next); setReread(true); setWrite(false); }, []);

  // Left open past midnight, the page says so rather than filing new words under yesterday.
  const [opened] = useState(() => localToday());
  const [now, setNow] = useState(opened);
  useEffect(() => {
    const check = () => setNow(localToday());
    const timer = setInterval(check, 30_000);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => { clearInterval(timer); window.removeEventListener("focus", check); document.removeEventListener("visibilitychange", check); };
  }, []);
  const today = now === opened ? block.date : now;
  const title = useRef<HTMLHeadingElement>(null);
  const goToday = () => { go(today); focusNext(() => title.current); };
  const props = { ctx, config, date, onGo: go, onFilled };
  const first = date === block.date && !reread;
  const guided = useGuideOpen();
  const page = guided || write || filled === date || (first && block.entries.length > 0);
  return (
    <section className={styles.today} data-tour="diary-write">
      <header className={styles.dayHead}>
        <h2 ref={title} tabIndex={-1} className={styles.dayTitle} aria-live="polite">{dayName(date, locale)}</h2>
        <DaySteps ctx={ctx} date={date} last={today} onGo={go} />
        {date !== today ? <button type="button" className={styles.link} onClick={goToday}>{now !== opened && date === block.date ? copy(`It's ${formatDay(today, locale, { weekday: "long" })} now. Go to today`, `已经是${formatDay(today, locale, { weekday: "long" })}了，前往今天`, `${formatDay(today, locale, { weekday: "long" })}になりました。今日を開く`) : copy("Today", "今天", "今日")}</button>
          : block.missed && !reread ? <button type="button" className={styles.link} onClick={() => { go(block.missed!); setWrite(true); }}>{copy("Add yesterday", "补写昨天", "昨日の分を書く")}</button> : null}
      </header>
      <ExtensionAgent manifest={ctx.manifest} locale={locale} copy={copy} day={date === today ? undefined : date} place={page ? "beside" : "lead"} reload={ctx.reload}>
        {first ? <DayPages key="first" {...props} entries={block.entries} companion={block.companion} start="write" autoFocus={focus} />
          : <LoadedDay key={date} {...props} start={date === today ? "write" : "read"} autoFocus={write} />}
      </ExtensionAgent>
    </section>
  );
}
const memoryInUse = () => document.activeElement?.closest<HTMLElement>("[data-memory]")?.dataset.memory;
/** Entries from this day a month ago, six months ago and in earlier years. Hidden when there are none. */
export function OnThisDayBlock({ block, ctx }: { block: Block<"onthisday">; ctx: JournalCtx }) {
  const { copy, locale } = ctx;
  const config = configOf(ctx, block);
  const list = useRef<HTMLUListElement>(null);
  // The view is read again around today's page, which stays as it is, with whatever is going on there. Someone
  // who has gone on to that, to write, draw or speak, sees the change to a memory later. Closing a day leaves
  // the keyboard on the memory it was opened from.
  const { open, dialog } = useDay(ctx, config, { address: false, onChanged: () => {
    if (memoryInUse()) ctx.reload(true);
  } });
  useLayoutEffect(() => {
    if (left && document.activeElement === document.body) list.current?.querySelector<HTMLElement>(`[data-memory="${left}"]`)?.focus({ preventScroll: true });
    left = undefined;
    return () => { left = memoryInUse(); };
  }, []);
  const marks = markOptions(config, locale);
  const { hidden } = useRemovals();
  const entries = block.entries.filter((e) => !hidden.has(e.id));
  // The sheet stays where it is when the last memory is deleted in it.
  return <>{entries.length ? (
    <section className={styles.memories}>
      <h3 className={styles.subhead}>{block.label}</h3>
      <ul ref={list}>
        {entries.map((e) => {
          const back = lookBack(block.date, e.date) ?? "";
          const years = Number(back.slice(0, -1));
          const ago = back === "1m" ? copy("A month ago", "一个月前", "1か月前") : back === "6m" ? copy("6 months ago", "半年前", "半年前")
            : copy(years === 1 ? "1 year ago" : `${years} years ago`, `${years} 年前`, `${years}年前`);
          const mark = marks.find((m) => m.key === e.mark);
          return (
            <li key={e.id}>
              <button type="button" className={styles.memory} data-memory={e.id} onClick={() => open(e.date)}>
                {e.media[0] ? <Image unoptimized width={72} height={72} src={journalApi.mediaSrc(config.manifest.id, e.media[0])} alt="" loading="lazy" /> : null}
                <span className={styles.memoryText}>
                  <strong>{ago}{mark ? <span role="img" aria-label={mark.label}> {mark.icon}</span> : null}</strong>
                  <span>{e.excerpt || formatDay(e.date, locale, { year: "numeric", month: "long", day: "numeric" })}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  ) : null}{dialog}</>;
}

"use client";
import { useEffect, useEffectEvent, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { Compass, X } from "lucide-react";
import { copyFor, text } from "../copy";
import { guideOpened } from "./open";
import { NARROW, placeCard, visiblePart } from "./placement";
import { markGuideSeen, type Walkthrough } from "./use-walkthrough";
import styles from "./walkthrough.module.css";

/** Replays the guide from the page header. Nothing without a guide. */
export function WalkthroughButton({ tour, locale }: { tour: Walkthrough; locale: string }) {
  if (!tour.guide) return null;
  const copy = copyFor(locale);
  const label = copy("Guide", "使用引导", "ガイド");
  return (
    <button id={tour.buttonId} type="button" className="om-button om-button-quiet" aria-label={label} title={copy("Show me around", "带我看看", "使い方を見る")} onClick={tour.start}>
      <Compass size={14} aria-hidden="true" /><span className={styles.wide}>{label}</span>
    </button>
  );
}

/** Offers the guide on the first visit only. Leaving it alone counts as an answer; the header button stays. */
export function WalkthroughOffer({ tour, locale }: { tour: Walkthrough; locale: string }) {
  return tour.guide && tour.seenKey && tour.offered ? <Offer tour={tour} locale={locale} seenKey={tour.seenKey} line={text(tour.guide.offer, locale)} /> : null;
}

function Offer({ tour, locale, seenKey, line }: { tour: Walkthrough; locale: string; seenKey: string; line: string }) {
  const copy = copyFor(locale);
  useEffect(() => markGuideSeen(seenKey), [seenKey]);
  return (
    <aside className={styles.offer} aria-label={copy("Guide", "使用引导", "ガイド")}>
      <Compass size={18} aria-hidden="true" />
      <p>{line}</p>
      <span>
        <button type="button" className="om-button om-button-secondary" onClick={tour.start}>{copy("Show me around", "带我看看", "使い方を見る")}</button>
        <button type="button" className="om-button om-button-quiet" onClick={tour.decline}>{copy("Not now", "暂不", "あとで")}</button>
      </span>
    </aside>
  );
}

type PlayerProps = { tour: Walkthrough; locale: string; view: string | undefined; selectView: (view: string) => void };

/** The step on screen. The page underneath stays fully usable. */
export function WalkthroughPlayer(props: PlayerProps) {
  const { guide, step } = props.tour;
  return guide && step !== null && guide.steps[step] ? createPortal(<Player {...props} guide={guide} index={step} />, document.body) : null;
}

const target = (selector: string | undefined) => selector
  ? [...document.querySelectorAll<HTMLElement>(selector)].find((element) => element.getClientRects().length > 0) ?? null : null;
const typing = (element: EventTarget | null) => element instanceof HTMLElement && (element.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName));

function Player({ tour, locale, view, selectView, guide, index }: PlayerProps & { guide: NonNullable<Walkthrough["guide"]>; index: number }) {
  useEffect(() => guideOpened(), []);
  const copy = copyFor(locale);
  const step = guide.steps[index];
  const last = index === guide.steps.length - 1;
  const card = useRef<HTMLElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const id = useId();

  const openView = useEffectEvent((wanted: string | undefined) => { if (wanted && wanted !== view) selectView(wanted); });
  // Only when the step changes: someone who opens another view during the guide stays there.
  useEffect(() => openView(step.view), [step.id, step.view]);

  useEffect(() => {
    // The first focus says the guide opened. Later steps keep the focus on Next, so Enter walks through them.
    next.current?.focus({ preventScroll: true });
  }, []);

  // Follow the element while the page scrolls, resizes, loads or redraws its blocks.
  useEffect(() => {
    let frame = 0, brought = false;
    const place = () => {
      frame = 0;
      if (!card.current || !ring.current) return;
      const screen = { width: window.innerWidth, height: window.innerHeight };
      const element = target(step.anchor);
      if (element && !brought) {
        brought = true;
        const tall = element.getBoundingClientRect().height > screen.height / 2;
        const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
        element.scrollIntoView?.({ block: tall || screen.width < NARROW ? "start" : "center", behavior: calm ? "auto" : "smooth" });
      }
      const area = element?.closest(".om-main-scroll")?.getBoundingClientRect() ?? { top: 0, left: 0, ...screen };
      const box = element ? visiblePart(element.getBoundingClientRect(), area) : null;
      const spot = placeCard(box, card.current.getBoundingClientRect(), screen);
      card.current.style.top = `${spot.top}px`;
      card.current.style.left = `${spot.left}px`;
      ring.current.hidden = !box;
      if (box) Object.assign(ring.current.style, { top: `${box.top}px`, left: `${box.left}px`, width: `${box.width}px`, height: `${box.height}px` });
    };
    const later = () => { frame ||= window.requestAnimationFrame(place); };
    place();
    window.addEventListener("resize", later);
    window.addEventListener("scroll", later, true);
    const watch = new MutationObserver(later);
    watch.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["open", "hidden"] });
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", later);
      window.removeEventListener("scroll", later, true);
      watch.disconnect();
    };
  }, [step.id, step.anchor, locale]);

  const { show, close: closeTour, buttonId } = tour;
  const close = () => { closeTour(); document.getElementById(buttonId)?.focus({ preventScroll: true }); };
  const back = () => { if (index === 1) next.current?.focus({ preventScroll: true }); show(index - 1); };
  const onEscape = useEffectEvent((event: KeyboardEvent) => {
    // Escape belongs to an open dialog or the field being typed in first.
    if (event.key !== "Escape" || event.defaultPrevented || typing(event.target) || document.querySelector('[aria-modal="true"]')) return;
    close();
  });
  useEffect(() => {
    const listen = (event: KeyboardEvent) => onEscape(event);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);

  return (
    <>
      <div ref={ring} className={styles.ring} aria-hidden="true" hidden />
      <section ref={card} className={styles.card} role="dialog" aria-modal="false" aria-labelledby={`${id}-title`} aria-describedby={`${id}-body`}>
        <div aria-live="polite" aria-atomic="true">
          <p className={styles.count}>{copy(`${index + 1} of ${guide.steps.length}`, `第 ${index + 1} 步，共 ${guide.steps.length} 步`, `${index + 1} / ${guide.steps.length}`)}</p>
          <h2 id={`${id}-title`}>{text(step.title, locale)}</h2>
          <p id={`${id}-body`}>{text(step.body, locale)}</p>
        </div>
        <div className={styles.actions}>
          {index > 0 ? <button type="button" className="om-button om-button-quiet" onClick={back}>{copy("Back", "上一步", "戻る")}</button> : null}
          <button ref={next} type="button" className="om-button om-button-primary" onClick={() => last ? close() : show(index + 1)}>
            {last ? copy("Done", "完成", "完了") : copy("Next", "下一步", "次へ")}
          </button>
        </div>
        <button type="button" className={styles.close} onClick={close} aria-label={copy("Close guide", "关闭引导", "ガイドを閉じる")}><X size={16} aria-hidden="true" /></button>
      </section>
    </>
  );
}

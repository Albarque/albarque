"use client";
import { CalendarCheck, CalendarClock, Check, CircleDotDashed, FileText, Link2, ListTodo, Mail, MessageCircleQuestion, Pause, Play, Reply, ShieldCheck, UserRound } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
const STAGES = ["email", "organize", "ask", "approve"] as const;
export const TOUR_STEP_MS = 6000;
type Stage = (typeof STAGES)[number];
const STAGE_ICONS = {
  email: Mail,
  organize: Link2,
  ask: MessageCircleQuestion,
  approve: ShieldCheck
} as const;
function usePrefersReducedMotion() {
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;

    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const updatePreference = () => setPrefersReducedMotion(media.matches);
    updatePreference();
    media.addEventListener("change", updatePreference);

    return () => media.removeEventListener("change", updatePreference);
  }, []);

  return prefersReducedMotion;
}
function StageEvidence({ stage }: { stage: Stage }) {
  const t = useTranslations("landing.desk");

  if (stage === "organize") {
    return (
      <div className="landing-tour-records">
        <div className="landing-tour-record"><UserRound aria-hidden size={15} strokeWidth={1.9} /><span><small>{t("records.person.label")}</small>{t("records.person.value")}</span></div>
        <div className="landing-tour-record"><FileText aria-hidden size={15} strokeWidth={1.9} /><span><small>{t("records.work.label")}</small>{t("records.work.value")}</span></div>
        <div className="landing-tour-record"><CalendarClock aria-hidden size={15} strokeWidth={1.9} /><span><small>{t("records.calendar.label")}</small>{t("records.calendar.value")}</span></div>
      </div>
    );
  }

  if (stage === "ask") {
    return (
      <div className="landing-tour-manager">
        <span className="landing-tour-manager-label">{t("manager.label")}</span>
        <p className="landing-tour-manager-question">{t("manager.question")}</p>
        <p className="landing-tour-manager-answer">{t("manager.answer")}</p>
      </div>
    );
  }

  if (stage === "approve") {
    const actions = [{ key: "reply", icon: Reply }, { key: "task", icon: ListTodo }, { key: "calendar", icon: CalendarCheck }] as const;
    return (
      <ul className="landing-tour-actions">
        {actions.map(({ key, icon: Icon }) => <li key={key}><Icon aria-hidden size={14} strokeWidth={2} />{t("actions." + key)}</li>)}
      </ul>
    );
  }

  return (
    <div className="landing-tour-source">
      <p className="landing-tour-source-subject">{t("subject")}</p>
      <p>{t("preview")}</p>
    </div>
  );
}
/**
 * "How it works" tour: one fictional email moves through four stages in a
 * light app frame. It advances on its own only while visible, stops for good
 * once the visitor picks a step, and never runs under reduced motion.
 */
export function LandingDeskDemo() {
  const t = useTranslations("landing.desk");
  const prefersReducedMotion = usePrefersReducedMotion();
  const [stage, setStage] = useState<Stage>("email");
  const [isVisible, setIsVisible] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [isHeld, setIsHeld] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const baseId = useId();
  const isPlaying = !prefersReducedMotion && !isPaused && !isHeld && isVisible;

  useEffect(() => {
    const element = rootRef.current;
    if (!element || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (entry) setIsVisible(entry.isIntersecting);
    }, { threshold: 0.35 });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setTimeout(() => {
      setStage((current) => STAGES[(STAGES.indexOf(current) + 1) % STAGES.length]);
    }, TOUR_STEP_MS);
    return () => window.clearTimeout(timer);
  }, [isPlaying, stage]);

  const choose = useCallback((next: Stage, focus = false) => {
    setStage(next);
    setIsPaused(true);
    if (focus) tabRefs.current[STAGES.indexOf(next)]?.focus();
  }, []);

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const index = STAGES.indexOf(stage);
    const moves: Record<string, number> = { ArrowRight: index + 1, ArrowDown: index + 1, ArrowLeft: index - 1, ArrowUp: index - 1, Home: 0, End: STAGES.length - 1 };
    if (!(event.key in moves)) return;
    event.preventDefault();
    choose(STAGES[(moves[event.key] + STAGES.length) % STAGES.length], true);
  };

  const Icon = STAGE_ICONS[stage];
  const panelId = `${baseId}-panel`;

  return (
    <div
      className="landing-tour"
      ref={rootRef}
      data-playing={isPlaying ? "true" : "false"}
      onPointerEnter={() => setIsHeld(true)}
      onPointerLeave={() => setIsHeld(false)}
      onFocus={() => setIsHeld(true)}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsHeld(false); }}
    >
      <div className="landing-tour-steps">
        <div className="landing-tour-tablist" role="tablist" aria-label={t("stageLabel")} aria-orientation="vertical">
          {STAGES.map((item, index) => {
            const selected = item === stage;
            const StepIcon = STAGE_ICONS[item];
            return (
              <button
                key={item}
                ref={(element) => { tabRefs.current[index] = element; }}
                id={`${baseId}-tab-${item}`}
                className="landing-tour-tab"
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={panelId}
                tabIndex={selected ? 0 : -1}
                onClick={() => choose(item)}
                onKeyDown={onTabKeyDown}
              >
                <span className="landing-tour-tab-index" aria-hidden>{String(index + 1).padStart(2, "0")}</span>
                <span className="landing-tour-tab-text">
                  <span className="landing-tour-tab-label"><StepIcon aria-hidden size={15} strokeWidth={2} />{t(`stages.${item}.label`)}</span>
                  <span className="landing-tour-tab-title">{t(`stages.${item}.title`)}</span>
                </span>
                {selected && isPlaying ? <span className="landing-tour-progress" aria-hidden style={{ animationDuration: `${TOUR_STEP_MS}ms` }} key={stage} /> : null}
              </button>
            );
          })}
        </div>
        {prefersReducedMotion ? null : (
          <button className="landing-tour-toggle" type="button" onClick={() => setIsPaused((value) => !value)} aria-pressed={!isPaused}>
            {isPaused ? <Play aria-hidden size={14} strokeWidth={2.2} /> : <Pause aria-hidden size={14} strokeWidth={2.2} />}
            {isPaused ? t("tour.play") : t("tour.pause")}
          </button>
        )}
      </div>

      <div className="landing-tour-frame" role="tabpanel" id={panelId} aria-labelledby={`${baseId}-tab-${stage}`} data-stage={stage}>
        <div className="landing-tour-chrome" aria-hidden>
          <span className="landing-tour-dots"><i /><i /><i /></span>
          <span>{t("inbox")}</span>
          <span>{t("today")}</span>
        </div>
        <div className="landing-tour-body">
          <div className="landing-tour-list" aria-hidden>
            <div className="landing-tour-message is-active" data-testid="landing-desk-source-message">
              <span className="landing-tour-avatar">MC</span>
              <span className="landing-tour-message-text"><b>{t("from")}</b><span>{t("subject")}</span></span>
            </div>
            <div className="landing-tour-message is-placeholder"><span className="landing-tour-avatar" /><span className="landing-tour-lines"><i /><i /></span></div>
            <div className="landing-tour-message is-placeholder"><span className="landing-tour-avatar" /><span className="landing-tour-lines"><i /><i /></span></div>
          </div>
          <div className="landing-tour-panel" key={stage}>
            <p className="landing-tour-status"><span className="landing-tour-status-icon"><Icon aria-hidden size={16} strokeWidth={2} /></span>{t(`stages.${stage}.status`)}</p>
            <h3>{t(`stages.${stage}.title`)}</h3>
            <p className="landing-tour-panel-body">{t(`stages.${stage}.body`)}</p>
            <StageEvidence stage={stage} />
            <p className="landing-tour-decision">{stage === "approve" ? <Check aria-hidden size={16} strokeWidth={2.5} /> : null}<span>{t(`stages.${stage}.decision`)}</span></p>
          </div>
        </div>
        <p className="landing-tour-footer" data-testid="landing-desk-fiction"><CircleDotDashed aria-hidden size={14} />{t("fiction")}</p>
      </div>
    </div>
  );
}

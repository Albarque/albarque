"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Check, ChevronRight, Minus } from "lucide-react";
import { AlbatrossIcon } from "@/components/primitives/AlbatrossIcon";
import styles from "./setup.module.css";

export type SetupStep = { id: string; label: string; short?: string };
export type SetupNext = {
  label: string;
  onClick?: () => void;
  /** Leaves for a provider's sign-in page. `onClick` runs first. */
  href?: string;
  disabled?: boolean;
  /** A way past the page that isn't its main purpose, such as "Skip for now". */
  quiet?: boolean;
};

/** The line at the top: where you are, where you have been, and the way out. */
export function SetupTop({ steps, index, reached, onStep, onSkip, busy }: {
  steps: SetupStep[]; index: number; reached: number; onStep: (id: string) => void; onSkip?: () => void; busy?: boolean;
}) {
  const t = useTranslations("setup");
  const at = Math.min(index, steps.length - 1);
  return <header className={styles.top}>
    <div className={styles.brand}><AlbatrossIcon size={26} />Albarque</div>
    {steps.length > 1 && <ol className={styles.path} aria-label={t("progress")}
      style={{ "--steps": steps.length, "--at": `${((at + 0.5) / steps.length) * 100}%` } as React.CSSProperties}>
      {steps.map((step, i) => <li key={step.id}>
        <button type="button" className={i < index ? styles.done : undefined} aria-current={i === index ? "step" : undefined} data-here={i === at || undefined}
          disabled={busy || i > reached} onClick={() => onStep(step.id)}>
          {step.short ? <><span className={styles.long}>{step.label}</span><span className={styles.short}>{step.short}</span></> : step.label}
        </button>
      </li>)}
      <svg className={styles.glider} viewBox="0 0 34 18" aria-hidden="true">
        <path fill="currentColor" d="M0 9C6 3.500 12 3 17 7.500 22 3 28 3.500 34 9c-5.500-2.500-10.500-2-14 1.500-1.500 1.500-4.500 1.500-6 0C10.500 7 5.500 6.500 0 9z" />
      </svg>
    </ol>}
    {onSkip && <button type="button" className={`${styles.button} ${styles.quiet} ${styles.small} ${styles.skip}`} disabled={busy} onClick={onSkip}>{t("skip")}</button>}
  </header>;
}

/** False once someone has left the page. Work it started may still finish, but must not move them. */
export function useStillHere() {
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  return here;
}

/** One question, an example of what it changes, and one main button. */
export function SetupPage({ title, lead, scene, back, next, hint, extra, error, status, children }: {
  title: string;
  lead?: ReactNode;
  scene: ReactNode;
  back?: () => void;
  next: SetupNext;
  hint?: string;
  /** A second button beside the main one. */
  extra?: ReactNode;
  error?: string;
  status?: string;
  children?: ReactNode;
}) {
  const t = useTranslations("setup");
  const page = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // A new page is announced by its heading, unless one of its fields asked for the cursor.
  useEffect(() => {
    if (!page.current?.contains(document.activeElement)) heading.current?.focus({ preventScroll: true });
  }, []);
  // On a small screen the button that was pressed can sit over the message about it.
  const problem = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (error) problem.current?.scrollIntoView?.({ block: "nearest" }); }, [error]);
  const look = `${styles.button} ${styles.next} ${next.quiet ? "" : styles.main}`;
  return <form ref={page} className={styles.page} onSubmit={event => { event.preventDefault(); if (!next.disabled) next.onClick?.(); }}>
    <div className={styles.stage}>
      <section className={styles.question}>
        <div className={styles.inner}>
          <h1 ref={heading} tabIndex={-1}>{title}</h1>
          {lead && <p className={styles.lead}>{lead}</p>}
          {children}
          {status && <p className={styles.muted} role="status">{status}</p>}
          {error && <p ref={problem} className={styles.error} role="alert">{error}</p>}
        </div>
      </section>
      <aside className={styles.scene} aria-label={t("example")}>
        <svg viewBox="0 0 600 800" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
          <g className={styles.drift}><g transform="translate(-6 92)">
            <path fill="var(--bird)" d="M330 118c46-26 88-24 118-3 30-25 74-31 126-12-48-5-84 4-108 24-6 8-24 10-34 3-22-16-56-21-102-12z" />
            <path fill="var(--sea)" d="M330 118c20-11 40-17 58-18-14 6-26 11-34 15zM574 103c-20-7-39-10-56-9 12 4 23 7 32 9z" />
          </g></g>
          <path fill="var(--sea-far)" d="M0 610c90-26 170-22 270 2s210 20 330-14v202H0z" />
          <path fill="var(--sea)" d="M0 668c110 22 190 10 290-12s210-14 310 14v130H0z" />
          <path fill="var(--sea-near)" d="M0 738c90-18 190-14 300 6s210 10 300-10v66H0z" />
        </svg>
        <div className={styles.cards}>{scene}</div>
      </aside>
    </div>
    <footer className={styles.foot}>
      {back && <button type="button" className={styles.button} onClick={back}>{t("back")}</button>}
      <span className={styles.hint}>{hint}</span>
      {extra}
      {next.href && !next.disabled ? <a className={look} href={next.href} onClick={next.onClick}>{next.label}</a>
        : <button type="submit" className={look} disabled={next.disabled}>{next.label}</button>}
    </footer>
  </form>;
}

/** A radio button drawn as a card. */
export function Choice({ name, checked, onChange, title, badge, detail, icon, aside, tile = false }: {
  name: string; checked: boolean; onChange: () => void; title: string; badge?: string; detail?: string; icon?: ReactNode; aside?: string; tile?: boolean;
}) {
  return <label className={tile ? `${styles.choice} ${styles.tile}` : styles.choice}>
    <input type="radio" name={name} checked={checked} onChange={onChange} aria-label={title} />
    {icon}
    {tile ? <span>{title}</span> : <span><strong>{title} {badge && <em>{badge}</em>}</strong>{detail && <small>{detail}</small>}</span>}
    {aside && <span className={styles.muted}>{aside}</span>}
    {!tile && <span className={styles.tick}><Check size={14} strokeWidth={3} aria-hidden /></span>}
  </label>;
}

/** Something most people can leave alone. */
export function Fold({ title, value, open, children }: { title: string; value?: string; open?: boolean; children: ReactNode }) {
  // The browser can't point at a field it can't show, so pressing the main button would seem to do nothing.
  return <details className={styles.fold} open={open} onInvalidCapture={event => { event.currentTarget.open = true; }}>
    <summary><ChevronRight size={17} aria-hidden />{title}{value && <small>{value}</small>}</summary>
    <div className={styles.folded}>{children}</div>
  </details>;
}

export function Switch({ title, hint, checked, disabled, onChange }: {
  title: string; hint?: string; checked: boolean; disabled?: boolean; onChange: (on: boolean) => void;
}) {
  return <label className={styles.switch}><strong>{title}</strong>{hint && <small>{hint}</small>}
    <input type="checkbox" role="switch" aria-label={title} checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)} /></label>;
}

/** A line of a list in the example: on, or not yet. */
export function Item({ off, children }: { off?: boolean; children: ReactNode }) {
  return <li data-off={off || undefined}>{off ? <Minus size={17} aria-hidden /> : <Check size={17} aria-hidden />}<span>{children}</span></li>;
}

export function Card({ title, children }: { title: string; children: ReactNode }) {
  return <div className={styles.card}><h2>{title}</h2>{children}</div>;
}

/** The morning a connected mailbox leads to. `sorted` adds what AI marks. */
export function MailExample({ sorted }: { sorted: boolean }) {
  const t = useTranslations("setup.sample");
  return <><Card title={t("today")}><ul className={styles.mail}>{(["room", "invoice", "reading"] as const).map(key => <li key={key}>
    <strong>{t(`${key}.title`)}</strong>{sorted && key !== "reading" ? <em>{t(`${key}.mark`)}</em> : <i />}<span>{t(`${key}.from`)}</span>
  </li>)}</ul></Card><Example /></>;
}

export function Example() {
  const t = useTranslations("setup");
  return <span className={styles.example}>{t("example")}</span>;
}

"use client";
import { useEffect, useRef } from "react";
import { CircleAlert, CircleCheck, X } from "lucide-react";
import type { Actions, Done, Failure, Place } from "./use-nutrition";
import { formats, type Screen } from "./fields";
import styles from "./nutrition.module.css";
type Props = { screen: Screen; done: Done | null; failures: Failure[]; className: string; prefix?: (scope: string) => string; close?: () => void };
/**
 * What just happened, with its Undo or Try again. The region is always on the page, empty or not,
 * because screen readers only announce changes to a region they already know.
 */
function Messages({ screen: { copy, actions }, done, failures, className, prefix = () => "", close }: Props) {
  const line = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  const seen = useRef(done?.n);
  // The row someone deleted, or the Undo they pressed, is gone by now. Keep the keyboard where they were,
  // unless they have gone on to something else. A message that was here before says nothing new.
  useEffect(() => {
    if (!done || seen.current === done.n) return;
    seen.current = done.n;
    const wanted = done.from !== undefined || pressed.current, at = document.activeElement;
    pressed.current = false;
    if (wanted && (!at || at === document.body || at === done.from)) (line.current?.querySelector<HTMLElement>("[data-undo]") ?? line.current)?.focus({ preventScroll: true });
  }, [done]);
  const again = (failure: Failure) => {
    pressed.current = true;
    // While its form is open, trying again sends what the form shows now.
    const form = failure.form ? document.querySelector<HTMLFormElement>(`form[data-form="${failure.form}"]`) : null;
    if (form) form.requestSubmit(); else failure.again?.(actions.scope);
  };
  return (
    <div ref={line} className={className} role="status" aria-atomic="false" tabIndex={-1}>
      {failures.map((failure) => (
        <div key={failure.id} className={styles.message} data-tone="error">
          <CircleAlert size={15} aria-hidden="true" /><span>{prefix(failure.scope)}{failure.text}</span>
          {failure.again ? <button type="button" data-once="" aria-disabled={actions.busy(failure.key) || undefined} onClick={() => again(failure)}>{copy("Try again", "重试", "再試行")}</button> : null}
          <button type="button" className={styles.dismiss} aria-label={copy("Dismiss", "关闭提示", "閉じる")} onClick={() => actions.dismiss(failure.id, Boolean(failure.form && document.querySelector(`form[data-form="${failure.form}"]`)))}><X size={14} aria-hidden="true" /></button>
        </div>
      ))}
      {done ? <div key={done.n} className={styles.message}>
        <CircleCheck size={15} aria-hidden="true" /><span>{prefix(done.scope)}{done.text}</span>
        {done.undo ? <button type="button" data-once="" data-undo="" onClick={() => { pressed.current = true; done.undo?.(actions.scope); }}>{copy("Undo", "撤销", "元に戻す")}</button> : null}
        {close ? <button type="button" className={styles.dismiss} aria-label={copy("Dismiss", "关闭提示", "閉じる")} onClick={close}><X size={14} aria-hidden="true" /></button> : null}
      </div> : null}
    </div>
  );
}
const here = (actions: Actions) => (x: { scope: string }) => x.scope === actions.scope;
/** The messages about one part of the screen, beside it. */
export function StatusLine({ screen, place }: { screen: Screen; place: Place }) {
  const { actions } = screen, { done } = actions;
  return <Messages screen={screen} className={styles.status} done={done?.place === place && here(actions)(done) ? done : null} failures={actions.failures.filter((f) => f.place === place && here(actions)(f))} />;
}
/** What failed on another day or tab, named with its day, so that leaving doesn't hide it. */
export function Elsewhere({ screen }: { screen: Screen }) {
  const { actions, copy, locale } = screen, { done } = actions;
  const f = formats(locale);
  return <Messages screen={screen} className={`${styles.status} ${styles.elsewhere}`} done={done && !here(actions)(done) && done.pressedIn === actions.scope ? done : null} failures={actions.failures.filter((x) => !here(actions)(x))} close={actions.clear}
    prefix={(scope) => (/^\d{4}-/.test(scope) ? `${f.day(scope)}${copy(": ", "：", "：")}` : "")} />;
}

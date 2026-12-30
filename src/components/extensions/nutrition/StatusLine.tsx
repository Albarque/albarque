"use client";
import { useEffect, useRef } from "react";
import { CircleAlert, CircleCheck } from "lucide-react";
import type { Actions, Place } from "./use-nutrition";
import styles from "./nutrition.module.css";
/**
 * What just happened, next to where it happened, with its Undo or Try again. It is always on the page,
 * empty or not, because screen readers only announce changes to a region they already know.
 */
export function StatusLine({ actions, place }: { actions: Actions; place: Place }) {
  const status = actions.status?.place === place ? actions.status : null;
  const line = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  // The row someone deleted, or the Undo they pressed, is gone by now. Keep the keyboard where they were.
  useEffect(() => {
    if (!status || !(status.focus || pressed.current)) return;
    pressed.current = false;
    (line.current?.querySelector("button") ?? line.current)?.focus({ preventScroll: true });
  }, [status]);
  return (
    <div ref={line} className={styles.status} role="status" tabIndex={-1} data-tone={status?.tone}>
      {status ? <>
        {status.tone === "error" ? <CircleAlert size={15} aria-hidden="true" /> : <CircleCheck size={15} aria-hidden="true" />}
        <span>{status.text}</span>
        {status.action ? <button type="button" onClick={() => { pressed.current = true; status.action?.run(); }}>{status.action.label}</button> : null}
      </> : null}
    </div>
  );
}

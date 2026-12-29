"use client";
import { CircleAlert, CircleCheck } from "lucide-react";
import type { Actions, Place } from "./use-nutrition";
import styles from "./nutrition.module.css";
/** What just happened, next to where it happened, with its Undo or Try again. */
export function StatusLine({ actions, place }: { actions: Actions; place: Place }) {
  const status = actions.status?.place === place ? actions.status : null;
  return (
    <div className={styles.status} role="status" data-tone={status?.tone}>
      {status ? <>
        {status.tone === "error" ? <CircleAlert size={15} aria-hidden="true" /> : <CircleCheck size={15} aria-hidden="true" />}
        <span>{status.text}</span>
        {status.action ? <button type="button" onClick={status.action.run}>{status.action.label}</button> : null}
      </> : null}
    </div>
  );
}

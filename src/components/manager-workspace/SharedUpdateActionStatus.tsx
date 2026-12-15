"use client";
import styles from "./SharedUpdateActionStatus.module.css";
import { useLocale } from "next-intl";
import { sharedActionLabel, type SharedUpdateAction } from "@/lib/shared-update-actions";
export function SharedUpdateActionStatus({actions}:{actions:SharedUpdateAction[]}) {
 const locale=useLocale();
 const labels=[...new Set(actions.map(action=>sharedActionLabel(action,locale)))];
 return labels.length?<span className={styles.status} aria-live="polite">{labels.join(" · ")}</span>:null;
}

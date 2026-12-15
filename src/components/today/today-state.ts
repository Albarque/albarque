"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { announceChange, onChange } from "@/lib/change-events";
import type { SuggestionChoice } from "./discovery-feedback";
import type { SuggestionReminder } from "./discovery-reminders";
import type { ConfirmedEmailExpiry } from "@/lib/email-attention";
import type { InboxMessageListItem } from "@/lib/types";
export type TodayCard = "work" | "mail" | "schedule" | "updates";
export type DismissedTodayItem = {
  key: string;
  card: "work" | "mail";
  title: string;
  emailId?: string;
  emailIds?: string[];
  /** The Inbox queue the request was in, so restoring it goes back there. */
  queue?: "needs_reply" | "to_do";
  dismissedAt: string;
};
export type DoneTodayItem = Omit<DismissedTodayItem, "dismissedAt"> & { completedAt?: string };
type CardState = { day: string; ids: string[]; unseen: string[]; seen?: string[] };
export type TodayState = {
  done: Record<string, true | DoneTodayItem>;
  pinned?: Record<string, true>;
  expired?: Record<string, ConfirmedEmailExpiry>;
  mailPins?: Record<string, InboxMessageListItem>;
  dismissed: Record<string, DismissedTodayItem>;
  /** Opaque digests only. Preview prose, citations and images must never enter Today storage. */
  hiddenPreviews?: string[];
  suggestionChoices?: SuggestionChoice[];
  suggestionReminders?: SuggestionReminder[];
  cards: Partial<Record<TodayCard, CardState>>;
};
const empty: TodayState = { done: {}, dismissed: {}, cards: {} };
export function changeHiddenPreviews(state: TodayState, key: string, hidden: boolean): TodayState {
  if (!/^[a-f0-9]{64}$/.test(key)) return state;
  const existing = state.hiddenPreviews ?? [];
  if (existing.includes(key) === hidden) return state;
  const next = hidden ? [key, ...existing].slice(0, 100) : existing.filter(value => value !== key);
  return { ...state, hiddenPreviews: next };
}
export function observeTodayCard(state: TodayState, card: TodayCard, day: string, ids: string[], initialNew: string[] = []) {
  const previous = state.cards[card];
  // Acknowledgment is shared, shortlist membership is view-local. A subset or
  // reorder must not overwrite another mounted view's knowledge and wake it.
  if (previous?.day === day && ids.every(id => previous.ids.includes(id))) return state;
  const observed = previous?.day === day ? [...new Set([...previous.ids, ...ids])] : ids;
  const known = new Set(previous?.ids ?? []);
  const pending = new Set(previous?.day === day ? previous.unseen : initialNew);
  // Shortlist membership is transient; acknowledgment survives refreshes.
  // Seed older snapshots from rows that were already acknowledged.
  const seen = new Set([...(previous?.seen ?? []), ...(previous?.ids.filter(id => !previous.unseen.includes(id)) ?? [])]);
  const unseen = observed.filter(id => !seen.has(id) && (pending.has(id) || (previous && !known.has(id))));
  for (const id of observed) if (!unseen.includes(id)) seen.add(id);
  return { ...state, cards: { ...state.cards, [card]: { day, ids: observed, unseen, seen: [...seen] } } };
}
export function seeTodayItem(state: TodayState, card: TodayCard, id: string) {
  const snapshot = state.cards[card];
  if (!snapshot?.unseen.includes(id)) return state;
  return { ...state, cards: { ...state.cards, [card]: { ...snapshot, seen: [...new Set([...(snapshot.seen ?? []), id])], unseen: snapshot.unseen.filter(key => key !== id) } } };
}
// A stale tab can still publish an older snapshot. Merge only monotonic card
// knowledge; Done, Dismissed and pins remain the incoming explicit user state.
function retainCardKnowledge(incoming: TodayState, retained: TodayState): TodayState {
  let cards = incoming.cards;
  for (const card of ["work", "mail", "schedule", "updates"] as const) {
    const next = incoming.cards[card], previous = retained.cards[card];
    if (!next || !previous || next.day !== previous.day) continue;
    const ids = [...new Set([...next.ids, ...previous.ids])];
    const seen = [...new Set([...(next.seen ?? []), ...(previous.seen ?? []),
      ...next.ids.filter(id => !next.unseen.includes(id)), ...previous.ids.filter(id => !previous.unseen.includes(id))])];
    const pending = new Set([...next.unseen, ...previous.unseen]);
    const unseen = ids.filter(id => pending.has(id) && !seen.includes(id));
    if (ids.length !== next.ids.length || unseen.length !== next.unseen.length || unseen.some((id,i) => id !== next.unseen[i]) || seen.some(id => !next.seen?.includes(id))) {
      cards = { ...cards, [card]: { day: next.day, ids, seen, unseen } };
    }
  }
  return cards === incoming.cards ? incoming : { ...incoming, cards };
}
export function useTodayState(owner: string) {
  const key = "albarque:today-state:v1:" + owner;
  const [state, setState] = useState<TodayState>();
  const fallback = useRef<TodayState>(empty);
  const fallbackKey = useRef(key);
  useEffect(() => {
    const read = () => {
      fallback.current = retainCardKnowledge(readTodayState(key) ?? empty, fallbackKey.current === key ? fallback.current : empty);
      fallbackKey.current = key;
      setState(fallback.current);
    };
    read();
    const synchronize = (event: StorageEvent) => { if (event.key === key || !event.key) read(); };
    const synchronizeTab = (event: Event) => { if ((event as CustomEvent<string>).detail === key) read(); };
    window.addEventListener("storage", synchronize);
    const stopTabSync = onChange("todayState", synchronizeTab);
    return () => {
      window.removeEventListener("storage", synchronize);
      stopTabSync();
    };
  }, [key]);
  const change = useCallback((update: (current: TodayState) => TodayState) => {
    const retained = fallbackKey.current === key ? fallback.current : empty;
    const current = retainCardKnowledge(readTodayState(key) ?? retained, retained);
    const next = update(current);
    if (next === current) return;
    let stored = false;
    try { window.localStorage.setItem(key, JSON.stringify(next)); stored = true; } catch { /* Retain this view locally; other views cannot read a failed write. */ }
    fallbackKey.current = key;
    fallback.current = next;
    setState(next);
    if (stored) announceChange("todayState", key);
  }, [key]);
  return [state, change] as const;
}
function readTodayState(key: string): TodayState | undefined {
  try {
    const value = JSON.parse(window.localStorage.getItem(key) ?? "null");
    return value?.done && value?.dismissed && value?.cards ? value : undefined;
  } catch { return undefined; }
}
/** Record canonical outcomes even when Today is not mounted (for example, All Updates). */
export function recordTodayProposalOutcome(result:{ownerId:string;id:string;title:string;status:string;updatedAt:string}) {
  if(!["approved","rejected"].includes(result.status))return;
  const storageKey=`albarque:today-state:v1:${result.ownerId}`;
  const state=readTodayState(storageKey)??{done:{},dismissed:{},cards:{}};
  const key="proposal:"+result.id;
  const next=result.status==="approved"?{...state,done:{...state.done,[key]:{key,card:"mail",title:result.title,completedAt:result.updatedAt}}}
    :{...state,dismissed:{...state.dismissed,[key]:{key,card:"mail",title:result.title,dismissedAt:result.updatedAt}}};
  try{window.localStorage.setItem(storageKey,JSON.stringify(next));}catch{/* Mounted Today retains the event if local storage is unavailable. */}
  announceChange("todayState", storageKey);
  announceChange("proposalResolved", result);
}

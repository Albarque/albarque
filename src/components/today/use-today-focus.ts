"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { useEffect, useRef, useState } from "react";
import { parseTodayFocus, type TodayFocus, type TodaySource } from "@/lib/today-context";
const TODAY_FOCUS_CACHE_TTL_MS = 1_800_000;
const TODAY_FOCUS_STORAGE_KEY = "albarque.todayFocusCache.v1";
const TODAY_FOCUS_CACHE_LIMIT = 12;
type CachedFocusEntry = { result: TodayFocus; at: number };
const cache = new Map<string, CachedFocusEntry>();
function readStoredFocusEntries(): Record<string, CachedFocusEntry> {
  try {
    if (typeof window === "undefined" || !window.sessionStorage) return {};
    const raw = window.sessionStorage.getItem(TODAY_FOCUS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, CachedFocusEntry>)
      : {};
  } catch {
    return {};
  }
}
function readFocusCache(signature: string, sources: TodaySource[], now = Date.now()): CachedFocusEntry | undefined {
  const mem = cache.get(signature);
  if (mem && now - mem.at < TODAY_FOCUS_CACHE_TTL_MS) return mem;
  if (mem) cache.delete(signature);
  const stored = readStoredFocusEntries()[signature];
  if (!stored || typeof stored.at !== "number" || now - stored.at >= TODAY_FOCUS_CACHE_TTL_MS) return undefined;
  const parsed = parseTodayFocus(stored.result, sources);
  if (!parsed || typeof stored.result?.assessedAt !== "string" || typeof stored.result?.incomplete !== "boolean") return undefined;
  const entry: CachedFocusEntry = {
    result: { ...parsed, incomplete: stored.result.incomplete, assessedAt: stored.result.assessedAt },
    at: stored.at,
  };
  if (cache.size >= TODAY_FOCUS_CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  cache.set(signature, entry);
  return entry;
}
function writeFocusCache(signature: string, result: TodayFocus, now = Date.now()) {
  const entry: CachedFocusEntry = { result, at: now };
  if (cache.size >= TODAY_FOCUS_CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  cache.set(signature, entry);
  try {
    if (typeof window === "undefined" || !window.sessionStorage) return;
    const entries = Object.entries(readStoredFocusEntries())
      .filter(([key, value]) => key !== signature && value && typeof value.at === "number" && now - value.at < TODAY_FOCUS_CACHE_TTL_MS)
      .slice(-(TODAY_FOCUS_CACHE_LIMIT - 1));
    entries.push([signature, entry]);
    window.sessionStorage.setItem(TODAY_FOCUS_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Ignore unavailable or full sessionStorage.
  }
}
type ReviewState = { signature: string; result?: TodayFocus; failed?: boolean; incomplete?: boolean; errorCode?: string };
export function useTodayFocus(owner: string, day: string, locale: string, sources: TodaySource[], ready: boolean, refreshVersion = 0) {
  const { todayActions } = useProductTransport();
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  // A refresh is a request to revalidate this scope, not a different scope.
  const scope = JSON.stringify({ owner, day, locale, timeZone });
  const signature = JSON.stringify({ owner, day, locale, timeZone, sources });
  const [state, setState] = useState<ReviewState>({ signature: "" });
  const [completeReview, setCompleteReview] = useState<{ scope: string; sources: TodaySource[]; result: TodayFocus }>();
  const reviewedRefresh = useRef(refreshVersion);
  useEffect(() => {
    if (!ready || !sources.length) return;
    const forced = reviewedRefresh.current !== refreshVersion;
    const existing = forced ? undefined : readFocusCache(signature, sources);
    if (existing) {
      setState({ signature, result: existing.result });
      setCompleteReview({ scope, sources, result: existing.result });
      return;
    }
    setState(previous => ({ signature, result: previous.signature === signature ? previous.result : undefined }));
    let controller: AbortController | undefined;
    let timeout: number | undefined;
    let timer: number | undefined;
    let live = true;
    let running = false;
    let retries = 0;
    let pending = true;
    const scheduleRetry = () => {
      if (!live) return;
      const delays = [5000, 15000, 30000, 60000, 300000];
      timer = window.setTimeout(run, delays[Math.min(retries++, delays.length - 1)]);
    };
    const run = () => {
      if (!live || running) return;
      pending = true;
      // Hidden/offline surfaces resume through the browser events below.
      if (document.visibilityState === "hidden" || navigator.onLine === false) return;
      running = true;
      const attempt = new AbortController();
      controller = attempt;
      timeout = window.setTimeout(() => attempt.abort(), 23000);
      reviewedRefresh.current = refreshVersion;
      void todayActions.focus({ day, locale, timeZone, sources }, attempt.signal).then(response => {
        const value = (response.ok ? response.value : response.body) as Record<string, any>;
        if (!response.ok) {
          // Only recognize public codes; never expose provider error text.
          const code = [401, 403].includes(response.status) ? "access_denied" : ["capacity_wait", "invalid_output", "timeout", "access_denied"].includes(value.code) ? value.code : "unavailable";
          throw new Error(code);
        }
        const parsed = parseTodayFocus(value, sources);
        if (!parsed || typeof value.incomplete !== "boolean" || typeof value.assessedAt !== "string") throw new Error("invalid_output");
        const result = { ...parsed, incomplete: value.incomplete, assessedAt: value.assessedAt };
        if (live) {
          if (!result.incomplete) {
            writeFocusCache(signature, result);
            setCompleteReview({ scope, sources, result });
          }
          pending = result.incomplete;
          if (result.incomplete) scheduleRetry();
          setState(previous => ({ signature, incomplete: result.incomplete,
            result: result.incomplete && previous.signature === signature && previous.result && !previous.result.incomplete ? previous.result : result }));
        }
      }).catch(error => {
        if (live) {
          const errorCode = attempt.signal.aborted ? "timeout" : error instanceof Error ? error.message : "unavailable";
          setState(previous => ({ signature,
            result: previous.signature === signature ? previous.result : undefined,
            failed: true, errorCode,
          }));
          pending = errorCode !== "access_denied";
          if (pending) scheduleRetry();
        }
      }).finally(() => { window.clearTimeout(timeout); running = false; });
    };
    const resume = () => {
      if (!live || running || document.visibilityState === "hidden" || navigator.onLine === false) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(run, 300);
    };
    // Only resume suspended work, never repeat a completed or access-denied review.
    const wake = () => { if (pending) resume(); };
    timer = window.setTimeout(run, 300);
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    return () => {
      live = false; window.clearTimeout(timer); window.clearTimeout(timeout); controller?.abort();
      document.removeEventListener("visibilitychange", wake); window.removeEventListener("online", wake);
    };
  // Canonical serialization fences source versions, locale, timezone, day and owner.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, ready, refreshVersion]);
  const current = state.signature === signature ? state : undefined;
  // Review decisions belong to source revisions, not the entire shortlist. A
  // changed email must not briefly restore an unchanged excluded project.
  const retainedSources = completeReview?.scope === scope
    ? sources.filter(source => completeReview.sources.some(reviewed =>
      reviewed.key === source.key && reviewed.kind === source.kind && reviewed.id === source.id && reviewed.version === source.version))
    : [];
  const completeCurrent = current?.result && !current.result.incomplete;
  const retainedKeys = new Set(retainedSources.map(source => source.key));
  const retainedResult = completeReview && retainedSources.length ? {
    ...completeReview.result,
    work: completeReview.result.work.filter(row => retainedKeys.has(row.key)),
    mail: completeReview.result.mail.filter(row => retainedKeys.has(row.key)),
  } : undefined;
  const result = completeCurrent ? current.result : retainedResult ?? current?.result;
  const reviewedSources = completeCurrent ? sources : retainedSources.length ? retainedSources : sources;
  return { result, reviewedSources, failed: !!current?.failed, incomplete: !!current?.incomplete,
    errorCode: current?.errorCode, loading: ready && sources.length > 0 && !current?.result && !current?.failed };
}

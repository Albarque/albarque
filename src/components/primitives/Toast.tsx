"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { NotificationDock, NotificationSlot } from "./NotificationDock";
import "./Toast.css";
import { useTranslations } from "next-intl";
import { CheckCircle2, AlertTriangle, Info, XCircle, X } from "lucide-react";
type ToastTone = "info" | "success" | "warning" | "error";
type ToastAction = {
  label: string;
  className?: string;
  onClick: () => void | Promise<void>;
};
type Toast = {
  id: string;
  tone: ToastTone;
  title?: string;
  body: string;
  durationMs: number;
  actions: ToastAction[];
};
type ToastContextValue = {
  toast: (input: { tone?: ToastTone; title?: string; body: string; durationMs?: number; actions?: ToastAction[] }) => string;
  dismiss: (id: string) => void;
};
const FADE_MS = 300;
const ToastContext = createContext<ToastContextValue | null>(null);
let nextId = 0;
const makeId = () => `toast-${Date.now()}-${nextId++}`;
export function ToastProvider({ children }: { children: ReactNode }) {
  return <NotificationDock><ToastContent>{children}</ToastContent></NotificationDock>;
}
function ToastContent({ children }: { children: ReactNode }) {
  const tCommon = useTranslations("common");
  const [toasts, setToasts] = useState<Toast[]>([]);
  const timers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const [expanded, setExpanded] = useState(false);
  const paused = useRef(new Map<string, Set<"hover" | "focus">>());
  const [fading, setFading] = useState<Set<string>>(new Set());
  const expiry = useRef(new Map<string, { remaining: number; started: number }>());

  useEffect(() => {
    const activeTimers = timers.current;
    return () => {
      activeTimers.forEach(timer => clearTimeout(timer));
      activeTimers.clear();
    };
  }, []);

  const dismiss = useCallback((id: string) => {
    setToasts((current) => current.filter((t) => t.id !== id));
    const timer = timers.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timers.current.delete(id);
    }
    expiry.current.delete(id); paused.current.delete(id);
    setFading(current => { const next = new Set(current); next.delete(id); return next; });
  }, []);

  const schedule = useCallback((id: string, remaining: number) => {
    timers.current.set(id, setTimeout(() => {
      setFading(current => new Set(current).add(id));
      timers.current.set(id, setTimeout(() => dismiss(id), Math.min(FADE_MS, remaining)));
    }, Math.max(0, remaining - FADE_MS)));
  }, [dismiss]);

  const toast = useCallback<ToastContextValue["toast"]>(
    ({ tone = "info", title, body, durationMs = tone === "error" ? 6000 : 4000, actions = [] }) => {
      const id = makeId();
      setToasts((current) => [...current, { id, tone, title, body, durationMs, actions }]);
      if (durationMs > 0 && typeof window !== "undefined") {
        schedule(id, durationMs);
        expiry.current.set(id, { remaining: durationMs, started: Date.now() });
      }
      return id;
    },
    [schedule]
  );

  const pause = (id: string, reason: "hover" | "focus", now: number) => {
    const reasons = paused.current.get(id) ?? new Set<"hover" | "focus">();
    const alreadyPaused = reasons.size > 0;
    reasons.add(reason);
    paused.current.set(id, reasons);
    if (alreadyPaused) return;
    const clock = expiry.current.get(id);
    if (clock) {
      clock.remaining = Math.max(FADE_MS, clock.remaining - (now - clock.started));
      clearTimeout(timers.current.get(id));
      timers.current.delete(id);
      setFading(current => { const next = new Set(current); next.delete(id); return next; });
    }
  };
  const resume = (id: string, reason: "hover" | "focus", now: number) => {
    const reasons = paused.current.get(id);
    if (!reasons?.delete(reason) || reasons.size > 0) return;
    paused.current.delete(id);
    const clock = expiry.current.get(id);
    if (clock) {
      clock.started = now;
      schedule(id, clock.remaining);
    }
  };
  const value = useMemo<ToastContextValue>(() => ({ toast, dismiss }), [toast, dismiss]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <NotificationSlot order={0}><div
        className="om-toast-region"
        role="region"
        aria-label={tCommon("notifications")}
        aria-live="polite"

      >
        {(expanded ? toasts : toasts.slice(-3)).map((t) => (
          <div
            key={t.id}
            className={`om-toast om-notice om-toast-${t.tone}`}
            data-fading={fading.has(t.id) || undefined}
            onMouseEnter={() => pause(t.id, "hover", Date.now())} onMouseLeave={() => resume(t.id, "hover", Date.now())}
            onFocus={() => pause(t.id, "focus", Date.now())} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) resume(t.id, "focus", Date.now()); }}
            role={t.tone === "error" ? "alert" : "status"}
          >
            <span aria-hidden="true" className="om-sr-only">
              {t.tone}
            </span>
            <span aria-hidden="true" className="om-notice-icon">
              {t.tone === "success" ? (
                <CheckCircle2 size={18} />
              ) : t.tone === "warning" ? (
                <AlertTriangle size={18} />
              ) : t.tone === "error" ? (
                <XCircle size={18} />
              ) : (
                <Info size={18} />
              )}
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              {t.title ? <div className="om-toast-title">{t.title}</div> : null}
              <div className="om-toast-body">{t.body}</div>
              {t.actions.length > 0 ? (
                <div className="om-toast-actions">
                  {t.actions.map((action) => (
                    <button
                      key={action.label}
                      className={action.className}
                      type="button"
                      onClick={() => {
                        void Promise.resolve().then(action.onClick).then(() => dismiss(t.id)).catch(() => { /* Keep the action available while hovered or focused. */ });
                      }}
                    >
                      {action.label}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
            <button
              type="button"
              className="om-toast-close"
              onClick={() => dismiss(t.id)}
              aria-label={tCommon("dismissNotification")}
            >
              <X size={16} />
            </button>
          </div>
        ))}
        {toasts.length > 3 ? <button className="om-notice-overflow" type="button" onClick={() => setExpanded(v => !v)}>{expanded ? tCommon("showLessNotifications") : tCommon("moreNotifications", { count: toasts.length - 3 })}</button> : null}
      </div></NotificationSlot>
    </ToastContext.Provider>
  );
}
export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast must be used inside <ToastProvider>");
  }
  return ctx;
}
const silentToast: ToastContextValue = {
  toast: () => "",
  dismiss: () => undefined,
};
export function useOptionalToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  return ctx ?? silentToast;
}

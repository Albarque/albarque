"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { ArrowDownToLine, CheckCircle2, FolderOpen, AlertTriangle, X } from "lucide-react";
import { NotificationSlot } from "@/components/primitives/NotificationDock";
import { browserDownloadPreview, desktopDownloadBridge, downloadPercent, safeDownloadName, streamDownload, type DownloadHandle, type DownloadItem, type SavePicker } from "@/lib/downloads";
function isEmailAttachmentDownload(url: URL) {
  return url.origin === location.origin
    && /^\/api\/email\/messages\/[^/]+\/attachments\/[^/]+$/.test(url.pathname)
    && url.searchParams.get("disposition") !== "inline";
}
const FADE_MS = 300;
const COMPLETED_MS = 4000;
function canOpenDownload(item: DownloadItem) {
  return item.state === "completed" && (item.native || item.previewable);
}
function canAutoDismiss(item: DownloadItem) {
  return item.state === "handed-off" || item.state === "cancelled" || item.state === "completed";
}
const DownloadContext = createContext<((href: string, filename: string) => void) | null>(null);
export function useDownload() { return useContext(DownloadContext); }
export function DownloadProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const t = useTranslations("downloads");
  const [items, setItems] = useState<DownloadItem[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [fading, setFading] = useState<Set<string>>(new Set());
  const controllers = useRef(new Map<string, AbortController>());
  const handles = useRef(new Map<string, DownloadHandle>());
  const urls = useRef(new Set<string>());
  const mounted = useRef(true);
  const latest = useRef<DownloadItem[]>([]);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const expiry = useRef(new Map<string, { remaining: number; started: number }>());
  const paused = useRef(new Map<string, Set<"hover" | "focus">>());
  const update = useCallback((id: string, patch: Partial<DownloadItem>) => {
    if (mounted.current) setItems(rows => rows.map(row => row.id === id ? { ...row, ...patch } : row));
  }, []);
  useEffect(() => { latest.current = items; }, [items]);
  const dismiss = useCallback((item: DownloadItem) => {
    const timer = timers.current.get(item.id);
    if (timer) clearTimeout(timer);
    timers.current.delete(item.id); expiry.current.delete(item.id); paused.current.delete(item.id);
    setFading(current => { if (!current.has(item.id)) return current; const next = new Set(current); next.delete(item.id); return next; });
    setItems(rows => rows.filter(row => row.id !== item.id)); handles.current.delete(item.id);
    if (item.url) { URL.revokeObjectURL(item.url); urls.current.delete(item.url); }
    if (item.native) desktopDownloadBridge()?.postMessage({ type: "downloads:dismiss", id: item.id });
  }, []);
  const schedule = useCallback((id: string, remaining: number) => {
    timers.current.set(id, setTimeout(() => {
      setFading(current => new Set(current).add(id));
      timers.current.set(id, setTimeout(() => {
        const item = latest.current.find(row => row.id === id);
        if (item) dismiss(item);
      }, Math.min(FADE_MS, remaining)));
    }, Math.max(0, remaining - FADE_MS)));
  }, [dismiss]);
  useEffect(() => {
    // Count down only while the card is untouched; busy or failed rows never expire.
    for (const [id, timer] of timers.current) {
      const item = items.find(row => row.id === id);
      if (item && canAutoDismiss(item) && !paused.current.has(id)) continue;
      clearTimeout(timer); timers.current.delete(id); expiry.current.delete(id);
      setFading(current => { if (!current.has(id)) return current; const next = new Set(current); next.delete(id); return next; });
    }
    for (const item of items) {
      if (!canAutoDismiss(item) || timers.current.has(item.id) || paused.current.has(item.id)) continue;
      expiry.current.set(item.id, { remaining: COMPLETED_MS, started: Date.now() });
      schedule(item.id, COMPLETED_MS);
    }
  }, [items, schedule]);
  if (useInputsChanged(userId)) { setItems([]); setFading(new Set()); }
  useEffect(() => {
    mounted.current = true;
    const active = controllers.current, blobs = urls.current, saved = handles.current;
    const activeTimers = timers.current, clocks = expiry.current, holds = paused.current;
    clocks.clear(); holds.clear();
    const bridge = desktopDownloadBridge();
    const receive = (event: MessageEvent) => {
      const message = event.data;
      if (message?.type !== "download" || message.ownerId !== userId) return;
      const item = message.item;
      if (!item || typeof item.id !== "string" || typeof item.filename !== "string"
        || !["downloading", "saving", "completed", "cancelled", "failed"].includes(item.state)
        || !Number.isFinite(item.received) || item.received < 0) return;
      setItems(rows => {
        const safe: DownloadItem = { id: item.id, filename: item.filename, state: item.state, received: item.received, total: Number.isFinite(item.total) && item.total > 0 ? item.total : undefined, native: true, retryable: item.retryable === true, error: item.actionFailed ? "openFailed" : undefined };
        return rows.some(row => row.id === safe.id) ? rows.map(row => row.id === safe.id ? safe : row) : [safe, ...rows];
      });
    };
    bridge?.addEventListener("message", receive);
    bridge?.postMessage({ type: "downloads:session", ownerId: userId });
    return () => {
      mounted.current = false; active.forEach(c => c.abort()); active.clear(); saved.clear();
      activeTimers.forEach(timer => clearTimeout(timer)); activeTimers.clear();
      clocks.clear(); holds.clear();
      blobs.forEach(url => URL.revokeObjectURL(url)); blobs.clear();
      bridge?.removeEventListener("message", receive);
      bridge?.postMessage({ type: "downloads:clear", ownerId: userId });
    };
  }, [userId]);
  const start = useCallback((href: string, filename: string) => {
    const bridge = desktopDownloadBridge();
    if (bridge) {
      // Native navigation keeps browser cookies and streams directly to disk.
      const anchor = document.createElement("a");
      const url = new URL(href, location.href);
      // The Windows shell recognizes this exact query as a Save As request.
      if (isEmailAttachmentDownload(url)) url.search = "?save_as=1";
      anchor.href = url.href; anchor.download = safeDownloadName(filename);
      anchor.dataset.omNativeDownload = "true"; anchor.click();
      return;
    }
    const id = crypto.randomUUID(), controller = new AbortController();
    controllers.current.set(id, controller);
    const name = safeDownloadName(filename);
    setItems(rows => [{ id, filename: name, state: "downloading", received: 0, source: href }, ...rows]);
    // Invoke the picker synchronously in the user's click gesture.
    const picker = (window as Window & { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
    const responsePromise = href.startsWith("blob:") ? fetch(href, { signal: controller.signal }) : undefined;
    void responsePromise?.catch(() => {});
    let handlePromise: Promise<DownloadHandle> | undefined;
    try { handlePromise = picker?.call(window, { suggestedName: name, id: "albarque-downloads", startIn: "downloads" }); }
    catch (error) { handlePromise = Promise.reject(error); }
    void (async () => {
      let handle: DownloadHandle | undefined;
      try {
        handle = await handlePromise;
        if (controller.signal.aborted) throw new DOMException("Cancelled", "AbortError");
        const response = await (responsePromise ?? fetch(href, { cache: "no-store", signal: controller.signal }));
        if (/^\/api\/email\/messages\//.test(new URL(href, location.href).pathname) && !response.headers.get("Content-Disposition")?.startsWith("attachment;")) { await response.body?.cancel(); throw new Error("Attachment unavailable"); }
        if (!response.ok || !response.body) throw new Error("Download unavailable");
        const encoded = /filename\*=UTF-8''([^;]+)/i.exec(response.headers.get("Content-Disposition") || "")?.[1];
        const savedName = encoded ? safeDownloadName(decodeURIComponent(encoded)) : name;
        update(id, { filename: handle?.name || savedName });
        const chunks: Uint8Array[] = [];
        const writable = handle ? await handle.createWritable() : {
          write: async (chunk: Uint8Array) => { chunks.push(chunk); },
          close: async () => {}, abort: async () => { chunks.length = 0; },
        };
        await streamDownload(response, writable, controller.signal, (received, total) => update(id, { received, total }), () => update(id, { state: "saving" }));
        if (handle) {
          const file = await handle.getFile().catch(() => undefined);
          const preview = file && await browserDownloadPreview(file).catch(() => undefined);
          if (controller.signal.aborted) throw new DOMException("Cancelled", "AbortError");
          handles.current.set(id, handle);
          update(id, { state: "completed", filename: file?.name || handle.name || savedName, previewable: Boolean(preview) });
        } else {
          const blob = new Blob(chunks as BlobPart[], { type: response.headers.get("Content-Type") || "application/octet-stream" });
          const url = URL.createObjectURL(blob); urls.current.add(url);
          const anchor = document.createElement("a");
          anchor.href = url; anchor.download = savedName; anchor.dataset.omNativeDownload = "true"; anchor.click();
          // Browsers without a file picker cannot prove the file was saved to disk.
          update(id, { state: "handed-off", url });
        }
      } catch (error) {
        const aborted = controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError");
        update(id, { state: aborted ? "cancelled" : "failed" });
      } finally { controller.abort(); controllers.current.delete(id); }
    })();
  }, [update]);
  // Covers ordinary attachment links. Blob exports call the shared handler directly.
  useEffect(() => {
    const capture = (event: MouseEvent) => {
      const anchor = event.target instanceof Element ? event.target.closest("a") : null;
      if (!anchor || anchor.dataset.omNativeDownload || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const url = new URL(anchor.href, location.href);
      const attachment = isEmailAttachmentDownload(url);
      const blob = anchor.hasAttribute("download") && url.protocol === "blob:";
      if (!attachment && !blob) return;
      event.preventDefault(); event.stopImmediatePropagation();
      start(anchor.href, anchor.download || anchor.textContent?.trim() || "attachment");
    };
    document.addEventListener("click", capture, true);
    return () => document.removeEventListener("click", capture, true);
  }, [start]);
  const pause = (item: DownloadItem, reason: "hover" | "focus", now: number) => {
    const reasons = paused.current.get(item.id) ?? new Set<"hover" | "focus">();
    const alreadyPaused = reasons.size > 0;
    reasons.add(reason); paused.current.set(item.id, reasons);
    if (alreadyPaused) return;
    const clock = expiry.current.get(item.id);
    if (!clock) return;
    clock.remaining = Math.max(FADE_MS, clock.remaining - (now - clock.started));
    const timer = timers.current.get(item.id);
    if (timer) clearTimeout(timer);
    timers.current.delete(item.id);
    setFading(current => { if (!current.has(item.id)) return current; const next = new Set(current); next.delete(item.id); return next; });
  };
  const resume = (item: DownloadItem, reason: "hover" | "focus", now: number) => {
    const reasons = paused.current.get(item.id);
    if (!reasons?.delete(reason) || reasons.size > 0) return;
    paused.current.delete(item.id);
    if (!canAutoDismiss(item)) return;
    // A transfer that finished while hovered has no countdown yet; start one now.
    const clock = expiry.current.get(item.id) ?? { remaining: COMPLETED_MS, started: now };
    expiry.current.set(item.id, clock);
    clock.started = now;
    schedule(item.id, clock.remaining);
  };
  const nativeAction = (item: DownloadItem, action: string) => desktopDownloadBridge()?.postMessage({ type: "downloads:" + action, id: item.id });
  const open = async (item: DownloadItem) => {
    if (item.native) { nativeAction(item, "open"); return; }
    const popup = window.open("about:blank", "_blank");
    if (!popup) return;
    popup.opener = null;
    try {
      const file = await handles.current.get(item.id)?.getFile();
      if (!file) throw new Error("Saved file unavailable");
      // Recheck the actual file: its contents or name may have changed since saving.
      const preview = await browserDownloadPreview(file);
      if (!preview) throw new Error("This file must be opened from your downloads");
      const doc = popup.document;
      const policy = doc.createElement("meta");
      policy.httpEquiv = "Content-Security-Policy";
      policy.content = "default-src 'none'; img-src blob:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
      doc.head.append(policy);
      doc.title = file.name;
      doc.body.style.cssText = "margin:24px;background:white;color:black";
      if (preview.kind === "text") {
        const text = doc.createElement("pre");
        text.style.cssText = "white-space:pre-wrap;overflow-wrap:anywhere";
        text.textContent = await file.text();
        doc.body.replaceChildren(text);
      } else {
        const image = doc.createElement("img");
        image.alt = file.name;
        image.style.maxWidth = "100%";
        const url = URL.createObjectURL(new Blob([file], { type: preview.mime }));
        urls.current.add(url); image.src = url;
        doc.body.replaceChildren(image);
      }
    } catch { popup.close(); update(item.id, { error: "openFailed" }); }
  };
  const active = items.filter(item => item.state === "downloading" || item.state === "saving");
  const completed = items.filter(item => !active.includes(item));
  const prioritized = [...active, ...completed].slice(0, 3);
  const visible = expanded ? items : items.filter(item => prioritized.includes(item));
  return <DownloadContext.Provider value={start}>{children}
    {items.length ? <NotificationSlot order={30} alwaysVisible><section className="om-download-list" aria-label={t("title")}>
      <div className="om-download-controls">
        {items.length > 3 ? <button type="button" onClick={() => setExpanded(v => !v)}>{expanded ? t("showLess") : t("showMore", { count: items.length - 3 })}</button> : null}
        <button type="button" disabled={completed.length === 0} onClick={() => completed.forEach(dismiss)}>{t("clearCompleted")}</button>
      </div>
      {visible.map(item => {
        const percent = downloadPercent(item), busy = item.state === "downloading" || item.state === "saving";
        const finished = item.state === "completed" || item.state === "handed-off";
        const Icon = busy ? ArrowDownToLine : item.state === "failed" ? AlertTriangle : CheckCircle2;
        return <article key={item.id} data-fading={fading.has(item.id) || undefined}
          onMouseEnter={() => pause(item, "hover", Date.now())} onMouseLeave={() => resume(item, "hover", Date.now())}
          onFocus={() => pause(item, "focus", Date.now())} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) resume(item, "focus", Date.now()); }}
          className={`om-notice om-download om-notice-${item.state === "failed" ? "error" : "success"}`}>
          <Icon size={18} className="om-notice-icon" aria-hidden />
          <div className="om-notice-content">
            {canOpenDownload(item)
              ? <button type="button" className="om-notice-title om-download-filename" title={t("openFile")} onClick={() => void open(item)}>{item.filename}</button>
              : <div className="om-notice-title" title={item.filename}>{item.filename}</div>}
            <div className="om-notice-meta" role="status">{t(item.state)}</div>
            {busy || finished ? <div className="om-download-details">
              {busy ? <div className="om-download-transfer">
                <div className="om-download-track" role="progressbar" aria-label={item.filename} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><span className={percent === undefined ? "is-indeterminate" : undefined} style={percent === undefined ? undefined : { width: percent + "%" }} /></div>
                <div className="om-download-numbers"><span>{formatBytes(item.received)}{item.total ? " / " + formatBytes(item.total) : ""}</span><span>{percent === undefined ? "" : percent + "%"}</span></div>
              </div> : <>
                <span className="om-download-numbers">{formatBytes(item.received)}</span>
                {item.state === "completed" && item.native ? <div className="om-notice-actions">
                  <button type="button" className="om-notice-icon-button" title={t("showInFolder")} aria-label={t("showInFolder")} onClick={() => nativeAction(item, "reveal")}><FolderOpen size={18} aria-hidden /></button>
                </div> : null}
              </>}
            </div> : null}
            {item.error ? <p role="alert" className="om-notice-meta">{t("openFailed")}</p> : null}
            <div className="om-notice-actions">
              {item.state === "failed" && !item.native && item.source ? <button type="button" onClick={() => { dismiss(item); start(item.source!, item.filename); }}>{t("retry")}</button> : null}
              {item.state === "failed" && item.native && item.retryable ? <button type="button" onClick={() => nativeAction(item, "retry")}>{t("retry")}</button> : null}
            </div>
          </div>
          <button type="button" className="om-notice-icon-button" aria-label={busy ? t("cancel") : t("dismiss")} onClick={() => { if (busy) { if (item.native) nativeAction(item, "cancel"); else controllers.current.get(item.id)?.abort(); } else dismiss(item); }}><X size={16} aria-hidden /></button>
        </article>;
      })}
    </section></NotificationSlot> : null}
  </DownloadContext.Provider>;
}
function formatBytes(value: number) {
  return value < 1024 * 1024 ? (value / 1024).toFixed(0) + " KB" : (value / 1024 / 1024).toFixed(1) + " MB";
}

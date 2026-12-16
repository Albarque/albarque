"use client";
import { useBrowserState, useInputsChanged } from "@/lib/use-render-inputs";
import { DismissibleDialog } from "@/components/primitives/DismissibleDialog";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
/** A stable portal host preserves React Flow and reader state when reparented. */
export function EmailGraphWorkspace({ sourceId, reading, children }: {
  sourceId: string;
  reading: boolean;
  children: (open: () => void, fullScreen: boolean) => ReactNode;
}) {
  const t = useTranslations("emailConversation");
  const titleId = useId();
  const [host] = useBrowserState<HTMLDivElement | null>(null, () => document.createElement("div"));
  const [fullScreen, setFullScreen] = useState(false);
  const inline = useRef<HTMLDivElement>(null);
  const modal = useRef<HTMLDialogElement>(null);
  const slot = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  useEffect(() => () => host?.remove(), [host]);
  if (useInputsChanged(sourceId)) { setFullScreen(false); }
  useLayoutEffect(() => {
    host?.setAttribute("class", `email-conversation-reader email-conversation-graph-host is-graph ${reading ? "is-reading" : ""}`);
  }, [host, reading]);
  useLayoutEffect(() => {
    if (!host) return;
    (fullScreen ? slot.current : inline.current)?.appendChild(host);
    const dialog = modal.current;
    if (!dialog || !fullScreen) return;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialog.showModal();
    closeButton.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (!dialog.open) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        setFullScreen(false);
      } else if (event.key === "Tab") {
        // Let the native modal manage focus, shielding it from outer drawers.
        event.stopPropagation();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = overflow;
      dialog.close();
      requestAnimationFrame(() => {
        if (opener.current?.isConnected) opener.current.focus();
      });
    };
  }, [host, fullScreen]);
  const open = () => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setFullScreen(true);
  };
  return <>
    <div ref={inline} className="email-graph-inline-slot" />
    {host ? createPortal(<GraphContent open={open} fullScreen={fullScreen}>{children}</GraphContent>, host) : null}
    {host ? createPortal(
      <DismissibleDialog ref={modal} className="email-graph-fullscreen" aria-labelledby={titleId}
        onCancel={event => { event.preventDefault(); event.stopPropagation(); setFullScreen(false); }}
        onClose={() => setFullScreen(false)}>
        <header className="email-graph-fullscreen-header">
          <h2 id={titleId}>{t("fullscreenTitle")}</h2>
          <button ref={closeButton} type="button" className="om-button om-button-secondary"
            onClick={() => setFullScreen(false)}>{t("closeFullscreen")}</button>
        </header>
        <div ref={slot} className="email-graph-fullscreen-slot" />
      </DismissibleDialog>, document.body,
    ) : null}
  </>;
}

function GraphContent({ open, fullScreen, children }: { open: () => void; fullScreen: boolean; children: (open: () => void, fullScreen: boolean) => ReactNode }) {
  return children(open, fullScreen);
}

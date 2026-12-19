"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
type ActionMenuItem = {
  ariaLabel?: string;
  className: string;
  disabled?: boolean;
  key: string;
  label: string;
  onSelect: () => void;
  /** Renders a real link, so middle-click and Cmd/Ctrl-click open it in a new tab; a plain click runs onSelect. */
  href?: string;
  restoreFocusOnSelect?: boolean;
  title?: string;
};
const MENU_GAP = 4;
const VIEWPORT_MARGIN = 8;
const READER_MARGIN = 2;
export function ActionMenu({
  className,
  closeLabel = "Close",
  dialogLabel,
  compact = false,
  disabled = false,
  icon,
  iconOnly = false,
  items,
  leadingGroup,
  compactContent,
  label,
  openRequest,
  variant = "secondary",
  viewportAnchor,
}: {
  className?: string;
  closeLabel?: string;
  dialogLabel?: string;
  compact?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
  iconOnly?: boolean;
  items: ActionMenuItem[];
  leadingGroup?: { label: string; items: ActionMenuItem[] };
  compactContent?: ReactNode;
  label: string;
  openRequest?: number;
  variant?: "primary" | "secondary";
  viewportAnchor?: "start" | "end";
}) {
  const [open, setOpen] = useState(openRequest !== undefined);
  const [menuPosition, setMenuPosition] = useState<{ left: number; top: number } | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLElement | null>(null);
  const restoreFocusRef = useRef(true);
  const menuId = useId();
  const itemCount = items.length + (leadingGroup?.items.length ?? 0);

  function closeMenu(restoreFocus = true) {
    restoreFocusRef.current = restoreFocus;
    setOpen(false);
  }

  if (useInputsChanged(openRequest) && openRequest !== undefined) setOpen(true);
  useEffect(() => {
    if (openRequest !== undefined) restoreFocusRef.current = true;
  }, [openRequest]);

  if (menuPosition && (!open || compact || !viewportAnchor)) setMenuPosition(null);
  useLayoutEffect(() => {
    if (!open || compact || !viewportAnchor) return;
    const triggerRect = triggerRef.current?.getBoundingClientRect();
    const menuRect = menuRef.current?.getBoundingClientRect();
    if (!triggerRect || !menuRect) return;

    const readerRect = rootRef.current
      ?.closest(".om-inbox-reading-pane")
      ?.getBoundingClientRect();
    const viewportMaxLeft = Math.max(
      VIEWPORT_MARGIN,
      window.innerWidth - menuRect.width - VIEWPORT_MARGIN,
    );
    const minLeft = readerRect
      ? Math.max(VIEWPORT_MARGIN, readerRect.left + READER_MARGIN)
      : VIEWPORT_MARGIN;
    const maxLeft = readerRect
      ? Math.min(viewportMaxLeft, readerRect.right - menuRect.width - READER_MARGIN)
      : viewportMaxLeft;
    const desiredLeft = viewportAnchor === "end"
      ? triggerRect.right - menuRect.width
      : triggerRect.left;
    const left = minLeft <= maxLeft
      ? Math.max(minLeft, Math.min(desiredLeft, maxLeft))
      : Math.max(VIEWPORT_MARGIN, Math.min(desiredLeft, viewportMaxLeft));

    const below = triggerRect.bottom + MENU_GAP;
    const above = triggerRect.top - menuRect.height - MENU_GAP;
    const maxTop = Math.max(
      VIEWPORT_MARGIN,
      window.innerHeight - menuRect.height - VIEWPORT_MARGIN,
    );
    const top = below <= maxTop
      ? below
      : above >= VIEWPORT_MARGIN
        ? above
        : Math.max(VIEWPORT_MARGIN, Math.min(below, maxTop));
    setMenuPosition({ left, top });
  }, [compact, itemCount, open, viewportAnchor]);

  useEffect(() => {
    if (!open) return undefined;
    const trigger = triggerRef.current;

    function onKeyDown(event: KeyboardEvent) {
      const sheet = sheetRef.current;
      if (compact && event.target instanceof Element) {
        const dialog = event.target.closest('[role="dialog"]');
        if (dialog && dialog !== sheet) return;
      }
      if (event.key === "Escape") {
        if (compact) event.stopPropagation();
        closeMenu();
      }
      if (event.key !== "Tab" || !compact || !sheet) return;
      const controls = Array.from(sheet.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), summary, a[href], [tabindex="0"]',
      )).filter(element => element.getClientRects().length > 0);
      const first = controls.at(0), last = controls.at(-1);
      const edge = event.shiftKey ? first : last;
      if (edge && document.activeElement === edge) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown, compact);
    if (compact) {
      const focusTimer = window.setTimeout(
        () =>
          sheetRef.current
            ?.querySelector<HTMLElement>(
              ".om-mobile-email-action-sheet-list :is(button:not([disabled]), a[href])",
            )
            ?.focus(),
        0,
      );
      return () => {
        window.clearTimeout(focusTimer);
        document.removeEventListener("keydown", onKeyDown, compact);
        if (restoreFocusRef.current) trigger?.focus();
        restoreFocusRef.current = true;
      };
    }

    function onPointerDown(event: MouseEvent) {
      if (rootRef.current?.contains(event.target as Node)) return;
      closeMenu(false);
    }

    function onViewportChange() {
      closeMenu(false);
    }

    document.addEventListener("mousedown", onPointerDown);
    if (viewportAnchor && !compact) {
      window.addEventListener("scroll", onViewportChange, true);
      window.addEventListener("resize", onViewportChange);
    }
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, compact);
      if (viewportAnchor && !compact) {
        window.removeEventListener("scroll", onViewportChange, true);
        window.removeEventListener("resize", onViewportChange);
      }
      if (restoreFocusRef.current) trigger?.focus();
      restoreFocusRef.current = true;
    };
  }, [compact, open, viewportAnchor]);

  if (itemCount === 0) return null;

  function renderItem(item: ActionMenuItem) {
    if (item.href) {
      return (
        <a
          key={item.key}
          href={item.href}
          className={item.className}
          role="menuitem"
          title={item.title}
          aria-label={item.ariaLabel}
          onClick={event => {
            closeMenu(item.restoreFocusOnSelect ?? false);
            if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            item.onSelect();
          }}
        >
          {item.label}
        </a>
      );
    }
    return (
      <button
        key={item.key}
        type="button"
        className={item.className}
        disabled={item.disabled}
        onClick={() => {
          closeMenu(item.restoreFocusOnSelect ?? false);
          item.onSelect();
        }}
        role="menuitem"
        title={item.title}
        aria-label={item.ariaLabel}
      >
        {item.label}
      </button>
    );
  }

  const anchoredMenuStyle: CSSProperties | undefined = !compact && viewportAnchor
    ? {
        position: "fixed",
        left: menuPosition?.left ?? VIEWPORT_MARGIN,
        top: menuPosition?.top ?? VIEWPORT_MARGIN,
        right: "auto",
        maxWidth: `calc(100vw - ${VIEWPORT_MARGIN * 2}px)`,
        maxHeight: `calc(100vh - ${VIEWPORT_MARGIN * 2}px)`,
        overflowY: "auto",
        visibility: menuPosition ? "visible" : "hidden",
      }
    : undefined;

  const menuItems = (
    <div
      ref={menuRef}
      style={anchoredMenuStyle}
      className={
        compact ? "om-mobile-email-action-sheet-list" : "om-card-menu-list"
      }
      role="menu"
      hidden={!compact && !open}
    >
      {leadingGroup ? <div className="om-card-menu-group" role="group" aria-label={leadingGroup.label}>
        <span aria-hidden="true">{leadingGroup.label}</span>
        {leadingGroup.items.map(renderItem)}
      </div> : null}
      {items.map(renderItem)}
    </div>
  );

  return (
    <div
      className={["om-card-menu", className ?? ""].filter(Boolean).join(" ")}
      ref={rootRef}
    >
      <button
        ref={triggerRef}
        type="button"
        className={`om-button ${variant === "primary" ? "om-button-primary" : "om-button-secondary"} om-email-card-action`}
        aria-label={label}
        title={label}
        aria-expanded={open}
        aria-haspopup={compact ? "dialog" : "menu"}
        aria-controls={compact ? menuId : undefined}
        disabled={disabled}
        onClick={() => {
          restoreFocusRef.current = true;
          setOpen((current) => !current);
        }}
      >
        {icon}
        {!iconOnly ? <span className="om-email-card-action-label">{label}</span> : null}
      </button>
      {!compact ? menuItems : null}
      {compact && open && typeof document !== "undefined"
        ? createPortal(
            <div className="om-mobile-email-action-sheet-shell">
              <button
                type="button"
                className="om-mobile-email-action-sheet-overlay"
                aria-label={closeLabel === "Close" ? `Close ${label} actions` : closeLabel}
                tabIndex={-1}
                onClick={() => closeMenu()}
              />
              <section
                ref={sheetRef}
                id={menuId}
                className="om-mobile-email-action-sheet"
                role="dialog"
                aria-modal="true"
                aria-label={dialogLabel ?? `${label} actions`}
              >
                <div className="om-mobile-email-action-sheet-header">
                  <span>{label}</span>
                  <button
                    type="button"
                    className="om-button om-button-secondary"
                    onClick={() => closeMenu()}
                  >
                    {closeLabel}
                  </button>
                </div>
                {compactContent}
                {menuItems}
              </section>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

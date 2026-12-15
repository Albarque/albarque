"use client";
import { useRef, type ComponentProps, type MouseEvent, type PointerEvent } from "react";
type Props = ComponentProps<"dialog"> & { onDismiss?: () => void };
function outside(event: MouseEvent<HTMLDialogElement> | PointerEvent<HTMLDialogElement>) {
  const rect = event.currentTarget.getBoundingClientRect();
  return event.target === event.currentTarget &&
    (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom);
}
/** Native modal with consistent light dismissal, routed through its existing cancel guard. */
export function DismissibleDialog({ onDismiss, onPointerDown, onPointerCancel, onClick, onCancel, onClose, ...props }: Props) {
  const startedOutside = useRef(false);
  return <dialog {...props}
    onCancel={event => { event.stopPropagation(); onCancel?.(event); }}
    onClose={event => { event.stopPropagation(); onClose?.(event); }}
    onPointerDown={event => {
      startedOutside.current = event.button === 0 && outside(event);
      onPointerDown?.(event);
    }}
    onPointerCancel={event => {
      startedOutside.current = false;
      onPointerCancel?.(event);
    }}
    onClick={event => {
      const dismiss = startedOutside.current && outside(event);
      startedOutside.current = false;
      onClick?.(event);
      if (!dismiss || event.defaultPrevented) return;
      // A backdrop belongs to this top-layer dialog; never dismiss an outer window too.
      event.stopPropagation();
      if (onDismiss) onDismiss();
      else {
        const dialog = event.currentTarget;
        if (dialog.dispatchEvent(new Event("cancel", { cancelable: true }))) dialog.close();
      }
    }} />;
}

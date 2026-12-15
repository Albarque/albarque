import type { KeyboardEvent } from "react";
/** Use the visible Send button so keyboard submission observes the same guards. */
export function onManagerComposerKeyDown(event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) {
  if (event.defaultPrevented || event.key !== "Enter" || !event.ctrlKey ||
      event.shiftKey || event.altKey || event.nativeEvent.isComposing ||
      event.nativeEvent.keyCode === 229 || event.repeat) return;
  event.preventDefault();
  const input = event.currentTarget;
  if (input.disabled || input.readOnly) return;
  input.form?.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
}

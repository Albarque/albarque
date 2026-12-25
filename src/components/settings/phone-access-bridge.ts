import { useSyncExternalStore } from "react";
/** desktop/phone-access.mjs */
export type PhoneAccessState = {
  enabled: boolean; running: boolean; port: number | null; address: string | null;
  pairing: { code: string; url: string; expiresAt: number } | null;
  phones: { id: string; name: string; createdAt: number; lastSeenAt: number }[];
};
export type PhoneAccessAction = "get" | "enable" | "address" | "pair" | "cancel" | "remove";
type PhoneAccessBridge = {
  /** Older desktop builds leave it out. */
  phoneAccess?(action: PhoneAccessAction, value?: string | boolean): Promise<{ state?: PhoneAccessState; error?: string }>;
};
export function phoneBridge() {
  return typeof window === "undefined" ? undefined : (window as Window & { albarqueDesktop?: PhoneAccessBridge }).albarqueDesktop?.phoneAccess;
}
const never = () => () => undefined;
/** Whether this is the computer's own window. A phone or browser can't manage phones, so Settings leaves the page out there. */
export function useManagesPhones() {
  return useSyncExternalStore(never, () => Boolean(phoneBridge()), () => false);
}

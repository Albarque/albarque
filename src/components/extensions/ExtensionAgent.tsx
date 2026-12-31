"use client";
import type { ReactNode } from "react";
import type { ExtensionManifest } from "@/lib/extensions/manifest";
import type { Copy } from "./copy";
/**
 * Where an extension takes in something new. `children` is its own quick entry, which needs no AI.
 *
 * This edition has no assistant, so that is all there is. An edition with one replaces this file: it
 * puts a conversation here, which can read photos and save records, and keeps `children` within
 * reach for anyone without an AI provider.
 */
export type ExtensionAgentProps = {
  manifest: ExtensionManifest;
  locale: string;
  copy: Copy;
  /** The day on the page, when it isn't today. */
  day?: string;
  /** "lead" goes before `children`, the form it can stand in for. "beside" goes after them and leaves them as they are. */
  place?: "lead" | "beside";
  /** Reads the page again, after the assistant has changed something. `true` keeps what is being typed. */
  reload: (keep?: boolean) => void;
  children: ReactNode;
};
export function ExtensionAgent({ children }: ExtensionAgentProps) {
  return <>{children}</>;
}

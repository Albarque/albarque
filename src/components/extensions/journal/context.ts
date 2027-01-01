import type { ExtensionManifest, JournalFields } from "@/lib/extensions/manifest";
import type { ResolvedBlock } from "@/lib/server/extensions/runtime";
import type { Copy } from "../copy";
import type { JournalConfig } from "./journal-client";
/** What every journal block gets from the page it is on. `reload(true)` reads the view again without drawing it anew. */
export type JournalCtx = { manifest: ExtensionManifest; locale: string; copy: Copy; reload: (keep?: boolean) => void; setAt?: (date: string) => void };
export type Block<T extends ResolvedBlock["type"]> = Extract<ResolvedBlock, { type: T }>;
export const configOf = (ctx: JournalCtx, block: { collection: string; fields: JournalFields }): JournalConfig => ({ manifest: ctx.manifest, collection: block.collection, fields: block.fields });

"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useCallback, useState, type ReactNode } from "react";
import { useLocale } from "next-intl";
import { usePathname, useSearchParams } from "next/navigation";
import { useClientPathname, useClientSearchParams } from "@/lib/client-navigation";
import { Sparkles } from "lucide-react";
import type { ReviewDestination } from "@/lib/contextual-review";
import { SlideOver } from "@/components/primitives/SlideOver";
import { ApprovalInbox } from "./ApprovalInbox";
/** One entry point for review, while the existing queues retain their own actions. */
export function SuggestionsPanel({ destination, children, additionalCount = 0 }: {
  destination: ReviewDestination;
  children?: ReactNode;
  additionalCount?: number;
}) {
  const interfaceLocale = useLocale(), zh = interfaceLocale.startsWith("zh"), ja = interfaceLocale.startsWith("ja");
  const pathname = useClientPathname(usePathname());
  const params = useClientSearchParams(useSearchParams());
  const linkedReview = params.get("review") ?? params.get("proposal") ?? params.get("reply");
  const linked = Boolean(linkedReview && pathname === "/"+destination);
  const [open, setOpen] = useState(linked);
  if (useInputsChanged(linkedReview, linked) && linked) setOpen(true);
  const [count, setCount] = useState<number | null>(null);
  const close = useCallback(() => setOpen(false), []);
  const title = (interfaceLocale === "ja" ? "提案" : zh ? "建议" : "Suggestions");
  return <div className="om-suggestions-entry">
    <button type="button" className="om-button om-button-secondary" aria-haspopup="dialog"
      aria-expanded={open} onClick={() => setOpen(true)}>
      <Sparkles size={16} aria-hidden />{title}
      <span className="om-suggestions-count">{count === null ? "…" : count + additionalCount}</span>
    </button>
    <SlideOver open={open} onClose={close} title={title} keepMounted>
      <ApprovalInbox destination={destination} onCountChange={setCount} panelOpen={destination === "relationships" ? open : undefined} />
      {children}
    </SlideOver>
  </div>;
}

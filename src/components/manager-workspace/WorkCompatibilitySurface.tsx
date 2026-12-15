"use client";
import { useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { navigateClient, useClientSearchParams } from "@/lib/client-navigation";
import { retiredWorkDestination } from "@/lib/retired-work-routes";
/** Retired Work links still arrive client-side; send them to their current destination. */
export function WorkCompatibilitySurface({
  active = true,
}: {
  active?: boolean;
}) {
  const params = useClientSearchParams(useSearchParams());
  // A newly mounted compatibility surface may precede the framework route update.
  const query =
    typeof window === "undefined"
      ? params.toString()
      : window.location.search.slice(1);
  useEffect(() => {
    if (active)
      navigateClient(retiredWorkDestination(query), { replace: true });
  }, [active, query]);
  return null;
}

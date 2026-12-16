"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useProductTransport } from "@/lib/product-transport/context";
import { useEffect, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { mutationDestination, reviewHref } from "@/lib/contextual-review";
import { useClientPathname, useClientSearchParams, navigateClient } from "@/lib/client-navigation";
import { ApprovalInbox } from "./ApprovalInbox";
export function LegacyReviewRedirect() {
  const { approvalsApi } = useProductTransport();
  const pathname = useClientPathname(usePathname());
  const params = useClientSearchParams(useSearchParams());
  const [error, setError] = useState("");
  const [workReview, setWorkReview] = useState(false);

  if (useInputsChanged(params, pathname, approvalsApi)) { setWorkReview(false); setError(""); }
  useEffect(() => {
    if (!["/approvals", "/proposals", "/review"].includes(pathname ?? "")) return;
    let live = true;
    const id = params.get("proposal") ?? params.get("packet") ?? params.get("reply") ?? params.get("review") ?? params.get("id");
    if (!id) {
      navigateClient("/manager", { replace: true });
      return;
    }
    const kind = params.has("reply") || params.get("kind") === "email_reply" || params.get("reviewKind") === "email_reply" ? "email_reply" : "proposal";
    void approvalsApi.getApprovalDetail(kind, id).then((detail) => {
      if (!live) return;
      const destination = kind === "email_reply" ? "inbox" : mutationDestination(detail.proposal?.mutations[0]?.kind ?? detail.item?.item_type ?? "knowledge");
      if (destination === "work") {
        setWorkReview(true);
        return;
      }
      navigateClient(reviewHref(destination, id, kind), { replace: true });
    }).catch(() => {
      if (live) setError("Could not open this review. Try again.");
    });
    return () => {
      live = false;
    };
  }, [params, pathname, approvalsApi]);

  if (workReview) return <ApprovalInbox destination="work" reviewOnly />;
  return <p role={error ? "alert" : "status"}>{error || "Opening review…"}</p>;
}

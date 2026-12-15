"use client";
import { useEffect, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { useOptionalManagerWorkspace } from "./ManagerWorkspaceProvider";
import { PrimarySurfaceLoading } from "./PrimarySurfaceLoading";
/** Keep already-mounted sibling surfaces intact while this surface gets its content. */
export function WorkspaceContentBoundary({ children }: { children: ReactNode }) {
  const manager = useOptionalManagerWorkspace();
  const t = useTranslations("common");
  const state = manager?.workspaceContentState;
  const ensure = manager?.ensureWorkspaceContent;
  useEffect(() => {
    if (state === "pending") void ensure?.().catch(() => undefined);
  }, [ensure, state]);
  if (!state || state === "loaded") return children;
  if (state === "failed") return <div className="om-main-scroll" role="alert"><p>{t("pageLoadFailed")}</p><button type="button" className="om-button om-button-secondary" onClick={() => void ensure?.().catch(() => undefined)}>{t("retry")}</button></div>;
  return <PrimarySurfaceLoading />;
}

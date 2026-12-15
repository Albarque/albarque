"use client";
import { useTranslations } from "next-intl";
export function PrimarySurfaceLoading() {
  const t = useTranslations("common");
  return (
    <div className="om-main-scroll">
      <p className="om-page-loading quiet" role="status" aria-busy="true">{t("loadingPage")}</p>
    </div>
  );
}

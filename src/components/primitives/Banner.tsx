import type { ReactNode } from "react";
export type BannerTone = "info" | "success" | "warning" | "error";
export function Banner({
  children,
  title,
  tone = "info"
}: {
  children: ReactNode;
  title?: string;
  tone?: BannerTone;
}) {
  return (
    <div className={`om-banner om-banner-${tone}`} role={tone === "error" || tone === "warning" ? "alert" : "status"}>
      <div>
        {title ? <strong>{title}</strong> : null}
        <div>{children}</div>
      </div>
    </div>
  );
}

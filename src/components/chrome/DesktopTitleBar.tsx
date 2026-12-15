"use client";
import { useTranslations } from "next-intl";
import { desktopBridge } from "../settings/DesktopAppSettings";
const menus = ["file", "edit", "view", "window"] as const;
export function DesktopTitleBar() {
  const t = useTranslations("desktopTitleBar");

  return (
    <div className="desktop-title-bar">
      <div className="desktop-title-bar-content">
        <span className="desktop-title-bar-brand">
          <span className="desktop-title-bar-icon" aria-hidden="true" />
          Albarque
        </span>
        <nav aria-label={t("label")}>
          {menus.map((name) => (
            <button
              key={name}
              type="button"
              aria-haspopup="menu"
              onMouseDown={(event) => {
                // Leave the editor or selection focused for native Edit commands.
                if (event.button === 0) event.preventDefault();
              }}
              onClick={(event) => {
                const left = event.currentTarget.getBoundingClientRect().left;
                void desktopBridge()?.openWindowMenu?.(name, left).catch(() => undefined);
              }}
            >
              {t(name)}
            </button>
          ))}
        </nav>
      </div>
    </div>
  );
}

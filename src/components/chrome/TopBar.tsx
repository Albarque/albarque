"use client";
import { navigateClient } from "@/lib/client-navigation";
import type { AccountPlan } from "@/lib/account-plan";
import { PlanBadge } from "./PlanBadge";
import { ReleaseNotesBellButton } from "./ReleaseNotesSheet";
import { Moon, Sun, Monitor, Menu } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { usePreferences } from "../../lib/hooks/usePreferences";
export function TopBar({
  plan,
  menuLabel,
  menuPressed,
  onMenuClick,
  navigation,
  releaseNotes
}: {
  plan?: AccountPlan;
  /** The desktop page row; it brings its own spacer. */
  navigation?: ReactNode;
  menuLabel?: string;
  menuPressed?: boolean;
  onMenuClick: () => void;
  releaseNotes?: { label: string; hasNew: boolean; onClick: () => void };
}) {
  const t = useTranslations("common");
  const tPlan = useTranslations("accountPlan");
  const { resolved, theme, setTheme } = usePreferences();
  const cycle = () => {
    const next = theme === "light" ? "system" : theme === "system" ? "dark" : "light";
    setTheme(next);
  };
  return (
    <header className="om-brand-header">
      <button
        type="button"
        className="om-icon-button"
        data-guide-menu="true"
        aria-label={menuLabel ?? t("openMenu")}
        aria-pressed={menuPressed}
        onClick={onMenuClick}
      >
        <Menu size={20} />
      </button>
      <div className="om-brand-account">
        <Link
          href="/manager"
          onClick={event => {
            if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            navigateClient("/manager");
          }}
          className="om-brand-mark"
          aria-label={t("brandHome")}
        >
          <span className="om-brand-mark-icon" aria-hidden="true">
            <Image src="/brand/albarque-icon-192.png" alt="" width={28} height={28} priority />
          </span>
          <span>Albarque</span>
        </Link>
        <PlanBadge plan={plan} linked />

      </div>
      {navigation ?? <div className="om-brand-spacer" />}
      <div className="om-brand-actions">

        <button
          type="button"
          className="om-icon-button"
          aria-label={t("themeLabel", { theme })}
          aria-pressed={resolved === "dark"}
          onClick={cycle}
        >
          {theme === "light" ? <Sun size={18} /> : theme === "dark" ? <Moon size={18} /> : <Monitor size={18} />}
        </button>
      </div>
    </header>
  );
}

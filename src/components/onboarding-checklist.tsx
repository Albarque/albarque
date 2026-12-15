"use client";
import { CheckCircle2, ChevronDown, ChevronUp } from "lucide-react";
import { useTranslations } from "next-intl";
import type { OnboardingTodoItem } from "@/lib/types";
type OnboardingChecklistProps = {
  items: OnboardingTodoItem[];
  collapsed: boolean;
  onCollapse: () => void;
  onItemClick: (item: OnboardingTodoItem) => void;
  onShowConnections?: () => void;
};
export function OnboardingChecklist({
  items,
  collapsed,
  onCollapse,
  onItemClick,
  onShowConnections
}: OnboardingChecklistProps) {
  const t = useTranslations("setupGuide.card");
  const tConnections = useTranslations("bootstrap.connections");
  const remaining = items.filter((item) => !item.done).length;
  const total = items.length;
  const allDone = remaining === 0;

  if (collapsed) {
    return null;
  }

  return (
    <section aria-label={t("ariaLabel")} className="setup-guide-card">
      <header className="setup-guide-header">
        <div>
          <h3>{t("title")}</h3>
          <p className="quiet">
            {allDone
              ? t("allSet")
              : t("remaining", { remaining, total })}
          </p>
        </div>
        <div className="setup-guide-header-actions">
          <button
            aria-label={t("collapse")}
            className="setup-guide-icon-button"
            onClick={onCollapse}
            type="button"
          >
            <ChevronUp size={16} aria-hidden />
          </button>
        </div>
      </header>
      <ul className="setup-guide-list">
        {items.map((item) => (
          <li key={item.id}>
            <button
              className={item.done ? "setup-guide-item done" : "setup-guide-item"}
              disabled={item.done}
              onClick={() => onItemClick(item)}
              type="button"
            >
              <span className="setup-guide-item-check" aria-hidden>
                {item.done ? <CheckCircle2 size={18} /> : <span className="setup-guide-item-circle" />}
              </span>
              <span className="setup-guide-item-content">
                <span className="setup-guide-item-label">{item.label}</span>
                <span className="setup-guide-item-description">{item.description}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {onShowConnections && (
        <button className="secondary-button" onClick={onShowConnections} type="button">
          {tConnections("title")}
        </button>
      )}
    </section>
  );
}
type SetupGuideButtonProps = {
  onClick: () => void;
  pulse?: boolean;
  showGlow: boolean;
};
export function SetupGuideButton({ onClick, pulse, showGlow }: SetupGuideButtonProps) {
  const t = useTranslations("setupGuide.button");
  const className = [
    "secondary-button",
    "setup-guide-button",
    pulse ? "pulsing" : "",
    showGlow ? "teaching-glow" : ""
  ].filter(Boolean).join(" ");

  return (
    <div className="setup-guide-button-wrapper">
      <button
        aria-label={t("open")}
        className={className}
        onClick={onClick}
        type="button"
      >
        <ChevronDown size={15} aria-hidden />
        {t("label")}
      </button>
    </div>
  );
}

import { CalendarCheck, Check, ListTodo, MessageCircleQuestion, Reply, Sparkles } from "lucide-react";
import { getTranslations } from "next-intl/server";
const PREPARED_ACTIONS = [
  { key: "reply", icon: Reply },
  { key: "task", icon: ListTodo },
  { key: "calendar", icon: CalendarCheck }
] as const;
/**
 * Static, fictional composition of the email → Manager → approval loop.
 * It reuses the desk demo copy so all three locales stay in step, and
 * exposes one accessible label instead of the decorative card text.
 */
export async function LandingHeroVisual() {
  const t = await getTranslations("landing.desk");

  return (
    <figure className="landing-hero-visual" role="img" aria-label={t("previewLabel")} data-testid="landing-hero-visual">
      <div className="landing-hero-glow" aria-hidden />

      <div className="landing-hero-card landing-hero-card-email" aria-hidden>
        <div className="landing-hero-card-topline">
          <span>{t("inbox")}</span>
          <span>{t("today")}</span>
        </div>
        <div className="landing-hero-email">
          <span className="landing-hero-avatar">MC</span>
          <div>
            <p className="landing-hero-from">{t("from")}</p>
            <p className="landing-hero-subject">{t("subject")}</p>
            <p className="landing-hero-preview">{t("preview")}</p>
          </div>
        </div>
      </div>

      <div className="landing-hero-card landing-hero-card-manager" aria-hidden>
        <p className="landing-hero-card-label">
          <MessageCircleQuestion size={14} strokeWidth={2} />
          {t("manager.label")}
        </p>
        <p className="landing-hero-question">{t("manager.question")}</p>
        <p className="landing-hero-answer">
          <Sparkles size={14} strokeWidth={2} />
          <span>{t("manager.answer")}</span>
        </p>
      </div>

      <div className="landing-hero-card landing-hero-card-approve" aria-hidden>
        <p className="landing-hero-card-label">{t("stages.approve.status")}</p>
        <ul className="landing-hero-actions-list">
          {PREPARED_ACTIONS.map(({ key, icon: Icon }) => (
            <li key={key}>
              <Icon size={14} strokeWidth={2} />
              <span>{t(`actions.${key}`)}</span>
              {key === "calendar" ? <small>{t("records.calendar.value")}</small> : null}
            </li>
          ))}
        </ul>
        <p className="landing-hero-decision">
          <Check size={15} strokeWidth={2.6} />
          <span>{t("stages.approve.decision")}</span>
        </p>
      </div>
    </figure>
  );
}

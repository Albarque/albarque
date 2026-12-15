import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { CalendarDays, Mail } from "lucide-react";
export default async function ConnectorsSettingsPage() {
  const t = await getTranslations("settings.connectors");
  return (
    <div>
      <h2 className="om-section-title">{t("title")}</h2>
      <p className="om-hint" style={{ marginBottom: "var(--space-4)" }}>{t("description")}</p>
      <div className="om-connector-choice-grid">
        <Link href={"/settings/email" as never} className="om-card om-connector-choice">
          <Mail size={20} aria-hidden="true" />
          <strong>{t("email.title")}</strong>
          <span>{t("email.description")}</span>
        </Link>
        <Link href={"/settings/connectors/calendar" as never} className="om-card om-connector-choice">
          <CalendarDays size={20} aria-hidden="true" />
          <strong>{t("calendar.title")}</strong>
          <span>{t("calendar.description")}</span>
        </Link>
      </div>
    </div>
  );
}

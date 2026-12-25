"use client";
import { useTranslations } from "next-intl";
import { PhoneAccessSettings } from "@/components/settings/PhoneAccessSettings";
export default function PhoneSettingsPage() {
  const t = useTranslations("phoneAccess");
  return (
    <div className="om-settings-app">
      <h2 className="om-section-title">{t("pageTitle")}</h2>
      <p className="om-hint">{t("description")}</p>
      <div className="om-settings-group"><PhoneAccessSettings /></div>
    </div>
  );
}

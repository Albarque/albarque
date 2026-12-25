"use client";
import { useTranslations } from "next-intl";
import { BackgroundWorkStatus } from "@/components/settings/BackgroundWorkStatus";
import { DesktopAppSettings } from "@/components/settings/DesktopAppSettings";
export default function DesktopAppSettingsPage() {
  const t = useTranslations("desktopSettings");
  return (
    <div className="om-settings-app">
      <h2 className="om-section-title">{t("pageTitle")}</h2>
      <p className="om-hint">{t("pageDescription")}</p>
      <div className="om-settings-group"><DesktopAppSettings /><BackgroundWorkStatus /></div>
    </div>
  );
}

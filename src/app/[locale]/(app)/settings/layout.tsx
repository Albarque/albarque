"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { Route } from "next";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { WorkspacePageHeader } from "@/components/manager-workspace/page-header";
import { useManagesPhones } from "@/components/settings/phone-access-bridge";
import { settingsGroups } from "@/components/settings/settings-sections";
export default function SettingsLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const t = useTranslations("settings.layout");
  const managesPhones = useManagesPhones();
  const groups = settingsGroups().map((group) => ({ ...group, sections: group.sections.filter((section) => section.id !== "phone" || managesPhones) }));
  const sections = groups.flatMap((group) => group.sections);
  const path = pathname?.replace(/^\/(?:en|ja|zh-CN)(?=\/)/, "");
  const activeSection = sections.find(section =>
    path === section.href || (section.id === "email" && (
      path === "/settings/email" || path?.startsWith("/settings/connectors/")
    ))
  );

  return (
    <>
      <WorkspacePageHeader eyebrow={t("eyebrow")} title={t("title")} />
      <div className="om-main-scroll" tabIndex={0} aria-label={t("title")}>
        <div className="om-settings-layout">
          <label className="om-settings-section-picker">{t("eyebrow")}
            <select className="om-select" value={activeSection?.href ?? "/settings/account"}
              onChange={event => router.push(event.target.value as Route)}>
              {groups.map(group => (
                <optgroup key={group.id} label={t(`groups.${group.id}`)}>
                  {group.sections.map(section => <option key={section.id} value={section.href}>{t(`sections.${section.id}`)}</option>)}
                </optgroup>
              ))}
            </select>
          </label>
          <nav className="om-settings-nav" aria-label={t("eyebrow")}>
            {groups.map(group => (
              <div key={group.id} className="om-settings-nav-group" role="group" aria-labelledby={`settings-group-${group.id}`}>
                <div id={`settings-group-${group.id}`} className="om-settings-nav-heading">{t(`groups.${group.id}`)}</div>
                {group.sections.map((s) => (
                  <Link
                    key={s.id}
                    href={s.href as never}
                    className="om-settings-nav-link"
                    aria-current={activeSection === s ? "page" : undefined}
                  >
                    <span aria-hidden="true">{s.icon}</span>
                    {t(`sections.${s.id}`)}
                  </Link>
                ))}
              </div>
            ))}
          </nav>
          <div className="om-settings-content">{children}</div>
        </div>
      </div>
    </>
  );
}

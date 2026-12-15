"use client";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useClientPathname } from "@/lib/client-navigation";
import { HelpPopover } from "./HelpPopover";
// Only pages with mechanisms worth explaining get a header helper.
export const MENU_PAGE_HELP_PATHS = {
  "/manager": "manager",
  "/inbox": "inbox",
  "/knowledge": "knowledge",
  "/settings/email/drafting": "settingsEmailDrafting",
  "/settings/email/categories": "settingsEmailCategories"
} as const;
export type PageHelpKey = (typeof MENU_PAGE_HELP_PATHS)[keyof typeof MENU_PAGE_HELP_PATHS];
export function getMenuPageHelpKey(pathname: string | null | undefined): PageHelpKey | undefined {
  const path = pathname?.split(/[?#]/, 1)[0].replace(/^\/(?:en|ja|zh-CN)(?=\/|$)/, "").replace(/\/+$/, "");
  return path && Object.prototype.hasOwnProperty.call(MENU_PAGE_HELP_PATHS, path)
    ? MENU_PAGE_HELP_PATHS[path as keyof typeof MENU_PAGE_HELP_PATHS] : undefined;
}
export function PageHelp({ pathname: pathnameOverride }: { pathname?: string | null }) {
  const frameworkPathname = usePathname();
  const pathname = useClientPathname(frameworkPathname);
  const helpKey = getMenuPageHelpKey(pathnameOverride ?? pathname);
  return helpKey ? <PageHelpContent key={helpKey} helpKey={helpKey} /> : null;
}
function PageHelpContent({ helpKey }: { helpKey: PageHelpKey }) {
  const t = useTranslations("pageHelp");
  const page = `pages.${helpKey}` as const;
  const title = t(`${page}.title`);
  const tips: string[] = t.raw(`${page}.tips`);
  const tip = (index: number) => t.rich(`${page}.tips.${index}`, { b: chunks => <strong>{chunks}</strong> });
  return <HelpPopover label={t("button", { page: title })}>
    <h2>{title}</h2>
    {tips.length === 1 ? <p>{tip(0)}</p> : <ul>{tips.map((_, i) => <li key={i}>{tip(i)}</li>)}</ul>}
  </HelpPopover>;
}

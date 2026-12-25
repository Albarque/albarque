import { AlertTriangle, Bell, CreditCard, FileSignature, FolderPlus, Gauge, Globe, CircleHelp, Laptop, Mail, Palette, Server, Smartphone, Sparkles, User } from "lucide-react";
import type { ReactNode } from "react";
import { AlbatrossIcon } from "@/components/primitives/AlbatrossIcon";
import { isLocalMode } from "@/lib/local-user";
export type SettingsSection = { id: string; href: string; icon: ReactNode; only?: "local" | "hosted" };
export type SettingsGroup = { id: string; sections: SettingsSection[] };
/** Grouped the way a mail app's settings are: you, mail, AI, then the app itself. */
const GROUPS: SettingsGroup[] = [
  { id: "you", sections: [
    { id: "account", href: "/settings/account", icon: <User size={16} /> },

  ] },
  { id: "mail", sections: [
    { id: "email", href: "/settings/connectors", icon: <Mail size={16} /> },
    { id: "emailDrafting", href: "/settings/email/drafting", icon: <FileSignature size={16} /> },
    { id: "emailCategories", href: "/settings/email/categories", icon: <FolderPlus size={16} /> },

  ] },
  { id: "ai", sections: [



  ] },
  { id: "app", sections: [
    { id: "app", href: "/settings/app", icon: <Laptop size={16} />, only: "local" },
    { id: "phone", href: "/settings/phone", icon: <Smartphone size={16} />, only: "local" },
    { id: "help", href: "/settings/help", icon: <CircleHelp size={16} /> },
    { id: "appearance", href: "/settings/appearance", icon: <Palette size={16} /> },
    { id: "language", href: "/settings/language", icon: <Globe size={16} /> },
    { id: "plan", href: "/settings/plan", icon: <CreditCard size={16} />, only: "hosted" },
    { id: "danger", href: "/settings/danger", icon: <AlertTriangle size={16} /> },
  ] },
];
/** The sections this build shows: a local install has no plan, a hosted one no desktop app. */
export function settingsGroups(local = isLocalMode()): SettingsGroup[] {
  return GROUPS
    .map((group) => ({ ...group, sections: group.sections.filter((section) => !section.only || section.only === (local ? "local" : "hosted")) }))
    .filter((group) => group.sections.length > 0);
}

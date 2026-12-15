import { appLocales } from "../lib/preferences";
import { defineRouting } from "next-intl/routing";
export const routing = defineRouting({
  locales: appLocales,
  defaultLocale: "en",
  localePrefix: "never"
});

import type { Viewport } from "next";
import "./globals.css";
import { getLocale, getTranslations } from "next-intl/server";
import { NextIntlClientProvider } from "next-intl";
import ThemeInitScript from "../lib/theme-init-script";
import LocaleInitScript from "../lib/locale-init-script";
import NativeShellInitScript from "../lib/native-shell-init-script";
import { PreferencesProvider } from "../lib/hooks/usePreferences";
import { DesktopTitleBar } from "../components/chrome/DesktopTitleBar";
import { ToastProvider } from "../components/primitives/Toast";
import { getAlbarquePublicOrigin } from "../lib/host-routing";
import { DEFAULT_COLOR_THEME, getColorTheme } from "../lib/color-themes";
export async function generateMetadata() {
  const t = await getTranslations("metadata");
  return {
    metadataBase: new URL(getAlbarquePublicOrigin()),
    title: t("title"),
    description: t("description"),
    openGraph: {
      images: [{ url: "/opengraph-image.png", width: 1200, height: 630 }]
    },
    twitter: {
      card: "summary_large_image",
      images: ["/opengraph-image.png"]
    }
  };
}
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: getColorTheme(DEFAULT_COLOR_THEME).chrome.light },
    { media: "(prefers-color-scheme: dark)", color: getColorTheme(DEFAULT_COLOR_THEME).chrome.dark }
  ]
};
export default async function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>) {
  const locale = await getLocale();
  return (
    <html lang={locale} suppressHydrationWarning>
      <head>
        <ThemeInitScript />
        <LocaleInitScript />
        <NativeShellInitScript />
      </head>
      <body>
        <NextIntlClientProvider>
          <DesktopTitleBar />
          <PreferencesProvider>
            <ToastProvider>{children}</ToastProvider>
          </PreferencesProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}

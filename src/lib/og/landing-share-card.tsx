import { ImageResponse } from "next/og";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { appRoot } from "@/lib/server/app-root";
import enMessages from "@/messages/en.json";
import jaMessages from "@/messages/ja.json";
import zhMessages from "@/messages/zh-CN.json";
import type { AppLocale } from "@/lib/preferences";
export const SHARE_CARD_SIZE = { width: 1200, height: 630 } as const;
const SHARE_IMAGE_PATHS: Record<AppLocale, string> = {
  en: "/opengraph-image.png",
  ja: "/opengraph-image-ja.png",
  "zh-CN": "/opengraph-image-zh-CN.png"
};
const OG_LOCALES: Record<AppLocale, string> = {
  en: "en_US",
  ja: "ja_JP",
  "zh-CN": "zh_CN"
};
const LANDING_COPY = {
  en: enMessages.landing,
  ja: jaMessages.landing,
  "zh-CN": zhMessages.landing
} satisfies Record<AppLocale, unknown>;
// Display serif matches the website headline; the sans face covers the
// brand name, eyebrow and subtitle. CJK families also carry Latin glyphs.
const FONT_FAMILIES: Record<AppLocale, { serif: string; sans: string }> = {
  en: { serif: "Fraunces", sans: "Noto Sans" },
  ja: { serif: "Noto Serif JP", sans: "Noto Sans JP" },
  "zh-CN": { serif: "Noto Serif SC", sans: "Noto Sans SC" }
};
type Fetcher = (input: string) => Promise<Pick<Response, "ok" | "status" | "text" | "arrayBuffer">>;
type LoadedFont = { name: string; data: ArrayBuffer; weight: 400 | 500 | 600 | 700; style: "normal" };
export function landingShareImagePath(locale: AppLocale) {
  return SHARE_IMAGE_PATHS[locale];
}
export function openGraphLocale(locale: AppLocale) {
  return OG_LOCALES[locale];
}
export function landingShareCopy(locale: AppLocale) {
  const landing = LANDING_COPY[locale];
  return { eyebrow: landing.hero.eyebrow, title: landing.hero.title, subtitle: landing.hero.subtitle };
}
/**
 * Loads only the glyphs the card needs from the Google Fonts CSS API, which
 * serves TrueType (the format the image renderer reads) for these requests.
 */
export async function fetchSubsetFont(family: string, weight: LoadedFont["weight"], text: string, fetcher: Fetcher = fetch): Promise<LoadedFont> {
  const glyphs = [...new Set(text)].join("");
  const cssUrl = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family).replace(/%20/g, "+")}:wght@${weight}&text=${encodeURIComponent(glyphs)}`;
  const css = await fetcher(cssUrl);
  if (!css.ok) throw new Error(`Font CSS ${family} ${weight}: HTTP ${css.status}`);
  const source = /src:\s*url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)\s*format\('(?:truetype|opentype)'\)/.exec(await css.text());
  if (!source) throw new Error(`Font CSS ${family} ${weight}: no TrueType source`);
  const file = await fetcher(source[1]);
  if (!file.ok) throw new Error(`Font file ${family} ${weight}: HTTP ${file.status}`);
  return { name: family, data: await file.arrayBuffer(), weight, style: "normal" };
}
async function loadFonts(locale: AppLocale, copy: ReturnType<typeof landingShareCopy>, fetcher?: Fetcher) {
  const { serif, sans } = FONT_FAMILIES[locale];
  const sansText = `Albarque${copy.eyebrow}${copy.subtitle}`;
  return Promise.all([
    fetchSubsetFont(serif, locale === "en" ? 500 : 600, copy.title, fetcher),
    fetchSubsetFont(sans, 400, sansText, fetcher),
    fetchSubsetFont(sans, 700, sansText, fetcher)
  ]);
}
export async function renderLandingShareCard(locale: AppLocale, fetcher?: Fetcher) {
  let cardLocale = locale;
  let fonts: LoadedFont[] | undefined;
  try {
    fonts = await loadFonts(locale, landingShareCopy(locale), fetcher);
  } catch (error) {
    // Without CJK glyphs the card would render empty boxes; an English card
    // with the built-in font is the safer share preview.
    console.warn(`[og] ${locale} share card fonts unavailable, using the English card:`, error);
    cardLocale = "en";
    fonts = undefined;
  }

  const copy = landingShareCopy(cardLocale);
  const families = fonts ? FONT_FAMILIES[cardLocale] : undefined;
  const icon = await readFile(join(appRoot(), "public", "brand", "albarque-icon-512.png"));
  const iconDataUri = "data:image/png;base64," + icon.toString("base64");

  return new ImageResponse(
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        width: "100%",
        height: "100%",
        padding: "64px 80px",
        backgroundColor: "#10231d",
        backgroundImage: "radial-gradient(circle at 92% 8%, rgba(196, 108, 68, 0.45), rgba(16, 35, 29, 0) 52%), radial-gradient(circle at 0% 100%, rgba(45, 100, 83, 0.7), rgba(16, 35, 29, 0) 55%)",
        color: "#f4f1e8",
        fontFamily: families?.sans
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
        <div style={{ width: 60, height: 60, borderRadius: 14, backgroundImage: "url(" + iconDataUri + ")", backgroundSize: "cover" }} />
        <div style={{ fontSize: 32, fontWeight: 700 }}>Albarque</div>
      </div>
      <div style={{ display: "flex", flexDirection: "column" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 26, color: "#e6a681", fontSize: 22, fontWeight: 700, letterSpacing: cardLocale === "en" ? 2 : 1, textTransform: cardLocale === "en" ? "uppercase" : "none" }}>
          <div style={{ width: 34, height: 2, backgroundColor: "#e6a681" }} />
          {copy.eyebrow}
        </div>
        <div style={{ maxWidth: 980, fontFamily: families?.serif, fontSize: cardLocale === "en" ? 74 : 70, fontWeight: cardLocale === "en" ? 500 : 600, lineHeight: cardLocale === "en" ? 1.04 : 1.2, letterSpacing: cardLocale === "en" ? -1.5 : 0 }}>
          {copy.title}
        </div>
      </div>
      <div style={{ maxWidth: 940, color: "#b6c6bd", fontSize: 25, fontWeight: 400, lineHeight: 1.5 }}>
        {copy.subtitle}
      </div>
    </div>,
    { ...SHARE_CARD_SIZE, fonts }
  );
}

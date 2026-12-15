import { renderLandingShareCard } from "@/lib/og/landing-share-card";
export const dynamic = "force-static";
export const runtime = "nodejs";
// A route handler (not the metadata file convention) because the top-level
// [locale] dynamic segment swallows root metadata image routes. The card
// mirrors the landing hero copy; see src/lib/og/landing-share-card.tsx.
export async function GET() {
  return renderLandingShareCard("zh-CN");
}

import type { MetadataRoute } from "next";
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Albarque",
    short_name: "Albarque",
    description: "A private desk for relationship-driven work.",
    start_url: "/",
    display: "standalone",
    background_color: "#faf5ec",
    theme_color: "#a84a27",
    related_applications: [
      { platform: "play", id: "com.albarque.app", url: "https://play.google.com/store/apps/details?id=com.albarque.app" }
    ],
    icons: [
      { src: "/brand/albarque-icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/brand/albarque-icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" }
    ]
  };
}

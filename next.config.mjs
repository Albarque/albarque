import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import createNextIntlPlugin from "next-intl/plugin";
import nextConstants from "next/constants.js";

function resolveAppBuildId() {
  const fromEnv =
    process.env.NEXT_PUBLIC_APP_BUILD_ID ||
    process.env.VERCEL_DEPLOYMENT_ID ||
    process.env.VERCEL_GIT_COMMIT_SHA;
  if (fromEnv && fromEnv.trim()) return fromEnv.trim();
  try {
    return execSync("git rev-parse HEAD", { encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

const appBuildId = resolveAppBuildId();
// Release notes show the notes up to this version (src/lib/release-notes). Dev builds set it before building.
const appVersion = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).version;
const projectRoot = dirname(fileURLToPath(import.meta.url));
const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

/** @type {import('next').NextConfig} */
const nextConfig = {
  typedRoutes: true,
  env: {
    NEXT_PUBLIC_APP_BUILD_ID: appBuildId,
    NEXT_PUBLIC_APP_VERSION: appVersion,
    // The browser bundle learns local mode at build time (src/lib/local-user.ts).
    NEXT_PUBLIC_ALBARQUE_LOCAL: process.env.ALBARQUE_DATABASE === "local" ? "1" : ""
  },
  outputFileTracingRoot: projectRoot,
  // The desktop app serves its files from a read-only package, so the image
  // optimiser cannot write its cache there (ENOTDIR at start). Local images
  // gain nothing from it anyway.
  images: { unoptimized: process.env.ALBARQUE_DATABASE === "local" },
  // PGlite loads its WASM and extension bundles from its own package folder.
  // exceljs pulls in unzipper, whose optional S3 reader requires
  // @aws-sdk/client-s3; bundling would fail on that unused import.
  serverExternalPackages: ["@electric-sql/pglite", "@electric-sql/pglite-pgvector", "exceljs", "@napi-rs/canvas", "sharp"],
  outputFileTracingIncludes: {
    // The PDF worker and the statement parser load unpdf by file path, outside Next's module graph.
    "/*": [
      "desktop/pdf-extraction-worker.mjs", "desktop/statement-pdf-child.mjs", "desktop/statement-pdf-process.mjs",
      "node_modules/@napi-rs/canvas*/**/*", "node_modules/unpdf/package.json", "node_modules/unpdf/dist/*.mjs",
    ],
    ...Object.fromEntries(
      ["inbox", "projects", "calendar", "manager"].map(route => [
        "/\\[locale\\]/" + route, [".next/react-loadable-manifest.json"]
      ])
    ),
  },
  async headers() {
    // A disposable guide document cannot contact APIs/providers, submit forms or embed pages.
    const value = "connect-src 'none'; form-action 'none'; object-src 'none'; frame-src 'none'; frame-ancestors 'self'; base-uri 'self'";
    const guideHeaders = ["/product-guide", "/:locale(en|ja|zh-CN)/product-guide"].map(source => ({ source, headers: [
      { key: "Content-Security-Policy", value }, { key: "Cache-Control", value: "no-store" },
      { key: "X-Robots-Tag", value: "noindex, nofollow" }
    ] }));
    const versionHeaders = [
      {
        source: "/version.json",
        headers: [{ key: "Cache-Control", value: "public, max-age=60, must-revalidate" }]
      }
    ];
    const apiBuildHeaders = appBuildId
      ? [{ source: "/api/:path*", headers: [{ key: "X-App-Build", value: appBuildId }] }]
      : [];
    return [...guideHeaders, ...versionHeaders, ...apiBuildHeaders];
  }
};

export default async function config(phase) {
  if (phase !== nextConstants.PHASE_PRODUCTION_BUILD) return withNextIntl(nextConfig);

  // Next's route traces find the worker file, but not the dependencies loaded
  // by its separate Node entry point. Trace that entry explicitly for hosted builds.
  const { default: { nodeFileTrace } } = await import("next/dist/compiled/@vercel/nft/index.js");
  const worker = new URL("./src/lib/email-css-inliner.mjs", import.meta.url);
  const { fileList, warnings } = await nodeFileTrace([fileURLToPath(worker)], { base: projectRoot });
  if (warnings.size) throw new AggregateError(warnings, "Unable to trace email CSS worker");
  return withNextIntl({
    ...nextConfig,
    outputFileTracingIncludes: { ...nextConfig.outputFileTracingIncludes, "/*": [...fileList].map(file => "./" + file) }
  });
}

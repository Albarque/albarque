import { readFileSync } from "node:fs";
import { join } from "node:path";
import { preload } from "react-dom";
import { appRoot } from "@/lib/server/app-root";
// Direct entry requests can download the active surface during shell startup.
export function preloadPrimarySurface(importPath: string) {
  let manifest: Record<string, { files: string[] }>;
  try {
    manifest = JSON.parse(readFileSync(join(appRoot(), ".next", "react-loadable-manifest.json"), "utf8"));
  } catch {
    // Some build modes omit the manifest. The client loader still runs.
    return;
  }
  const entry = manifest[`components/manager-workspace/primary-surface-loaders.ts -> ${importPath}`];
  const deployment = process.env.NEXT_DEPLOYMENT_ID;
  for (const file of entry?.files ?? []) {
    if (file.endsWith(".js")) {
      preload("/_next/" + file + (deployment ? "?dpl=" + encodeURIComponent(deployment) : ""), { as: "script" });
    }
  }
}

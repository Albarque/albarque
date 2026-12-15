import { validateManifest, type ExtensionManifest } from "@/lib/extensions/manifest";
import { expensesExtension } from "@/lib/extensions/bundled/expenses";
import { nutritionExtension } from "@/lib/extensions/bundled/nutrition";
import { workoutExtension } from "@/lib/extensions/bundled/workout";
import { diaryExtension } from "@/lib/extensions/bundled/diary";
/**
 * The extensions this build of Albarque offers. Phase 0 ships Official ones
 * inside the app; the signed index from albarque.com joins this list later.
 * Every package is validated exactly as an outside one would be.
 */
const BUNDLED: unknown[] = [nutritionExtension, expensesExtension, diaryExtension, workoutExtension];
/**
 * Extensions still being built. Development, dev and preview builds offer
 * them; a stable release (a plain version such as 0.1.6, built for
 * production) leaves them out of the store until they are ready. Remove an
 * id here when its extension ships in a stable release.
 */
const UNRELEASED = new Set<string>([workoutExtension.id]);
/** Whether this build is a stable release, which offers only released extensions. */
export function isStableBuild(version = process.env.NEXT_PUBLIC_APP_VERSION, nodeEnv = process.env.NODE_ENV) {
  return nodeEnv === "production" && /^\d+\.\d+\.\d+$/.test(version ?? "");
}
let catalog: Map<string, ExtensionManifest> | undefined;
export function extensionCatalog(): Map<string, ExtensionManifest> {
  catalog ??= new Map(BUNDLED.map((entry) => validateManifest(entry))
    .filter((manifest) => !(isStableBuild() && UNRELEASED.has(manifest.id)))
    .map((manifest) => [manifest.id, manifest]));
  return catalog;
}
export function catalogExtension(id: string): ExtensionManifest | undefined {
  return extensionCatalog().get(id);
}

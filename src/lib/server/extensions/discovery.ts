import { richTextPlain } from "@/lib/extensions/journal";
import type { ExtensionCompanion } from "@/lib/extensions/manifest";
import type { RecordData } from "@/lib/extensions/records";
import { catalogExtension } from "./catalog";
import { extensionState, type ExtensionContext } from "./runtime";
import { getInstall } from "./store";

export function isOwnerEntry(mapping: ExtensionCompanion, data: RecordData) {
  const fields = mapping.fields;
  const privacy = data[fields.private];
  // The store normalizes omitted optional fields to null. Authorship must be explicit.
  return data[fields.author] === "you" && (privacy == null || privacy === false)
    && (data[fields.status] == null || data[fields.status] === "kept");
}
export function ownerText(mapping: ExtensionCompanion, data: RecordData) {
  if (!isOwnerEntry(mapping, data)) return "";
  return richTextPlain(data[mapping.fields.text], 8000).trim();
}

// Recheck the live installation and the owner’s grant before a manual preview or export.
export async function canReadCreationSource(context: ExtensionContext) {
  const { manifest, install, records } = context;
  const mapping = manifest.companion;
  const live = catalogExtension(manifest.id);
  if (!live || !mapping || !live.discovery || !manifest.discovery ||
      manifest.id !== install.extensionId || extensionState(live, install) !== "ready" ||
      live.discovery.version !== 1 || live.discovery.purpose !== "companion" ||
      ((!live.discovery.today || !manifest.discovery.today ||
        live.discovery.today.photoField !== manifest.discovery.today.photoField)) ||
      live.discovery.output !== "owner-text" || live.version !== manifest.version ||
      live.schemaVersion !== manifest.schemaVersion || live.companion?.collection !== mapping.collection ||
      !install.settings.companion?.learning || install.settings.lock) return false;
  const current = await getInstall(records.userId, manifest.id, records.db);
  return !!current && current.installedAt === install.installedAt &&
    current.extensionId === manifest.id && current.schemaVersion === live.schemaVersion &&
    current.version === install.version && extensionState(live, current) === "ready" &&
    !current.settings.lock && current.settings.companionRevision === install.settings.companionRevision && current.settings.companion?.learning === true;
}

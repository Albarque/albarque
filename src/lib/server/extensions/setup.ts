import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdmin } from "@/lib/server/supabase-admin";
import { accessKey, canLink, NUTRITION, partnerId, WORKOUT, type SetupChoice } from "@/lib/extensions/access";
import { EXPENSE_BOOK } from "@/lib/extensions/bills";
import { companionPatch, companionSettings } from "@/lib/extensions/companion";
import { hasAssistant } from "@/lib/extensions/edition";
import { checkRecord } from "@/lib/extensions/records";
import type { ExtensionManifest } from "@/lib/extensions/manifest";
import { catalogExtension } from "./catalog";
import { isUnlocked } from "./lock";
import { extensionState } from "./runtime";
import { ExtensionError, ExtensionRecords, getInstall, installExtension, oneAtATime, updateSettings, type ExtensionInstall } from "./store";
function setupRecord(manifest: ExtensionManifest, choice: SetupChoice) {
  if (choice.initial === undefined) return;
  const id = manifest.id === NUTRITION ? "profile" : [WORKOUT, EXPENSE_BOOK].includes(manifest.id) ? "settings" : "";
  const collection = manifest.collections.find(c => c.id === id && c.single);
  if (!collection) throw new ExtensionError("invalid");
  const checked = checkRecord(collection, choice.initial);
  if (!checked.ok) throw new ExtensionError("invalid", checked.problems);
  if (manifest.id === EXPENSE_BOOK && !checked.value.currency) throw new ExtensionError("invalid");
  return { id, data: checked.value };
}
// Keep seed records out of the public install listing. A failed seed leaves a resumable,
// inactive install. A reinstall never overwrites a retained profile or budget.
export async function configureExtension(request: Pick<NextRequest, "cookies">, userId: string, manifest: ExtensionManifest,
  choice: SetupChoice, pin: boolean, timeZone?: string, db: SupabaseClient = createSupabaseAdmin()) {
  if (!choice || choice.version !== manifest.version || typeof choice.read !== "boolean" || typeof choice.log !== "boolean" ||
      (choice.chat !== undefined && typeof choice.chat !== "boolean"))
    throw new ExtensionError("needs_consent");
  const id = manifest.id;
  return oneAtATime("setup:" + userId + ":" + id, async () => {
    const prior = await getInstall(userId, id, db);
    const fresh = !prior || !!prior.settings.pendingSetup;
    if (prior && !isUnlocked(request, userId, prior)) throw new ExtensionError("locked");
    if ((prior ? accessKey(prior) : null) !== choice.expected && !(prior?.settings.pendingSetup && choice.expected === null))
      throw new ExtensionError("needs_consent");
    const seed = fresh ? setupRecord(manifest, choice) : undefined;
    const settings: ExtensionInstall["settings"] = {};
    if (manifest.companion) {
      const patch = companionPatch(choice.companion);
      if (!patch || patch.learning !== choice.read ||
          (choice.includeEarlier !== undefined && typeof choice.includeEarlier !== "boolean") ||
          (choice.includeEarlierChat !== undefined && typeof choice.includeEarlierChat !== "boolean")) throw new ExtensionError("invalid");
      const previous = prior?.settings.companion;
      settings.companion = companionSettings({ ...previous, ...patch,
        chatReadingSince: choice.includeEarlierChat === true ? null :
          previous?.chatSearch && (previous.chatReadingSince || choice.includeEarlierChat !== false) ?
            previous.chatReadingSince : new Date().toISOString(),
      });
      // While reading is enabled, a missing cutoff means history was included. Omission keeps that choice.
      if (choice.includeEarlier === true && patch.learning) delete settings.companion.readingSince;
      else if (!previous?.learning || (choice.includeEarlier === false && !previous.readingSince))
        settings.companion.readingSince = new Date().toISOString();
      settings.companionRevision = (prior?.settings.companionRevision ?? 0) + 1;
    } else {
      const read = choice.read && manifest.permissions.includes("ai");
      // Older clients have one switch. Off must still revoke both grants,
      // while an omitted chat choice cannot restore an explicit chat denial.
      const separate = !!manifest.context || manifest.permissions.includes("mail.match");
      const chat = separate ? (choice.chat ?? (read && prior?.settings.access?.chat !== false)) && manifest.permissions.includes("ai") : read;
      settings.access = { read, ...(separate && { chat }), log: chat && choice.log, revision: randomUUID() };
      if (choice.partner) {
        const other = catalogExtension(partnerId(id) ?? "");
        const assistant = hasAssistant(manifest);
        const partner = other && await getInstall(userId, other.id, db);
        if ((assistant && !chat) || !other || !partner?.settings.access || !canLink(partner, assistant) || accessKey(partner) !== choice.partner ||
          extensionState(other, partner) !== "ready" || partner.version !== other.version || prior?.settings.lock)
          throw new ExtensionError("needs_consent");
        settings.access.partner = choice.partner;
      }
    }
    const installed = prior ?? await installExtension(userId, manifest, { timeZone, pin,
      fresh: seed ? { pendingSetup: true } : settings }, db);
    if (!prior && !seed) return installed;
    if (seed) {
      const records = new ExtensionRecords(userId, manifest, db);
      if (!await records.single(seed.id)) await records.insert(seed.id, seed.data, { key: "setup:" + seed.id });
    }
    return updateSettings(userId, id, db, (current, live) => {
      if (accessKey(live) !== accessKey(installed)) throw new ExtensionError("needs_consent");
      if (!isUnlocked(request, userId, live)) throw new ExtensionError("locked");
      return { ...current, ...settings, pendingSetup: false, ...(timeZone ? { timeZone } : {}) };
    }, { version: manifest.version, schema_version: manifest.schemaVersion, granted_permissions: manifest.permissions,
      ...(fresh ? { enabled: true, pinned: pin } : {}) }, installed.installedAt);
  });
}

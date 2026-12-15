import type { ExtensionInstall } from "@/lib/server/extensions/store";
import type { CompanionSettings } from "./companion";
import type { RecordData } from "./records";
export const NUTRITION = "org.albarque.nutrition";
export const WORKOUT = "org.albarque.workout";
export const ACTIVITY_REVIEWS_PER_HOUR = 6;
export const partnerId = (id: string) => id === WORKOUT ? NUTRITION : id === NUTRITION ? WORKOUT : undefined;
export type AlbaAccess = {
  /** Extension processing outside chat. Legacy installs used it for both. */
  read: boolean;
  chat?: boolean;
  log: boolean;
  revision: string;
  // The other installation and permission revision explicitly reviewed by the owner.
  partner?: string;
};
export type SetupChoice = {
  version: string;
  expected: string | null;
  read: boolean;
  chat?: boolean;
  log: boolean;
  partner?: string;
  includeEarlier?: boolean;
  includeEarlierChat?: boolean;
  companion?: Partial<CompanionSettings>;
  initial?: RecordData;
};
export function readAccess(value: unknown): AlbaAccess | undefined {
  if (value === undefined) return undefined; // Existing installations retain their previous access.
  const x = value as Partial<AlbaAccess> | null;
  const chat = x?.chat === undefined ? x?.read === true : x.chat === true;
  return { read: x?.read === true, ...(x?.chat !== undefined && { chat }), log: chat && x?.log === true,
    revision: typeof x?.revision === "string" ? x.revision : "invalid",
    ...(typeof x?.partner === "string" ? { partner: x.partner } : {}) };
}
export function accessKey(install: ExtensionInstall) {
  return JSON.stringify([install.extensionId, install.installedAt, install.version,
    install.settings?.access?.revision, install.settings?.companionRevision ?? 0]);
}
export function chatRead(access?: AlbaAccess) {
  return access?.chat ?? access?.read ?? true;
}
export function canAsk(install: ExtensionInstall) {
  return install.enabled && !install.settings.lock && !install.settings.lockSummary &&
    !install.settings.pendingSetup && chatRead(install.settings.access);
}
export function linked(a: ExtensionInstall, b: ExtensionInstall) {
  return partnerId(a.extensionId) === b.extensionId && canAsk(a) && canAsk(b) &&
    (a.settings.access?.partner === accessKey(b) || b.settings.access?.partner === accessKey(a));
}

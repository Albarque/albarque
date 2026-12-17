import type { DiscoveryOption, DiscoverySource } from "@/lib/discovery";
/**
 * The source presets offered for automatic suggestions, and which preset the
 * current choices match. Plain module: the Watch settings read it.
 */

const recommendedSources: readonly DiscoverySource[] = ["calendar", "task", "plan"];
const allPresetSources: readonly DiscoverySource[] = [...recommendedSources, "email", "note", "memory", "file"];
export const watchModes = ["off", "recommended", "all"] as const;
export type WatchMode = typeof watchModes[number];
export type WatchPresets = Record<Exclude<WatchMode, "off">, DiscoverySource[]>;

/** The sources the owner can choose now, in the given order. */
export function availableSources(sources: readonly DiscoverySource[], options: DiscoveryOption[]) {
  return sources.filter(source => options.some(option => option.source === source));
}
export function sameSources(left: DiscoverySource[], right: DiscoverySource[]) {
  return left.length === right.length && left.every(source => right.includes(source));
}
/** Each preset's sources, limited to the offered options. */
export function watchPresets(options: DiscoveryOption[]): WatchPresets {
  return { recommended: availableSources(recommendedSources, options), all: availableSources(allPresetSources, options) };
}
/** The sources a mode selects. */
export const presetSources = (mode: WatchMode, presets: WatchPresets): DiscoverySource[] => mode === "off" ? [] : presets[mode];
/**
 * The preset the choices match, checked in `watchModes` order. Earlier
 * suggestions and revisits are not part of any preset, so either makes the
 * choice custom. Only the presets passed are matched.
 */
export function watchMode(sources: DiscoverySource[], presets: Partial<WatchPresets>, { history, revisits }: { history: boolean; revisits: boolean }): WatchMode | "custom" {
  if (!sources.length) return "off";
  if (history || revisits) return "custom";
  return watchModes.find(mode => {
    const preset = mode !== "off" && presets[mode];
    return !!preset && sameSources(sources, preset);
  }) ?? "custom";
}

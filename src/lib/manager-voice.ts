import type { AgentVoicePreset } from "./types";
// Keep these stored IDs compatible with existing workspaces.
export const managerVoicePresets = [
  "strict_professional",
  "warm_friend",
  "creative_partner",
  "sharp_manager",
  "calm_operator",
] as const satisfies readonly AgentVoicePreset[];
export function resolveManagerVoice(preset: unknown): AgentVoicePreset {
  return managerVoicePresets.find((known) => known === preset) ?? "calm_operator";
}

import type { CanonicalMemorySection } from "./types";
export const SINGLE_AGENTS_TITLE = "AGENTS.md";
export const LEGACY_CANONICAL_ROOT_TITLES = [
  "IDENTITY.md",
  "SOUL.md",
  "USER.md",
  "TOOLS.md",
  "HEARTBEAT.md",
  "MEMORY.md"
] as const;
export const singleAgentsSections: Array<{
  section: CanonicalMemorySection;
  label: string;
  description: string;
}> = [
  { section: "manager_identity", label: "Manager identity", description: "Who Alba is and what role it plays for the user." },
  { section: "communication_style", label: "Communication style", description: "Voice, tone, reply style, and user-facing preferences." },
  { section: "operating_rules", label: "Operating rules", description: "Durable rules for behavior, approval, privacy, and execution." },
  { section: "user_profile", label: "User profile", description: "Stable facts about the user, business, audience, and goals." },
  { section: "preferences", label: "Preferences", description: "Durable preferences, boundaries, and working style." },
  { section: "tools", label: "Tools & Connections", description: "Tool conventions and connector-relevant memory." },
  { section: "durable_memory", label: "Durable Memory", description: "Long-lived decisions, commitments, context, and relationship facts." },
  { section: "routines", label: "Routines", description: "Explicit standing checks and recurring reminders." }
];
export function isSingleAgentsTitle(title: string) {
  return title.trim().toLowerCase() === SINGLE_AGENTS_TITLE.toLowerCase();
}
export function isLegacyCanonicalRootTitle(title: string) {
  const lower = title.trim().toLowerCase();
  return LEGACY_CANONICAL_ROOT_TITLES.some((legacyTitle) => legacyTitle.toLowerCase() === lower);
}
export function normalizeCanonicalMemorySection(section: string): CanonicalMemorySection {
  if (section === "about_you") return "user_profile";
  if (section === "manager_instructions") return "operating_rules";
  if (singleAgentsSections.some((item) => item.section === section)) {
    return section as CanonicalMemorySection;
  }
  return "durable_memory";
}

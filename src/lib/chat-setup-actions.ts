import type { AgentSetupAction, ChatMessage } from "./types";
const DEFAULT_CONNECT_EMAIL_LABEL = "Set up email";
export function inlineActionForSetupAction(
  setupAction: AgentSetupAction | undefined
): ChatMessage["inlineAction"] | undefined {
  if (!setupAction || setupAction.kind !== "connect_email") {
    return undefined;
  }

  const label = setupAction.label?.trim() || DEFAULT_CONNECT_EMAIL_LABEL;

  return {
    kind: "connect_email",
    label,
    ...(setupAction.provider ? { provider: setupAction.provider } : {})
  };
}

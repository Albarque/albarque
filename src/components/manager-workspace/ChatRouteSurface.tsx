"use client";
import { ManagerConversationSurface } from "./ManagerConversationSurface";
import { AiFeatureNotice, useAiCapabilities } from "./AiFeatureNotice";
export function ChatRouteSurface({ active = true }: { active?: boolean } = {}) {
  const ai = useAiCapabilities();
  return <ManagerConversationSurface active={active} notice={<AiFeatureNotice ai={ai} />} />;
}
export function UpdatesRouteSurface({ active = true }: { active?: boolean }) {
  const ai = useAiCapabilities();
  return <ManagerConversationSurface updatesOnly active={active} notice={<AiFeatureNotice ai={ai} />} />;
}

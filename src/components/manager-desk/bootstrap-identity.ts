import { ASSISTANT_NAME } from "@/lib/assistant-name";
import type { BootstrapAnswers } from "@/lib/types";
// Names saved by older versions are ignored: the assistant is always Alba.
export function resolveBootstrapAgentName(_answers?: BootstrapAnswers) {
  return ASSISTANT_NAME;
}

/** A catalog provider id, such as "openai" or "opencode-go", or "compatible" for an address the user enters. */
export type LocalAiProvider = string;
/**
 * The tasks, as workflow groups (llm-workflow-groups.ts), that may use their
 * own model. Every other workflow uses the main model.
 */
export const TASK_MODEL_GROUPS = ["manager", "email_assistance", "inbox", "work"] as const;
export type TaskModelGroup = (typeof TASK_MODEL_GROUPS)[number];
export type TaskModels = Partial<Record<TaskModelGroup, string>>;
export type LocalAiStatus =
  | { configured: false }
  | {
    configured: true; provider: LocalAiProvider; providerName: string | null; baseUrl: string; model: string; taskModels: TaskModels;
    /** From the catalog: false when the model can't call tools, null when the catalog doesn't list it. */
    toolCall: boolean | null;
    noTrainingConfirmed?: boolean; keyHint: string | null; health: string; checkedAt: string | null; errorCode: string | null;
  };

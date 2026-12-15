export type SuggestionDuplicateGroup = {
  id: string;
  version: number;
  state: "unresolved" | "same" | "separate";
  leaderId: string;
  explanation: string;
  savedRecords?: Array<{id: string; title: string; updatedAt: string; value: Record<string, unknown>}>;
  members: Array<{
    id: string;
    title: string;
    updatedAt: string;
    status: string;
    sources?: Array<{id: string; label: string; sourceKey: string; sourceId: string; emailMessageId?: string}>;
    evidence?: string[];
    description?: {
      kind: string;
      value: Record<string, unknown>;
      aliases: string[];
      identifiers: string[];
      context: string;
      sources: string[];
    };
  }>;
};
export type SuggestionValueConflict = {field: string; existingValue: unknown; incomingValue: unknown};

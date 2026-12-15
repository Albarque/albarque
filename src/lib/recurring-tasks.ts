export const recurringSourceOptions = ["web", "email", "knowledge"] as const;
export type RecurringSourceOption = typeof recurringSourceOptions[number];
// A canonical value keeps source changes part of the existing schedule revision and run snapshot.
const recurringSources = [
  "web", "email", "knowledge", "web+email", "web+knowledge", "email+knowledge", "web+email+knowledge",
] as const;
export type RecurringTaskSource = typeof recurringSources[number];
export function recurringSourceHas(source: RecurringTaskSource | undefined, option: RecurringSourceOption) {
  return (source ?? "web").split("+").includes(option);
}
export function recurringSourceValue(options: RecurringSourceOption[]) {
  return recurringSources.find(source => source === recurringSourceOptions.filter(option => options.includes(option)).join("+"));
}
export type RecurringTaskDefinition = {
  interestAlert?: boolean;
  runImmediately?: boolean;
  referenceFileIds?: string[];
  source?: RecurringTaskSource;
  title: string;
  query: string;
  timeZone: string;
  localTime: string;
  weekdays: number[];
};
export type RecurringContextSource = { id: string; kind: "note" | "file" | "memory"; title: string; quote: string };
export function recurringKnowledgeHref(kind: RecurringContextSource["kind"], id: string) {
  const route = { file: "/knowledge?view=files&file=", note: "/knowledge?view=notes&note=", memory: "/knowledge?view=memory&memoryEntry=" };
  return route[kind] + encodeURIComponent(id);
}
export type RecurringTaskMatch = {
  url: string;
  title: string;
  snippet: string;
  sourceRead?: "page" | "search";
  summary?: string;
  recommendation?: string;
  contextSources?: RecurringContextSource[];
};
export type RecurringTaskRun = {
  source?: RecurringTaskSource;
  report?: string;
  id: string;
  created_at: string;
  outcome: "running" | "baseline" | "matched" | "empty" | "failed" | "cancelled";
  matches: RecurringTaskMatch[];
};
export type RecurringTask = {
  interest_alert?: boolean;
  reference_file_ids?: string[];
  referenceFiles?: { id: string; title: string }[];
  source?: RecurringTaskSource;
  id: string;
  revision: number;
  title: string;
  query: string;
  time_zone: string;
  local_time: string;
  weekdays: number[];
  paused: boolean;
  next_due_at: string;
  requested_at: string | null;
  next_manual_run_at?: string;
  latest_run?: RecurringTaskRun;
  previous_runs?: RecurringTaskRun[];
};
export const maxRecurringReferenceFiles = 5;

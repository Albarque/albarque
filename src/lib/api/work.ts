import { apiGet, apiSend } from "./client";
export async function listTaskSuggestions<TPage>(
  options: { destination: string; category: string; page: number },
  signal: AbortSignal,
  fallbackMessage: string,
): Promise<TPage> {
  const params = new URLSearchParams({
    destination: options.destination,
    category: options.category,
    page: String(options.page),
  });
  return apiGet<TPage>(`/api/work/task-suggestions?${params.toString()}`, fallbackMessage, {
    signal,
  });
}
export async function getSuggestionSettings<TSettings>(
  signal: AbortSignal | undefined,
  fallbackMessage: string,
): Promise<TSettings> {
  return apiGet<TSettings>("/api/work/suggestion-settings", fallbackMessage, {
    ...(signal ? { signal } : {}),
  });
}
export async function updateSuggestionSettings<TResult = unknown>(
  command: Record<string, unknown>,
  fallbackMessage: string,
): Promise<TResult> {
  return apiSend<TResult>("/api/work/suggestion-settings", "PUT", command, fallbackMessage);
}
export async function resolveTaskSuggestion(
  body: Record<string, unknown>,
  fallbackMessage: string,
): Promise<void> {
  await apiSend("/api/work/task-suggestions", "PATCH", body, fallbackMessage);
}

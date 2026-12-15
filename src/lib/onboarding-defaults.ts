import type { OnboardingTodoItem } from "./types";
export const DEFAULT_ONBOARDING_TODOS: OnboardingTodoItem[] = [
  {
    id: "todo-connect-email",
    kind: "connect_email",
    label: "Connect your email",
    description: "Wire up Gmail or Outlook so I can read important email and draft replies for your approval.",
    done: false
  }
];
type PersistedTodo = Partial<OnboardingTodoItem> & {
  kind?: string;
};
export function isConnectEmailTodo(item: Pick<OnboardingTodoItem, "id"> & { kind?: string }) {
  return item.kind === "connect_email" || item.id === "todo-connect-email";
}
export function normalizeOnboardingTodos(value: unknown): OnboardingTodoItem[] {
  const source = Array.isArray(value) && value.length > 0 ? value : DEFAULT_ONBOARDING_TODOS;
  const normalized = source
    .map((item): OnboardingTodoItem | null => {
      if (!item || typeof item !== "object") {
        return null;
      }

      const todo = item as PersistedTodo;
      if (!isConnectEmailTodo({ id: String(todo.id ?? ""), kind: todo.kind })) {
        return null;
      }

      return {
        ...DEFAULT_ONBOARDING_TODOS[0],
        done: Boolean(todo.done),
        ...(typeof todo.completedAt === "string" ? { completedAt: todo.completedAt } : {})
      };
    })
    .filter((item): item is OnboardingTodoItem => Boolean(item));

  return normalized.length > 0 ? normalized : [...DEFAULT_ONBOARDING_TODOS];
}
export type OnboardingTranslator = (
  key: string,
  vars?: Record<string, string | number>
) => string;
export function getOnboardingTodos(t: OnboardingTranslator): OnboardingTodoItem[] {
  return [
    {
      id: "todo-connect-email",
      kind: "connect_email",
      label: t("onboarding.todos.connectEmail.label"),
      description: t("onboarding.todos.connectEmail.description"),
      done: false
    }
  ];
}

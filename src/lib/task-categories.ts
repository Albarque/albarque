export type TaskCategoryDefault = {
  key: string;
  label: string;
  googleColorId: string;
  colorHex: string;
};
export const TASK_CATEGORY_DEFAULTS: TaskCategoryDefault[] = [
  { key: "work", label: "Work", googleColorId: "9", colorHex: "#3f51b5" },
  { key: "personal", label: "Personal", googleColorId: "1", colorHex: "#7986cb" },
  { key: "health", label: "Health", googleColorId: "10", colorHex: "#0b8043" },
  { key: "social", label: "Social", googleColorId: "13", colorHex: "#d81b60" },
  { key: "appointment", label: "Appointment", googleColorId: "6", colorHex: "#f4511e" },
  { key: "travel", label: "Travel", googleColorId: "7", colorHex: "#039be5" },
  { key: "other", label: "Other", googleColorId: "8", colorHex: "#616161" }
];
export const TASK_CATEGORY_DEFAULT_BY_KEY = new Map(TASK_CATEGORY_DEFAULTS.map((item) => [item.key, item]));
export function isDefaultTaskCategoryKey(key: string) {
  return TASK_CATEGORY_DEFAULT_BY_KEY.has(key);
}

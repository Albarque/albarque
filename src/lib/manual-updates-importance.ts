/** A concrete consequence must be supported by an already-cited passage. */
export const updateImpactCategories = ["deadline", "money", "security", "project", "commitment", "personal_request"] as const;
export type UpdateImportance = {
  category: typeof updateImpactCategories[number];
  consequence: string;
  evidence: string;
  actionBy?: string;
  urgencyEvidence?: string;
  situationKey?: string;
  changeKey?: string;
};
export function routineUpdateNotice(text: string) { return false; }
/** An update whose next step must happen later today, as evidenced by its action-by time. */
export function updateDueToday(importance: Pick<UpdateImportance, "actionBy"> | undefined, now: Date) {
  const actionBy = Date.parse(importance?.actionBy ?? "");
  const endOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  return actionBy > now.getTime() && actionBy < endOfDay;
}

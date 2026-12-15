// The language model interprets the owner's words. Calendar arithmetic and
// authority over the observation date stay with the host.
export const limitUnits = ["none", "days", "weeks", "weekday", "next_weekday", "week_end", "month_end", "unknown"] as const;
export type RelativeLimit = { phrase: string; unit: typeof limitUnits[number]; value: number; exclusive: boolean };

/** The range to aim for in everything Nutrition adds up in a day. Worked out on the device: nothing here needs an assistant. */
export const TRACKED = ["kcal", "protein_g", "carbs_g", "fat_g", "fibre_g", "salt_g", "water"] as const;
export type Tracked = (typeof TRACKED)[number];
export type DayRange = {
  name: Tracked;
  /** The least to aim for. Null when there is only a limit. */
  low: number | null;
  /** The most to aim for. Null when more is fine. */
  high: number | null;
  /** `high` is only the top of what is useful, so passing it is no reason to eat less. */
  soft?: boolean;
};
export type DayRanges = { own: boolean; of: Record<Tracked, DayRange> };
/**
 * For an adult who eats about 2,000 kcal, until someone's own ranges can be worked out. EU reference
 * intakes for energy and protein, EFSA's ranges for carbohydrate (45-60% of calories), fat (20-35%),
 * fibre and water from drinks (women; men need 400 ml more), and the WHO's limit for salt.
 */
export const GENERAL = { kcal_low: 1800, kcal_high: 2200, protein_g: 50, carbs_low: 225, carbs_high: 300, fat_low: 44, fat_high: 78, fibre_g: 25, salt_max_g: 5, water_ml: 1600 } as const;
/** Someone's ranges from the outputs of the `targets` and `daily_goals` tools, or the general ones without them. */
export function dayRanges(targets: Record<string, number> | null, waterGoal: number | null): DayRanges {
  const t: Record<string, number> = targets ?? GENERAL;
  return {
    own: targets !== null,
    of: {
      kcal: { name: "kcal", low: t.kcal_low, high: t.kcal_high },
      protein_g: { name: "protein_g", low: t.protein_g, high: t.protein_high ?? null, soft: true },
      carbs_g: { name: "carbs_g", low: t.carbs_low, high: t.carbs_high },
      fat_g: { name: "fat_g", low: t.fat_low, high: t.fat_high },
      fibre_g: { name: "fibre_g", low: t.fibre_g, high: null },
      salt_g: { name: "salt_g", low: null, high: t.salt_max_g },
      water: { name: "water", low: waterGoal ?? GENERAL.water_ml, high: null },
    },
  };
}
export type Standing = "under" | "in" | "over";
/** Where an amount stands. The limits themselves are still within the range. */
export function standing({ low, high, soft }: DayRange, value: number): Standing {
  if (low !== null && value < low) return "under";
  return high !== null && value > high && !soft ? "over" : "in";
}
/** The amount that fills a drawing of the range: its top, or the least to aim for when there is no top. */
export const fullAt = ({ low, high }: DayRange) => Math.max(high ?? low ?? 1, Number.EPSILON);

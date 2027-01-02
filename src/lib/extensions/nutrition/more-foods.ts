import type { RecordData } from "../records";
/** A food an edition knows beyond the common ones. `data` holds its values for one `portion`, or for 100 g without one. */
export type MoreFood = { id: string; fdc?: number; portion?: string; data: RecordData & { item: string; grams: number } };
/** Foods whose name has this text in it, best first. This edition knows only the common ones; one with a larger catalogue replaces this file. */
export function moreFoods(name: string, locale: string, limit: number): MoreFood[] {
  void name; void locale; void limit;
  return [];
}

import type { WalkthroughGuide } from "../types";
import { diaryGuide } from "./diary";
import { expensesGuide } from "./expenses";
import { nutritionGuide } from "./nutrition";

/** Guides by extension ID. An extension that isn't listed has none. */
export const GUIDES: Readonly<Record<string, WalkthroughGuide | null>> = {
  "org.albarque.diary": diaryGuide,
  "org.albarque.expenses": expensesGuide,
  "org.albarque.nutrition": nutritionGuide,
};

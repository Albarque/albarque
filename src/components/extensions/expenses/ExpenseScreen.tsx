"use client";
import type { ScreenData } from "@/lib/server/extensions/expense-book";
import { BudgetsScreen } from "./BudgetsScreen";
import type { Ctx } from "./client";
import { ImportScreen } from "./ImportScreen";
import { MonthScreen } from "./MonthScreen";
import { YearScreen } from "./YearScreen";

/** Expense book's own screens. Everything else on its pages comes from the shared view kit. */
export function ExpenseScreen({ data, ctx }: { data: ScreenData; ctx: Ctx }) {
  switch (data.screen) {
    case "month": return <MonthScreen initial={data} ctx={ctx} />;
    case "year": return <YearScreen initial={data} ctx={ctx} />;
    case "import": return <ImportScreen initial={data} ctx={ctx} />;
    case "budgets": return <BudgetsScreen initial={data} ctx={ctx} />;
  }
}

import { beforeEach, expect, it, vi } from "vitest";
import type { MoreFood } from "./more-foods";
import { searchFoods, shareOf } from "./search";
const catalogue = vi.hoisted(() => ({ foods: [] as MoreFood[] }));
vi.mock("./more-foods", () => ({ moreFoods: (name: string) => catalogue.foods.filter((f) => f.data.item.toLowerCase().includes(name.toLowerCase())) }));
const none = { recent: [], savedFoods: [], savedMeals: [] };
const values = { kcal: 220, protein_g: 9, fat_g: 10, carbs_g: 24, fibre_g: 2, salt_g: 1 };
beforeEach(() => { catalogue.foods = []; });
it("finds a food from a larger catalogue, by weight or by its own portion", () => {
  catalogue.foods = [{ id: "a", data: { item: "Okonomiyaki", grams: 100, ...values } }, { id: "b", portion: "1 piece", data: { item: "Takoyaki", grams: 20, ...values } }];
  const whole = searchFoods(none, "250 g okonomiyaki", "en");
  expect(whole.sure).toBe(true);
  expect(whole.choices[0]).toMatchObject({ kind: "typical", name: "Okonomiyaki", portion: "100 g" });
  expect(shareOf(whole.choices[0], whole.amount)).toBe(2.5);
  const pieces = searchFoods(none, "6 takoyaki", "en");
  expect(pieces.choices[0].name).toBe("Takoyaki");
  expect(shareOf(pieces.choices[0], pieces.amount)).toBe(6);
  // A number alone says nothing about a food that has no usual size.
  const unclear = searchFoods(none, "2 okonomiyaki", "en");
  expect(shareOf(unclear.choices[0], unclear.amount)).toBeNull();
});
it("keeps the user's own and the common foods first, and lists none twice", () => {
  const banana = searchFoods(none, "banana", "en").choices[0];
  catalogue.foods = [{ id: "x", data: { item: banana.name, grams: 100, ...values } }, { id: "y", data: { item: "Banana fritters", grams: 100, ...values } }];
  const found = searchFoods(none, "banana", "en");
  expect(found.choices.map((c) => c.name).filter((name) => name === banana.name)).toHaveLength(1);
  expect(found.choices[0]).toEqual(banana);
  expect(found.choices.at(-1)).toMatchObject({ id: "more:y" });
  expect(found.sure).toBe(true);
});

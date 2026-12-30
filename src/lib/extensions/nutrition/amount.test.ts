import { describe, expect, it } from "vitest";
import type { RecordData } from "../records";
import { plainText, readMeasure, toNumber } from "./amount";
import { knownFoods } from "./model";
import { searchFoods, shareOf } from "./search";
import { ALSO, ONE, TYPICAL_FOODS } from "./typical-foods";

type Sources = Parameters<typeof searchFoods>[0];
const none: Sources = { recent: [], savedFoods: [], savedMeals: [] };
const LOCALES = ["en", "zh-CN", "ja"] as const;
/**
 * What Enter does with a text: `[food, grams]` saves it, "ask" names one food and asks how much,
 * "choose" offers foods without picking one, and "new" opens the form for a new food.
 */
function enter(typed: string, locale: string, sources = none): "ask" | "choose" | "new" | [string, number] {
  const found = searchFoods(sources, typed, locale), [first] = found.choices;
  if (!first) return "new";
  if (!found.sure) return "choose";
  const share = shareOf(first, found.amount);
  if (share === null) return "ask";
  const whole = first.kind === "meal" ? first.kcal : Number(first.data.grams ?? first.data.kcal);
  return [first.id.replace("typical:", ""), Math.round(whole * share * 10) / 10];
}
const expectEnter = (locale: string, rows: [string, ReturnType<typeof enter>][], sources = none) =>
  expect(Object.fromEntries(rows.map(([typed]) => [typed, enter(typed, locale, sources)]))).toEqual(Object.fromEntries(rows));

describe("typed amounts, by the rule in docs/nutrition-amounts.md", () => {
  it("reads English", () => expectEnter("en", [
    // 1 and 2: weights and volumes
    ["150 g rice", ["rice", 150]], ["rice 150g", ["rice", 150]], ["100 g of rice", ["rice", 100]], ["about 100 g rice", ["rice", 100]], ["1 kg watermelon", ["watermelon", 1000]], ["1,500 g watermelon", ["watermelon", 1500]],
    ["1.5kg watermelon", ["watermelon", 1500]], ["1,5 kg watermelon", ["watermelon", 1500]], ["8 oz salmon", ["salmon", 226.8]], ["1 lb chicken breast", ["chicken-breast", 453.6]], ["2 x 150 g rice", ["rice", 300]],
    ["1,000 ml cola", ["cola", 1000]], ["0.5 l cola", ["cola", 500]], ["50 cl beer", ["beer", 500]], ["2x330ml cola", ["cola", 660]], ["200 ml yoghurt", ["yogurt", 200]], ["100 ml ice cream", "ask"],
    // 3: a number with a unit
    ["2 slices white bread", ["white-bread", 60]], ["2 slices of toast", ["white-bread", 60]], ["a slice of toast", ["white-bread", 30]], ["rice 1 bowl", ["rice", 150]], ["2 cups of coffee", ["black-coffee", 480]],
    ["1 tablespoon peanut butter", ["peanut-butter", 16]], ["2 tbsp peanut butter", ["peanut-butter", 32]], ["half a cup of blueberries", ["blueberries", 75]], ["1 handful almonds", ["almonds", 28]], ["2 servings rice", ["rice", 300]],
    ["3 squares dark chocolate", ["dark-chocolate", 30]], ["a glass of red wine", ["red-wine", 147]], ["1 cup rice", "ask"], ["1 pint beer", "ask"], ["1 bowl yoghurt", "ask"], ["1 small bowl yoghurt", ["yogurt", 150]], ["1 cup ice cream", "ask"],
    // 4: a number alone
    ["2 eggs", ["boiled-egg", 100]], ["eggs 2", ["boiled-egg", 100]], ["2x eggs", ["boiled-egg", 100]], ["two eggs", ["boiled-egg", 100]], ["3 cookies", ["cookies", 45]], ["8 sushi", ["sushi", 240]], ["½ avocado", ["avocado", 75]],
    ["1 avocado", ["avocado", 150]], ["half an avocado", ["avocado", 75]], ["1/2 banana", ["banana", 59]], ["1½ bananas", ["banana", 177]], ["1 1/2 bananas", ["banana", 177]], ["1,5 bananas", ["banana", 177]], ["banana x2", ["banana", 236]],
    ["a banana", ["banana", 118]], ["1 medium banana", ["banana", 118]], ["1 large banana", "ask"], ["2 eggs scrambled", ["scrambled-eggs", 122]], ["3 fried eggs", ["fried-egg", 138]], ["10 strawberries", ["strawberries", 150]],
    ["2 beers", ["beer", 700]], ["2 potatoes", ["baked-potato", 346]], ["2 chicken thighs", ["chicken-thigh", 200]], ["3 tacos", ["taco", 234]], ["2 pieces fried chicken", ["fried-chicken", 60]],
    // 5: counts of something else
    ["10 almonds", "ask"], ["20 grapes", "ask"], ["10 prawns", "ask"], ["1 mango", "ask"], ["1 watermelon", "ask"], ["2 cucumbers", "ask"], ["1 small cucumber", ["cucumber", 100]],
    // amounts that can't be right, or can't be read
    ["0 eggs", "ask"], ["9999 g rice", "ask"], ["30 rice", "ask"], ["rice 150", "ask"], ["5 ramen", "ask"], ["1/0 banana", "ask"], ["-2 eggs", "choose"], ["2-3 eggs", "choose"], ["rice 100-150 g", "choose"], ["3 eggs 150 g", "choose"],
    // no amount
    ["rice", ["rice", 150]], ["apples", ["apple", 182]], ["RICE", ["rice", 150]], ["yogurt", ["yogurt", 150]], ["donut", ["doughnut", 60]], ["french fries", ["fries", 117]], ["りんご", ["apple", 182]], ["牛油果", ["avocado", 75]],
    // names that aren't one food
    ["6 dumplings", "choose"], ["chicken", "choose"], ["chips", "choose"], ["curry", "choose"], ["2 sandwiches", "choose"], ["app", "choose"], ["ham", "choose"], ["butter", "choose"], ["milk", "choose"], ["water", "choose"], ["cheese", "choose"], ["30 g cheese", "choose"],
    ["tea", "new"], ["a cup of tea", "new"], ["oil", "new"], ["10 ml oil", "new"], ["150 g moussaka", "new"], ["2 samosas", "new"], ["7up", "new"], ["2% milk", "new"], ["half fat milk", "new"], ["omega 3 eggs", "new"], ["70% dark chocolate", "new"], ["2", "new"], ["250g", "new"],
  ]));
  it("reads Chinese", () => expectEnter("zh-CN", [
    ["150克米饭", ["rice", 150]], ["米饭150克", ["rice", 150]], ["半斤西瓜", ["watermelon", 250]], ["2两米饭", ["rice", 100]], ["1公斤西瓜", ["watermelon", 1000]], ["500毫升可乐", ["cola", 500]],
    ["两碗米饭", ["rice", 300]], ["一碗米饭", ["rice", 150]], ["一杯咖啡", ["black-coffee", 240]], ["一罐可乐", ["cola", 330]], ["2片吐司", ["white-bread", 60]], ["2汤匙花生酱", ["peanut-butter", 32]], ["2份米饭", ["rice", 300]], ["半块豆腐", ["tofu", 150]],
    ["1小把杏仁", ["almonds", 28]], ["3小块黑巧克力", ["dark-chocolate", 30]], ["1杯米饭", "ask"], ["一瓶啤酒", "ask"], ["3块黑巧克力", "ask"],
    ["2个鸡蛋", ["boiled-egg", 100]], ["6个煎饺", ["dumplings", 120]], ["十个煎饺", ["dumplings", 200]], ["半个牛油果", ["avocado", 75]], ["1个牛油果", ["avocado", 150]], ["一根香蕉", ["banana", 118]], ["香蕉1根", ["banana", 118]], ["一个半苹果", ["apple", 273]], ["8个寿司", ["sushi", 240]],
    ["10颗杏仁", "ask"], ["20颗葡萄", "ask"], ["0个鸡蛋", "ask"],
    ["三文鱼", ["salmon", 100]], ["三文鱼100克", ["salmon", 100]], ["梨", ["pear", 178]], ["6个饺子", "choose"], ["三明治", "choose"], ["水", "choose"], ["茶", "new"], ["2个包子", "new"],
  ]));
  it("reads Japanese", () => expectEnter("ja", [
    ["ご飯 150g", ["rice", 150]], ["ご飯１５０ｇ", ["rice", 150]], ["鶏むね肉 200グラム", ["chicken-breast", 200]], ["コーラ500ml", ["cola", 500]], ["ビール500ミリリットル", ["beer", 500]],
    ["ご飯2杯", ["rice", 300]], ["ご飯茶碗1杯", ["rice", 150]], ["茶碗1杯のご飯", ["rice", 150]], ["味噌汁一杯", ["miso-soup", 200]], ["食パン2枚", ["white-bread", 60]], ["大さじ1のピーナッツバター", ["peanut-butter", 16]], ["豆腐1丁", ["tofu", 300]], ["豆腐半丁", ["tofu", 150]],
    ["ビール1缶", ["beer", 350]], ["納豆1パック", ["natto", 45]], ["そば1玉", ["soba", 180]], ["アーモンドひとつかみ", ["almonds", 28]], ["ご飯1合", "ask"], ["ビール2杯", "ask"], ["ヨーグルト1杯", "ask"], ["すいか1切れ", "ask"],
    ["卵2個", ["boiled-egg", 100]], ["たまご2個", ["boiled-egg", 100]], ["バナナ1本", ["banana", 118]], ["バナナ1本半", ["banana", 177]], ["りんご半分", ["apple", 91]], ["焼き餃子3個", ["dumplings", 60]], ["寿司8貫", ["sushi", 240]], ["いちご5粒", ["strawberries", 75]],
    ["にんじん1本", ["carrot", 122]], ["さつまいも1本", ["sweet-potato", 228]], ["から揚げ4個", ["fried-chicken", 120]], ["きゅうり2本", ["cucumber", 200]], ["アーモンド10粒", "ask"],
    ["ばなな", ["banana", 118]], ["ｂａｎａｎａ", ["banana", 118]], ["餃子6個", "choose"], ["6個の餃子", "choose"], ["チョコ", "choose"], ["梨", "choose"], ["水", "new"], ["お茶", "new"], ["半熟卵", "new"], ["おにぎり2個", "new"],
  ]));

  /** Grams in one of each common food when a number alone is typed. Null asks. Three values are English, Chinese and Japanese. */
  const ONE_OF: Record<string, number | null | (number | null)[]> = {
    rice: 150, "brown-rice": 150, "fried-rice": 300, pasta: 200, "egg-noodles": 200, "rice-noodles": 200, soba: 180, ramen: 500, "instant-ramen": 85, "white-bread": 30, "wholemeal-bread": 32, croissant: 57, oats: 234, "blueberry-muffin": 113,
    "boiled-egg": 50, "fried-egg": 46, "scrambled-eggs": 61, "chicken-breast": 120, "chicken-thigh": 100, "fried-chicken": 30, "beef-mince": 85, "pork-loin": null, sausage: 25, salmon: 100, mackerel: 88, prawns: null, sushi: 30,
    tofu: null, natto: 45, edamame: null, lentils: null, chickpeas: null, "black-beans": null, yogurt: null, "greek-yogurt": null, mozzarella: null, "soy-milk": 243,
    banana: 118, apple: 182, orange: 140, mandarin: 88, strawberries: 15, grapes: null, kiwi: 69, blueberries: null, avocado: 150, mango: null, watermelon: null, pear: 178, peach: 150,
    cucumber: [null, null, 100], broccoli: null, spinach: null, carrot: [61, 61, 122], cabbage: null, kimchi: null, sweetcorn: 100, "baked-potato": 173, "sweet-potato": [114, 114, 228], fries: null, "potato-salad": null,
    "miso-soup": 200, dumplings: 20, "steamed-dumplings": 20, "beef-curry": 250, "chicken-curry": 250, hamburger: 110, cheeseburger: 110, "chicken-sandwich": 180, burrito: 250, taco: 78, lasagne: 250,
    almonds: null, walnuts: null, peanuts: null, "peanut-butter": null, crisps: null, "dark-chocolate": null, cookies: 15, "ice-cream": [null, null, 100], doughnut: 60, "black-coffee": 240, "orange-juice": 248, cola: 330, beer: 350, "red-wine": 147, "white-wine": 147,
  };
  it("knows what one of every common food is, or asks", () => {
    expect(TYPICAL_FOODS).toHaveLength(87);
    expect(Object.keys(ONE_OF).sort()).toEqual(TYPICAL_FOODS.map((f) => f.id).sort());
    for (const [i, locale] of LOCALES.entries()) {
      const typed = (name: string) => [`1 ${name}`, `1个${name}`, `${name}1個`][i];
      const wanted = (id: string) => { const one = ONE_OF[id], grams = Array.isArray(one) ? one[i] : one; return grams === null ? "ask" : [id, grams]; };
      expect(Object.fromEntries(TYPICAL_FOODS.map((f) => [f.id, enter(typed(f.names[i]), locale)]))).toEqual(Object.fromEntries(TYPICAL_FOODS.map((f) => [f.id, wanted(f.id)])));
    }
  });
  it("reads every common food's own portion back as exactly that portion", () => {
    for (const [i, locale] of LOCALES.entries()) for (const food of TYPICAL_FOODS) {
      // The way someone would type it: without notes such as "sliced" or "(dry)", and "2 cookies" rather than "2 cookies cookies".
      const said = plainText(food.portions[i]).replace(/\(.*?\)|,.*$|^薄切り|^卵|分$|蛋$/g, "").trim(), read = readMeasure(food.portions[i])!;
      const typed = i === 0 && read.unit === null ? `${said.replace(/ (?!small|medium)[a-z]+$/, "")} ${food.names[0]}` : [`${said} ${food.names[i]}`, `${said}${food.names[i]}`, `${food.names[i]}${said}`][i];
      // Only the note says that a slice of watermelon is a large one.
      const wanted = read.size === "large" && !said.includes("大") ? "ask" : [food.id, food.grams];
      expect([locale, typed, enter(typed, locale)]).toEqual([locale, typed, wanted]);
    }
  });
  it("finds every common food by each of its names, and lists no exception for a food that isn't there", () => {
    const ids = new Set(TYPICAL_FOODS.map((f) => f.id));
    expect([...Object.keys(ONE), ...Object.keys(ALSO)].filter((id) => !ids.has(id))).toEqual([]);
    for (const [i, locale] of LOCALES.entries()) for (const food of TYPICAL_FOODS) {
      expect([locale, enter(food.names[i], locale)]).toEqual([locale, [food.id, food.grams]]);
      for (const word of ALSO[food.id]?.[i] ?? []) expect([word, searchFoods(none, word, locale).choices.map((c) => c.id)]).toEqual([word, expect.arrayContaining([`typical:${food.id}`])]);
    }
  });
});

describe("amounts of the user's own foods", () => {
  const recent = (...items: RecordData[]) => knownFoods(items.map((data, i) => ({ id: `r${i}`, data: { date: "2026-12-01", meal: "lunch", ...data } })));
  const saved = (...items: RecordData[]) => items.map((data, i) => ({ id: `s${i}`, data }));
  it("counts what the food says it holds, and asks when it says nothing", () => expectEnter("en", [
    ["3 samosas", ["recent:2samosas", 180]], ["samosas", ["recent:2samosas", 120]], ["2 samosas", ["recent:2samosas", 120]], ["1 samosa", ["recent:2samosas", 60]],
    ["2 stew", "ask"], ["2 servings stew", "ask"], ["400 g stew", ["recent:stew", 400]], ["300 ml stew", ["recent:stew", 300]],
    ["2 bananas", ["recent:banana", 236]], ["100 g banana", ["recent:banana", 100]],
    ["2 pierogi", ["saved:s0", 50]], ["8 pierogi", ["saved:s0", 200]], ["2 servings pierogi", ["saved:s0", 400]], ["1 bowl laksa", ["saved:s1", 450]], ["2 laksa", ["saved:s1", 900]], ["900 g laksa", ["saved:s1", 900]], ["1 cup laksa", "ask"],
    // No weight of its own, so a weight can't be used.
    ["100 g pie", "ask"], ["2 pie", "ask"], ["2 servings pie", ["saved:s2", 600]], ["pie", ["saved:s2", 300]],
    ["2 usual breakfast", ["meal:Usual breakfast", 800]], ["200 g usual breakfast", "ask"],
  ], {
    recent: recent({ item: "2 samosas", grams: 120, kcal: 300 }, { item: "Stew", grams: 350, kcal: 500 }, { item: "Banana", grams: 59, kcal: 53 }),
    savedFoods: saved({ name: "Pierogi", serving: "8 pieces", grams: 200, kcal: 400 }, { name: "Laksa", serving: "1 bowl (450 g)", kcal: 450, grams: 450 }, { name: "Pie", kcal: 300 }),
    savedMeals: saved({ name: "Usual breakfast", item: "Toast", kcal: 300 }, { name: "Usual breakfast", item: "Tea", kcal: 100 }),
  }));
  it("lets the user choose when their own food only shares a word, or two have the name", () => {
    const sources = { ...none, recent: recent({ item: "Rice bowl", grams: 400, kcal: 600 }, { item: "Egg sandwich", grams: 150, kcal: 350 }) };
    expectEnter("en", [["rice", "choose"], ["rice bowl", ["recent:ricebowl", 400]], ["2 eggs", "choose"], ["boiled egg", ["boiled-egg", 50]]], sources);
    expect(searchFoods(sources, "2 eggs", "en").choices.map((c) => c.name).slice(0, 2)).toEqual(["Egg sandwich", "Boiled egg"]);
    expect(enter("bar", "en", { ...none, savedFoods: saved({ name: "Bar", grams: 40, kcal: 150 }, { name: "Bar", grams: 60, kcal: 220 }) })).toBe("choose");
  });
  it("remembers a new food by what was typed", () => {
    const fresh = (typed: string, locale = "en") => Object.values(searchFoods(none, typed, locale).fresh);
    expect([fresh("150 g moussaka"), fresh("2 samosas"), fresh("1 moussaka"), fresh("7up"), fresh("おにぎり2個", "ja"), fresh("1个包子", "zh-CN")]).toEqual([["moussaka", 150], ["2 samosas", null], ["moussaka", null], ["7up", null], ["おにぎり2個", null], ["包子", null]]);
  });
});

it("reads typed numbers the same way everywhere", () => {
  expect(["1,000", "1,5", "1.5", "12,34", "1,234.5", "１２", "-3", "", "abc", "1,2,3", "0,125", "12,345"].map(toNumber)).toEqual([1000, 1.5, 1.5, 12.34, 1234.5, 12, -3, NaN, NaN, NaN, 0.125, 12345]);
});

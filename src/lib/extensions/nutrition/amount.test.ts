import { describe, expect, it, vi } from "vitest";
import type { RecordData } from "../records";
import { plainText, readMeasures, toNumber } from "./amount";
import { knownFoods } from "./model";
import { searchFoods, shareOf, shareToOffer } from "./search";
import { ALSO, LEADS_TO, ONE, TYPICAL_FOODS } from "./typical-foods";

// An edition can know more foods. What an amount means is read against the common ones.
vi.mock("./more-foods", () => ({ moreFoods: () => [] }));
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
    ["0 eggs", "ask"], ["9999 g rice", "ask"], ["30 rice", "ask"], ["rice 150", "ask"], ["5 ramen", "ask"], ["strawberries 150", "ask"], ["carrot 50", "ask"], ["21 strawberries", "ask"], ["20 strawberries", ["strawberries", 300]], ["50 g strawberries", ["strawberries", 50]], ["1/0 banana", "ask"], ["-2 eggs", "choose"], ["2-3 eggs", "choose"], ["rice 100-150 g", "choose"], ["3 eggs 150 g", "choose"],
    // no amount
    ["rice", ["rice", 150]], ["apples", ["apple", 182]], ["RICE", ["rice", 150]], ["yogurt", ["yogurt", 150]], ["donut", ["doughnut", 60]], ["french fries", ["fries", 117]], ["りんご", ["apple", 182]], ["牛油果", ["avocado", 75]],
    // "a" is one, so it follows the same rule as "1"
    ["an avocado", ["avocado", 150]], ["a cookie", ["cookies", 15]], ["a sausage", ["sausage", 25]], ["a strawberry", ["strawberries", 15]], ["about an avocado", ["avocado", 150]], ["an almond", "ask"], ["a grape", "ask"], ["a mango", "ask"],
    // numbers in words, whole or not at all
    ["one and a half bananas", ["banana", 177]], ["1 and a half bananas", ["banana", 177]], ["two and a half cups of coffee", ["black-coffee", 600]], ["three quarters of a cup of coffee", ["black-coffee", 180]], ["half of a banana", ["banana", 59]], ["a quarter of an avocado", ["avocado", 37.5]], ["quarter avocado", ["avocado", 37.5]],
    ["one and a half pounds of chicken breast", ["chicken-breast", 680.4]], ["three and a half ounces of salmon", ["salmon", 99.2]], ["twenty five grams of almonds", ["almonds", 25]], ["a hundred and fifty grams of rice", ["rice", 150]], ["two hundred g rice", ["rice", 200]], ["two three eggs", "ask"],
    // a piece is what the portion counts in pieces, not a bowl, a slice or a whole fruit
    ["3 pieces of pasta", "ask"], ["3 pieces of avocado", "ask"], ["2 pieces of toast", "ask"], ["8 pieces of sushi", ["sushi", 240]], ["3 tsp peanut butter", "ask"], ["2 dozen eggs", "ask"],
    // a unit without a number is one of it
    ["cup of coffee", ["black-coffee", 240]], ["bowl of rice", ["rice", 150]], ["slice of bread", ["white-bread", 30]], ["can of coke", ["cola", 330]], ["handful of almonds", ["almonds", 28]], ["medium banana", ["banana", 118]], ["large egg", "ask"], ["large fries", "ask"],
    ["150 gm rice", ["rice", 150]], ["100 gms rice", ["rice", 100]], ["150g x2 rice", ["rice", 300]],
    // a weight beside "a" or one container is the weight of it
    ["330ml can of coke", ["cola", 330]], ["can of coke 330ml", ["cola", 330]], ["a 150g chicken breast", ["chicken-breast", 150]], ["an 8 oz salmon fillet", ["salmon", 226.8]], ["250ml glass of orange juice", ["orange-juice", 250]], ["30g slice of bread", ["white-bread", 30]], ["two 150g chicken breasts", "choose"],
    ["1/2 an avocado", ["avocado", 75]], ["½ an avocado", ["avocado", 75]], ["3/4 of a banana", ["banana", 88.5]], ["1/2 a glass of red wine", ["red-wine", 73.5]], ["3/2 avocados", ["avocado", 225]], ["11/2 avocados", "ask"], ["11/2 cups lentils", "ask"], ["1 1/2 cups lentils", ["lentils", 297]],
    ["a couple of eggs", ["boiled-egg", 100]], ["a couple of slices of bread", ["white-bread", 60]], ["a loaf of bread", "ask"], ["a carton of orange juice", "ask"], ["2 spoons of peanut butter", "ask"], ["a punnet of strawberries", "ask"], ["big banana", "ask"], ["medium fries", ["fries", 117]], ["1 medium fries", ["fries", 117]],
    ["2 to 3 eggs", "choose"], ["100 to 150 g rice", "choose"], ["1.500 g rice", "ask"], ["1.250 kg watermelon", ["watermelon", 1250]], ["1 pound cake", "new"], ["1 pot noodle", ["instant-ramen", 85]], ["cooked rice 150g", ["rice", 150]], ["cooked pasta", ["pasta", 200]],
    // oatmeal someone weighs may be dry
    ["40g oatmeal", "choose"], ["1/2 cup oatmeal", "choose"], ["1 bowl oatmeal", ["oats", 234]], ["200g oatmeal made with water", ["oats", 200]],
    // two amounts, or a word that leads to a food without naming it
    ["2 bottles 500 ml cola", "choose"], ["40g oats", "choose"], ["oats", "choose"], ["1/2 cup oats", "choose"], ["oatmeal", ["oats", 234]], ["2 tacos", ["taco", 156]], ["lasagne", ["lasagne", 250]],
    // names that aren't one food
    ["6 dumplings", "choose"], ["chicken", "choose"], ["chips", "choose"], ["curry", "choose"], ["2 sandwiches", "choose"], ["app", "choose"], ["ham", "choose"], ["butter", "choose"], ["milk", "choose"], ["water", "choose"], ["cheese", "choose"], ["30 g cheese", "choose"],
    ["tea", "new"], ["a cup of tea", "new"], ["oil", "new"], ["10 ml oil", "new"], ["150 g moussaka", "new"], ["2 samosas", "new"], ["7up", "new"], ["2% milk", "new"], ["half fat milk", "new"], ["omega 3 eggs", "new"], ["70% dark chocolate", "new"], ["2", "new"], ["250g", "new"],
  ]));
  it("reads Chinese", () => expectEnter("zh-CN", [
    ["150克米饭", ["rice", 150]], ["米饭150克", ["rice", 150]], ["半斤西瓜", ["watermelon", 250]], ["2两米饭", ["rice", 100]], ["1公斤西瓜", ["watermelon", 1000]], ["500毫升可乐", ["cola", 500]],
    ["两碗米饭", ["rice", 300]], ["一碗米饭", ["rice", 150]], ["一杯咖啡", ["black-coffee", 240]], ["一罐可乐", ["cola", 330]], ["2片吐司", ["white-bread", 60]], ["2汤匙花生酱", ["peanut-butter", 32]], ["2份米饭", ["rice", 300]], ["半块豆腐", ["tofu", 150]],
    ["1小把杏仁", ["almonds", 28]], ["3小块黑巧克力", ["dark-chocolate", 30]], ["1杯米饭", "ask"], ["一瓶啤酒", "ask"], ["3块黑巧克力", "ask"],
    ["2个鸡蛋", ["boiled-egg", 100]], ["6个煎饺", ["dumplings", 120]], ["十个煎饺", ["dumplings", 200]], ["半个牛油果", ["avocado", 75]], ["1个牛油果", ["avocado", 150]], ["一根香蕉", ["banana", 118]], ["香蕉1根", ["banana", 118]], ["一个半苹果", ["apple", 273]], ["8个寿司", ["sushi", 240]],
    ["10颗杏仁", "ask"], ["20颗葡萄", "ask"], ["0个鸡蛋", "ask"], ["草莓5颗", ["strawberries", 75]],
    ["一百五十克米饭", ["rice", 150]], ["米饭一百五十克", ["rice", 150]], ["二百五十克鸡胸肉", ["chicken-breast", 250]], ["一百零五克鸡胸肉", ["chicken-breast", 105]], ["一百五克米饭", ["rice", 150]], ["一点五公斤苹果", ["apple", 1500]], ["两百克米饭", ["rice", 200]], ["两千克西瓜", ["watermelon", 2000]], ["两百毫升豆奶", ["soy-milk", 200]],
    ["两斤半西瓜", ["watermelon", 1250]], ["西瓜两斤半", ["watermelon", 1250]], ["一斤半苹果", ["apple", 750]], ["三两半米饭", ["rice", 175]], ["两两米饭", ["rice", 100]], ["一升半可乐", ["cola", 1500]], ["苹果一斤二两", "ask"],
    ["四分之一个苹果", ["apple", 45.5]], ["三分之一碗米饭", ["rice", 50]], ["200克的鸡胸肉", ["chicken-breast", 200]], ["鸡蛋，2个", ["boiled-egg", 100]], ["鸡蛋，两个", ["boiled-egg", 100]],
    // 个 counts whole things, and 只 a whole bird
    ["一个面包", "ask"], ["半个面包", "ask"], ["两片面包", ["white-bread", 60]], ["半只炸鸡", "ask"], ["一只炸鸡", "ask"], ["两块炸鸡", ["fried-chicken", 60]], ["1个米饭", "ask"], ["两个汉堡", ["hamburger", 220]],
    ["两勺花生酱", "ask"], ["一桶泡面", "ask"], ["两三个鸡蛋", "ask"], ["2,3个鸡蛋", "ask"], ["两瓶500毫升可乐", "choose"], ["一块三文鱼200克", ["salmon", 200]], ["250毫升半脱脂牛奶", "new"], ["100克半全麦面包", "new"], ["燕麦50克", "choose"], ["三杯鸡", "choose"],
    ["大份薯条", "ask"], ["小份薯条", "ask"], ["薯条大份", "ask"], ["中份薯条", ["fries", 117]], ["小碗米饭", "ask"], ["大杯可乐", "ask"], ["一根大香蕉", "ask"], ["一个大苹果", "ask"], ["两个大鸡蛋", "ask"], ["大盘鸡", "new"], ["两大勺花生酱", ["peanut-butter", 32]],
    ["一半牛油果", ["avocado", 75]], ["苹果一半", ["apple", 91]], ["牛油果一半", ["avocado", 75]], ["一半炸鸡", "ask"], ["大概150克米饭", ["rice", 150]], ["差不多150克米饭", ["rice", 150]], ["米饭大概一碗", ["rice", 150]], ["2人份米饭", ["rice", 300]], ["150公克米饭", ["rice", 150]],
    ["米饭二两五", ["rice", 125]], ["二两五的米饭", ["rice", 125]], ["八点一个鸡蛋", "ask"], ["一点五个苹果", ["apple", 273]],
    ["三文鱼", ["salmon", 100]], ["三文鱼100克", ["salmon", 100]], ["梨", ["pear", 178]], ["6个饺子", "choose"], ["三明治", "choose"], ["水", "choose"], ["茶", "new"], ["2个包子", "new"],
  ]));
  it("reads Japanese", () => expectEnter("ja", [
    ["ご飯 150g", ["rice", 150]], ["ご飯１５０ｇ", ["rice", 150]], ["鶏むね肉 200グラム", ["chicken-breast", 200]], ["コーラ500ml", ["cola", 500]], ["ビール500ミリリットル", ["beer", 500]],
    ["ご飯2杯", ["rice", 300]], ["ご飯茶碗1杯", ["rice", 150]], ["茶碗1杯のご飯", ["rice", 150]], ["味噌汁一杯", ["miso-soup", 200]], ["食パン2枚", ["white-bread", 60]], ["大さじ1のピーナッツバター", ["peanut-butter", 16]], ["豆腐1丁", ["tofu", 300]], ["豆腐半丁", ["tofu", 150]],
    ["ビール1缶", ["beer", 350]], ["納豆1パック", ["natto", 45]], ["そば1玉", ["soba", 180]], ["アーモンドひとつかみ", ["almonds", 28]], ["ご飯1合", "ask"], ["ビール2杯", "ask"], ["ヨーグルト1杯", "ask"], ["すいか1切れ", "ask"],
    ["卵2個", ["boiled-egg", 100]], ["たまご2個", ["boiled-egg", 100]], ["バナナ1本", ["banana", 118]], ["バナナ1本半", ["banana", 177]], ["りんご半分", ["apple", 91]], ["焼き餃子3個", ["dumplings", 60]], ["巻き寿司8切れ", ["sushi", 240]], ["巻き寿司4個", ["sushi", 120]], ["巻き寿司", ["sushi", 240]], ["いちご5粒", ["strawberries", 75]],
    ["にんじん1本", ["carrot", 122]], ["さつまいも1本", ["sweet-potato", 228]], ["から揚げ4個", ["fried-chicken", 120]], ["きゅうり2本", ["cucumber", 200]], ["アーモンド10粒", "ask"],
    ["ご飯百五十グラム", ["rice", 150]], ["鶏むね肉二百五十グラム", ["chicken-breast", 250]], ["ご飯二百グラム", ["rice", 200]], ["ご飯約150g", ["rice", 150]], ["ご飯150gくらい", ["rice", 150]], ["ご飯150gx2", ["rice", 300]],
    ["ご飯1膳", ["rice", 150]], ["ご飯半膳", ["rice", 75]], ["お茶碗2杯のご飯", ["rice", 300]], ["味噌汁お椀1杯", ["miso-soup", 200]], ["豆乳コップ1杯", ["soy-milk", 243]], ["カレーライス1食", "new"], ["ビーフカレー1食", ["beef-curry", 250]],
    ["りんごひとつ", ["apple", 182]], ["ゆで卵ふたつ", ["boiled-egg", 100]], ["りんご1個（中）", ["apple", 182]], ["りんご4分の1", ["apple", 45.5]], ["豆腐4分の1丁", ["tofu", 75]], ["バナナの半分", ["banana", 59]],
    ["パン2個", "ask"], ["食パン1斤", "ask"], ["食パン半斤", "ask"], ["ご飯1個", "ask"], ["バナナ2,3本", "ask"], ["バナナ2〜3本", "choose"], ["いちご100", "ask"], ["いちご30粒", ["strawberries", 450]],
    // half of several pieces, minutes, sizes and small words
    ["唐揚げ半分", "ask"], ["豆腐半分", "ask"], ["ゆで卵8分", "ask"], ["卵2個分", ["boiled-egg", 100]], ["ご飯大盛り", "ask"], ["大盛りご飯", "ask"], ["ご飯大盛り1杯", "ask"], ["ご飯大盛り200g", ["rice", 200]], ["ラーメン大盛り", "ask"], ["ラーメン並盛り", ["ramen", 500]], ["半ライス", "ask"], ["半チャーハン", "ask"], ["バナナ大1本", "ask"], ["卵Lサイズ2個", "ask"],
    ["ご飯150g位", ["rice", 150]], ["ご飯を150g", ["rice", 150]], ["卵を2個", ["boiled-egg", 100]], ["ご飯を1杯", ["rice", 150]], ["ご飯だいたい150g", ["rice", 150]], ["ご飯150g弱", ["rice", 150]], ["鮭ひと切れ", ["salmon", 100]], ["鮭ふた切れ", ["salmon", 200]],
    ["ビール350ml×2本", ["beer", 700]], ["唐揚げ30g×5個", ["fried-chicken", 150]], ["350ml×2缶のビール", ["beer", 700]], ["豆乳1カップ", ["soy-milk", 200]], ["豆乳半カップ", ["soy-milk", 100]], ["フライドチキン2ピース", ["fried-chicken", 60]],
    ["オートミール30g", "choose"], ["オートミール1カップ", "choose"], ["オートミール", ["oats", 234]],
    ["御飯1杯", ["rice", 150]], ["人参1本", ["carrot", 122]], ["蕎麦1玉", ["soba", 180]], ["苺5粒", ["strawberries", 75]], ["鶏の唐揚げ3個", ["fried-chicken", 90]], ["茹で玉子", ["boiled-egg", 50]], ["とうふ1丁", ["tofu", 300]], ["なっとう1パック", ["natto", 45]], ["胡瓜1本", ["cucumber", 100]], ["林檎1個", ["apple", 182]], ["珈琲1杯", ["black-coffee", 240]],
    // 貫 counts nigiri, which hold more fish than the rolls these values are for
    ["寿司8貫", "choose"], ["寿司10貫", "choose"], ["寿司1人前", "choose"], ["寿司", "choose"], ["巻き寿司8貫", "ask"],
    // a dish is its own food, and a word that leads to a food is not its name
    ["サーモン5切れ", "choose"], ["鮭2切れ", ["salmon", 200]], ["唐揚げ丼1杯", "new"], ["鮭丼", "new"], ["エピ", "new"], ["エピ100g", "new"], ["えび100g", ["prawns", 100]],
    ["ばなな", ["banana", 118]], ["ｂａｎａｎａ", ["banana", 118]], ["餃子6個", "choose"], ["6個の餃子", "choose"], ["チョコ", "choose"], ["梨", "choose"], ["水", "new"], ["お茶", "new"], ["半熟卵", "new"], ["おにぎり2個", "new"],
  ]));

  /** Grams in one of each common food when a number alone is typed ("1 rice"). Null asks. Three values are English, Chinese and Japanese. */
  const ONE_OF: Record<string, number | null | (number | null)[]> = {
    rice: 150, "brown-rice": 150, "fried-rice": 300, pasta: 200, "egg-noodles": 200, "rice-noodles": 200, soba: 180, ramen: 500, "instant-ramen": 85, "white-bread": 30, "wholemeal-bread": 32, croissant: 57, oats: 234, "blueberry-muffin": 113,
    "boiled-egg": 50, "fried-egg": 46, "scrambled-eggs": 61, "chicken-breast": 120, "chicken-thigh": 100, "fried-chicken": 30, "beef-mince": 85, "pork-loin": null, sausage: 25, salmon: 100, mackerel: 88, prawns: null, sushi: 30,
    tofu: null, natto: 45, edamame: null, lentils: null, chickpeas: null, "black-beans": null, yogurt: null, "greek-yogurt": null, mozzarella: null, "soy-milk": 243,
    banana: 118, apple: 182, orange: 140, mandarin: 88, strawberries: 15, grapes: null, kiwi: 69, blueberries: null, avocado: 150, mango: null, watermelon: null, pear: 178, peach: 150,
    cucumber: [null, null, 100], broccoli: null, spinach: null, carrot: [61, 61, 122], cabbage: null, kimchi: null, sweetcorn: 100, "baked-potato": 173, "sweet-potato": [114, 114, 228], fries: null, "potato-salad": null,
    "miso-soup": 200, dumplings: 20, "steamed-dumplings": 20, "beef-curry": 250, "chicken-curry": 250, hamburger: 110, cheeseburger: 110, "chicken-sandwich": 180, burrito: 250, taco: 78, lasagne: 250,
    almonds: null, walnuts: null, peanuts: null, "peanut-butter": null, crisps: null, "dark-chocolate": null, cookies: 15, "ice-cream": [null, null, 100], doughnut: 60, "black-coffee": 240, "orange-juice": 248, cola: 330, beer: 350, "red-wine": 147, "white-wine": 147,
  };
  /** Foods where 1个 and 1個 ask although a number alone doesn't: they come in slices, bowls, packs and glasses. */
  const NOT_WHOLE = ["rice", "brown-rice", "fried-rice", "pasta", "rice-noodles", "ramen", "instant-ramen", "white-bread", "wholemeal-bread", "oats", "natto", "soy-milk", "miso-soup", "beef-curry", "chicken-curry", "black-coffee", "orange-juice", "cola", "beer", "red-wine", "white-wine"];
  const NOT_WHOLE_IN_CHINESE = ["egg-noodles", "soba"];
  // One ice cream is a cup of it, though a number alone could be scoops.
  it("knows what one of every common food is, or asks", () => {
    expect(TYPICAL_FOODS).toHaveLength(87);
    expect(Object.keys(ONE_OF).sort()).toEqual(TYPICAL_FOODS.map((f) => f.id).sort());
    for (const [i, locale] of LOCALES.entries()) {
      const wanted = (id: string) => { const one = ONE_OF[id], grams = Array.isArray(one) ? one[i] : one; return grams === null ? "ask" : [id, grams]; };
      const table = (typed: (name: string) => string) => Object.fromEntries(TYPICAL_FOODS.map((f) => [f.id, enter(typed(f.names[i]), locale)]));
      expect(table((name) => `1 ${name}`)).toEqual(Object.fromEntries(TYPICAL_FOODS.map((f) => [f.id, wanted(f.id)])));
      if (i) expect(table((name) => [``, `1个${name}`, `${name}1個`][i])).toEqual(Object.fromEntries(TYPICAL_FOODS.map((f) => [f.id, NOT_WHOLE.includes(f.id) || (i === 1 && NOT_WHOLE_IN_CHINESE.includes(f.id)) ? "ask" : f.id === "ice-cream" ? [f.id, 100] : wanted(f.id)])));
      else expect(table((name) => `a ${name}`)).toEqual(Object.fromEntries(TYPICAL_FOODS.map((f) => [f.id, wanted(f.id)])));
    }
  });
  it("reads every common food's own portion back as exactly that portion", () => {
    for (const [i, locale] of LOCALES.entries()) for (const food of TYPICAL_FOODS) {
      // The way someone would type it: without notes such as "sliced" or "(dry)", and "2 cookies" rather than "2 cookies cookies".
      const said = plainText(food.portions[i]).replace(/\(.*?\)|,.*$|^薄切り|^卵|分$|蛋$/g, "").trim(), [read] = readMeasures(food.portions[i], locale);
      const typed = i === 0 && read.unit === null ? `${said.replace(/ (?!small|medium)[a-z]+$/, "")} ${food.names[0]}` : [`${said} ${food.names[i]}`, `${said}${food.names[i]}`, `${food.names[i]}${said}`][i];
      // Only the note says that a slice of watermelon is a large one.
      const wanted = read.size === "large" && !said.includes("大") ? "ask" : [food.id, food.grams];
      expect([locale, typed, enter(typed, locale)]).toEqual([locale, typed, wanted]);
    }
  });
  it("finds every common food by each of its names, and lists no exception for a food that isn't there", () => {
    const ids = new Set(TYPICAL_FOODS.map((f) => f.id));
    expect([...Object.keys(ONE), ...Object.keys(ALSO), ...Object.keys(LEADS_TO)].filter((id) => !ids.has(id))).toEqual([]);
    for (const [i, locale] of LOCALES.entries()) for (const food of TYPICAL_FOODS) {
      expect([locale, enter(food.names[i], locale)]).toEqual([locale, [food.id, food.grams]]);
      for (const word of ALSO[food.id]?.[i] ?? []) expect([word, searchFoods(none, word, locale).choices.map((c) => c.id)]).toEqual([word, expect.arrayContaining([`typical:${food.id}`])]);
    }
  });
});

it("asks how many rolls it was when 寿司8貫 is meant to be the rolls in the list", () => {
  const { amount, choices: [rolls] } = searchFoods(none, "寿司8貫", "ja");
  expect(rolls.name).toBe("巻き寿司");
  expect(shareOf(rolls, amount)).toBeNull();
});

describe("amounts of the user's own foods", () => {
  const recent = (...items: RecordData[]) => knownFoods(items.map((data, i) => ({ id: `r${i}`, data: { date: "2026-12-01", meal: "lunch", ...data } })));
  const saved = (...items: RecordData[]) => items.map((data, i) => ({ id: `s${i}`, data }));
  it("counts what the food says it holds, and asks when it says nothing", () => expectEnter("en", [
    // A number in a name is part of the name.
    ["2 samosas", ["recent:2samosas", 120]], ["samosas", "choose"], ["3 samosas", "choose"], ["1 samosa", "choose"],
    ["2 stew", "ask"], ["2 servings stew", "ask"], ["a stew", "ask"], ["400 g stew", ["recent:stew", 400]], ["300 ml stew", ["recent:stew", 300]],
    ["2 bananas", ["recent:banana", 236]], ["a banana", ["recent:banana", 118]], ["100 g banana", ["recent:banana", 100]], ["an egg", ["recent:boiledegg", 50]],
    ["2 pierogi", ["saved:s0", 50]], ["8 pierogi", ["saved:s0", 200]], ["2 servings pierogi", ["saved:s0", 400]], ["1 bowl laksa", ["saved:s1", 450]], ["2 bowls of laksa", ["saved:s1", 900]], ["2 laksa", "ask"], ["900 g laksa", ["saved:s1", 900]], ["1 cup laksa", "ask"],
    // No weight of its own, so a weight can't be used.
    ["100 g pie", "ask"], ["2 pie", "ask"], ["2 servings pie", ["saved:s2", 600]], ["pie", ["saved:s2", 300]],
    ["2 usual breakfast", ["meal:Usual breakfast", 800]], ["200 g usual breakfast", "ask"],
  ], {
    recent: recent({ item: "2 samosas", grams: 120, kcal: 300 }, { item: "Stew", grams: 350, kcal: 500 }, { item: "Banana", grams: 59, kcal: 53 }, { item: "Boiled egg", grams: 100, kcal: 155 }),
    savedFoods: saved({ name: "Pierogi", serving: "8 pieces", grams: 200, kcal: 400 }, { name: "Laksa", serving: "1 bowl (450 g)", kcal: 450, grams: 450 }, { name: "Pie", kcal: 300 }),
    savedMeals: saved({ name: "Usual breakfast", item: "Toast", kcal: 300 }, { name: "Usual breakfast", item: "Tea", kcal: 100 }),
  }));
  /** One usual food with this serving, 300 g and 300 kcal, and what each text logs. */
  const servings: [string, string, string, [string, number | "ask"][]][] = [
    ["en", "Grapes", "1 small bunch", [["10 grapes", "ask"], ["a grape", "ask"], ["2 bunches grapes", 600], ["1 small bunch grapes", 300], ["1 large bunch grapes", "ask"]]],
    ["en", "Cherries", "1 bowl", [["12 cherries", "ask"], ["5 pieces cherries", "ask"], ["half a bowl of cherries", 150]]],
    ["en", "Cherries", "1 punnet", [["12 cherries", "ask"]]], ["en", "Muesli", "50", [["1 muesli", "ask"]]], ["en", "Pizza", "2 slices", [["1 pizza", "ask"], ["3 slices pizza", 450]]],
    ["en", "Burrito", "1 burrito", [["2 burritos", 600]]], ["en", "Gyoza bites", "6 gyoza", [["3 gyoza bites", 150]]], ["en", "Bao", "1 large", [["2 bao", 600]]], ["en", "Bao", "1 box (6 pieces)", [["2 bao", 100], ["1 box bao", 300], ["3 pieces bao", 150]]], ["en", "Bao", "1 box (6)", [["2 bao", 100]]],
    ["en", "Strawberries", "1 bowl", [["5 strawberries", 75], ["2 bowls strawberries", 600]]],
    // Their own values, so not the common food's piece weight.
    ["en", "Burrito", "", [["a burrito", "ask"], ["burrito", 300]]], ["en", "Burrito", "1 wrap", [["2 burritos", "ask"]]], ["en", "Overnight oats", "1 jar", [["2 jars of overnight oats", 600]]], ["en", "Crumpets", "4 pack", [["1 pack of crumpets", "ask"]]],
    ["en", "Yoghurt 2%", "1 pot", [["2 yoghurt 2%", "ask"], ["yoghurt 2%", 300], ["2 pots of yoghurt 2%", 600]]], ["en", "Latte", "1 large cup", [["1 medium cup latte", "ask"], ["1 cup latte", 300]]],
    ["ja", "食パン", "6枚切り", [["食パン2枚", "ask"]]], ["ja", "たこ焼き", "8個", [["たこ焼き半分", "ask"], ["たこ焼き4個", 150]]], ["ja", "冷凍餃子", "1袋（12個）", [["冷凍餃子半分", "ask"]]], ["ja", "プロテイン", "1スクープ", [["プロテイン2スクープ", 600]]], ["ja", "チーズケーキ", "1ピース", [["チーズケーキ1ピース", 300]]], ["ja", "ビタミン", "2錠", [["ビタミン1錠", 150]]],
    ["ja", "クッキー", "2〜3枚", [["クッキー1枚", "ask"]]], ["ja", "豚汁", "1杯（250）", [["豚汁2", "ask"], ["豚汁1杯", 300]]], ["ja", "ヤクルト1000", "1本", [["ヤクルト1000 2本", 600]]], ["ja", "オロナミンC", "1本", [["オロナミンC2本", 600]]], ["ja", "日本酒", "1合", [["日本酒2合", 600], ["日本酒1升", 1800]]], ["ja", "牛丼", "1杯", [["牛丼大盛り", "ask"], ["牛丼並盛", "ask"]]],
    ["zh-CN", "半糖拿铁", "1杯", [["一杯半糖拿铁", 300], ["一杯半的半糖拿铁", 450]]], ["zh-CN", "美式", "1大杯", [["一中杯美式", "ask"], ["大杯美式", 300], ["一杯美式", 300]]], ["zh-CN", "草莓挞", "1盒（8-10个）", [["两个草莓挞", "ask"], ["一盒草莓挞", 300]]], ["zh-CN", "烧麦", "3-4个", [["两个烧麦", "ask"]]], ["zh-CN", "鱼丸", "三到四个", [["两个鱼丸", "ask"]]],
    ["zh-CN", "煎饼", "1张", [["两张煎饼", 600], ["煎饼2张", 600]]], ["zh-CN", "鸡翅", "1对", [["一对鸡翅", 300]]], ["zh-CN", "包子", "1屉（10个）", [["一屉包子", 300], ["三个包子", 90]]], ["zh-CN", "披萨", "1角", [["两角披萨", 600], ["一角披萨", 300]]], ["zh-CN", "蘋果", "1顆", [["兩顆蘋果", 600]]], ["zh-CN", "Oreo", "3块", [["Oreo两块", 200], ["Oreo2块", 200]]],
    ["ja", "ミニトマト", "1パック", [["ミニトマト5個", "ask"], ["ミニトマト2パック", 600], ["ミニトマト5", "ask"]]], ["ja", "冷凍春巻き", "1皿", [["冷凍春巻き3個", "ask"]]], ["ja", "ミニクロワッサン", "1袋（5個入り）", [["ミニクロワッサン2個", 120], ["ミニクロワッサン1袋", 300]]],
    ["ja", "食パン", "6枚切り1枚", [["食パン1枚", "ask"], ["食パン1斤", "ask"]]], ["ja", "ホームベーカリー食パン", "1斤", [["ホームベーカリー食パン1斤", 300], ["ホームベーカリー食パン半斤", 150]]], ["ja", "ご飯", "1膳", [["ご飯1膳", 300], ["ご飯2杯", 600]]], ["ja", "カレーライス", "1食", [["カレーライス1食", 300], ["カレーライス2人前", 600]]],
    ["ja", "カツ丼", "1杯", [["カツ丼1杯", 300], ["カツ丼2杯", 600], ["カツ丼半分", "ask"], ["カツ丼2", "ask"]]], ["ja", "牛乳", "コップ1杯", [["牛乳1杯", 300], ["牛乳2杯", 600]]], ["ja", "肉まん", "2人前", [["肉まん1人前", 150]]],
    ["zh-CN", "蛋挞", "1盒（6个）", [["一个蛋挞", 50], ["两盒蛋挞", 600]]], ["zh-CN", "小笼包", "1笼（8个）", [["三个小笼包", 112.5], ["一笼小笼包", 300]]], ["zh-CN", "小笼包", "一份（8个）", [["八个小笼包", 300]]],
    ["zh-CN", "草莓", "1盒", [["草莓5颗", 75], ["两盒草莓", 600]]], ["zh-CN", "猪肉水饺", "1盘", [["2个猪肉水饺", "ask"]]], ["zh-CN", "蛋白粉", "1勺", [["两勺蛋白粉", 600]]], ["zh-CN", "烤鸭", "四分之一只", [["半只烤鸭", 600], ["一只烤鸭", 1200]]], ["zh-CN", "大米粥", "1大碗", [["一碗大米粥", 300], ["一小碗大米粥", "ask"]]],
  ];
  it.each(servings)("%s: %s, saved as %s", (locale, name, serving, rows) =>
    expectEnter(locale, rows.map(([typed, grams]) => [typed, grams === "ask" ? "ask" : ["saved:s0", grams]]), { ...none, savedFoods: saved({ name, serving, grams: 300, kcal: 300 }) }));
  it("never reads a number in a name as an amount of the food", () => {
    const one = (locale: string, item: string, rows: Parameters<typeof expectEnter>[1]) => expectEnter(locale, rows, { ...none, recent: recent({ item, grams: 100, kcal: 200 }) });
    one("ja", "6枚切り食パン", [["6枚切り食パン", ["recent:6枚切り食ハン", 100]], ["6枚切り食パン2枚", "ask"], ["食パン2枚", "choose"]]);
    one("ja", "7種の野菜サラダ", [["7種の野菜サラダ1個", "ask"], ["7種の野菜サラダ200g", ["recent:7種の野菜サラタ", 200]]]);
    one("ja", "八つ橋", [["八つ橋2個", "ask"]]);
    one("ja", "鮭丼1杯", [["鮭", "choose"], ["鮭100g", "choose"]]);
    one("zh-CN", "三丁包子", [["两个三丁包子", "ask"], ["两个包子", "choose"], ["三丁包子", ["recent:三丁包子", 100]]]);
    one("zh-CN", "三杯鸡", [["一只鸡", "choose"], ["鸡100克", "choose"]]);
    one("zh-CN", "六个核桃", [["核桃30克", "choose"]]);
    one("en", "5 bean salad", [["3 bean salad", "choose"], ["5 bean salad", ["recent:5beansalad", 100]]]);
  });
  it("saves only the food that was named", () => {
    const usual = (locale: string, foods: RecordData[], rows: Parameters<typeof expectEnter>[1]) => expectEnter(locale, rows, { ...none, savedFoods: saved(...foods) });
    usual("en", [{ name: "Chocolate milk", serving: "1 glass", grams: 250, kcal: 190 }], [["30g milk chocolate", "choose"], ["250 ml chocolate milk", ["saved:s0", 250]]]);
    usual("en", [{ name: "Yoghurt 2%", serving: "1 pot", grams: 125, kcal: 80 }, { name: "2% milk", grams: 250, kcal: 120 }], [["2 yoghurts", "choose"], ["2 milks", "choose"], ["2% milk", ["saved:s1", 250]]]);
    usual("en", [{ name: "7up", serving: "1 can", grams: 330, kcal: 140 }], [["a 330ml can of 7up", ["saved:s0", 330]]]);
    usual("en", [{ name: "Whey protein", serving: "1 scoop in 300 ml water", kcal: 120 }, { name: "Protein bar", serving: "1 bar (20g protein)", kcal: 210 }, { name: "Skyr", serving: "1 pot (150g)", kcal: 100 }], [["30g whey protein", "ask"], ["60g protein bar", "ask"], ["75g skyr", ["saved:s2", 50]]]);
    usual("zh-CN", [{ name: "脱脂牛奶", serving: "1杯", grams: 250, kcal: 90 }, { name: "半脱脂牛奶", serving: "1杯", grams: 250, kcal: 120 }], [["250毫升半脱脂牛奶", ["saved:s1", 250]], ["一杯半脱脂牛奶", ["saved:s1", 250]], ["一杯脱脂牛奶", ["saved:s0", 250]]]);
    usual("zh-CN", [{ name: "粥", serving: "1碗", grams: 300, kcal: 140 }], [["百合粥", "new"], ["一碗粥", ["saved:s0", 300]]]);
    usual("ja", [{ name: "団子", serving: "1本", grams: 60, kcal: 120 }, { name: "味噌", serving: "大さじ1", grams: 18, kcal: 35 }, { name: "酢", serving: "1杯", grams: 15, kcal: 5 }], [["三食団子", "choose"], ["八丁味噌", "choose"], ["三杯酢", "choose"], ["団子2本", ["saved:s0", 120]]]);
    expectEnter("en", [["2 breakfasts", ["meal:Breakfast", 600]], ["breakfast 2", ["meal:Breakfast 2", 400]]], { ...none, savedMeals: saved({ name: "Breakfast", item: "Toast", kcal: 300 }, { name: "Breakfast 2", item: "Egg", kcal: 400 }) });
    expectEnter("ja", [["オートミール30g", "choose"]], { ...none, recent: recent({ item: "オートミール（水で調理）", grams: 234, kcal: 159 }) });
    expectEnter("en", [["a chicken sandwich", "ask"], ["chicken sandwich", ["recent:chickensandwich", 320]]], { ...none, recent: recent({ item: "Chicken sandwich", grams: 320, kcal: 700 }) });
  });
  it("tells words apart that differ only in a voiced mark", () => expectEnter("ja", [["ガツ", "new"], ["カツ", ["recent:カツ", 120]]], { ...none, recent: recent({ item: "カツ", grams: 120, kcal: 400 }) }));
  it("lets the user choose in languages without spaces too", () => {
    expectEnter("zh-CN", [["两个鸡蛋", "choose"], ["溏心鸡蛋", ["recent:溏心鸡蛋", 55]], ["水煮蛋", ["boiled-egg", 50]]], { ...none, recent: recent({ item: "溏心鸡蛋", grams: 55, kcal: 80 }) });
    expectEnter("ja", [["唐揚げ2個", "choose"], ["鶏の唐揚げ2個", ["saved:s0", 80]]], { ...none, savedFoods: saved({ name: "鶏の唐揚げ", serving: "4個", grams: 160, kcal: 400 }) });
  });
  it("lets the user choose when their own food only shares a word, or two have the name", () => {
    const sources = { ...none, recent: recent({ item: "Rice bowl", grams: 400, kcal: 600 }, { item: "Egg sandwich", grams: 150, kcal: 350 }) };
    expectEnter("en", [["rice", "choose"], ["rice bowl", ["recent:ricebowl", 400]], ["2 eggs", "choose"], ["boiled egg", ["boiled-egg", 50]]], sources);
    expect(searchFoods(sources, "2 eggs", "en").choices.map((c) => c.name).slice(0, 2)).toEqual(["Egg sandwich", "Boiled egg"]);
    expect(enter("bar", "en", { ...none, savedFoods: saved({ name: "Bar", grams: 40, kcal: 150 }, { name: "Bar", grams: 60, kcal: 220 }) })).toBe("choose");
  });
  it("offers that many portions only when the number may mean portions", () => {
    const sources = { ...none, savedFoods: saved({ name: "Laksa", serving: "1 bowl", kcal: 450, grams: 450 }), recent: recent({ item: "2 samosas", grams: 120, kcal: 300 }) };
    const offers = (typed: string) => { const found = searchFoods(sources, typed, "en"); return shareToOffer(found.choices[0], found.amount); };
    const wanted = { "2 laksa": 2, "5 ramen": 5, "2 yoghurts": 2, "50 strawberries": 5, "1 laksa": null, "6 laksa": null, "5 almonds": null, "3 prawns": null, "4 grapes": null, "3 tsp peanut butter": null, "2 dozen eggs": null, "4 samosas": null, "200 g laksa": null };
    expect(Object.fromEntries(Object.keys(wanted).map((typed) => [typed, offers(typed)]))).toEqual(wanted);
  });
  it("stays quick on a long text", () => {
    const start = performance.now();
    for (const text of ["1 ".repeat(1000), "one and a ".repeat(200), "三".repeat(1000), `${"a".repeat(1500)} 150 g`, "半个".repeat(500)]) for (const locale of LOCALES) searchFoods(none, text, locale);
    expect(performance.now() - start).toBeLessThan(5000);
  });
  it("remembers a new food by what was typed", () => {
    const fresh = (typed: string, locale = "en") => Object.values(searchFoods(none, typed, locale).fresh);
    expect([fresh("150 g moussaka"), fresh("2 samosas"), fresh("1 moussaka"), fresh("a moussaka"), fresh("7up"), fresh("おにぎり2個", "ja"), fresh("1个包子", "zh-CN")]).toEqual([["moussaka", 150], ["2 samosas", null], ["moussaka", null], ["moussaka", null], ["7up", null], ["おにぎり2個", null], ["包子", null]]);
    expect([fresh("a 150g moussaka"), fresh("1 pound cake"), fresh("1日分の野菜", "ja"), fresh("1番搾り350ml", "ja"), fresh("千切りキャベツ100g", "ja"), fresh("三つ葉10g", "ja"), fresh("3種のチーズ100g", "ja"), fresh("卵焼き150g位", "ja")]).toEqual([["moussaka", 150], ["pound cake", null], ["1日分の野菜", null], ["1番搾り", 350], ["千切りキャベツ", 100], ["三つ葉", 10], ["3種のチーズ", 100], ["卵焼き", 150]]);
    // A weight is only filled in when all of it was read, and when it is the only amount.
    expect([fresh("two hundred g moussaka"), fresh("several hundred g moussaka"), fresh("一百五十克包子", "zh-CN"), fresh("两瓶500毫升汽水", "zh-CN"), fresh("お好み焼き百五十グラム", "ja")]).toEqual([["moussaka", 200], ["several hundred g moussaka", null], ["包子", 150], ["两瓶500毫升汽水", null], ["お好み焼き", 150]]);
  });
});

it("reads typed numbers the same way everywhere", () => {
  expect(["1,000", "1,5", "1.5", "12,34", "1,234.5", "１２", "-3", "", "abc", "1,2,3", "0,125", "12,345"].map(toNumber)).toEqual([1000, 1.5, 1.5, 12.34, 1234.5, 12, -3, NaN, NaN, NaN, 0.125, 12345]);
});

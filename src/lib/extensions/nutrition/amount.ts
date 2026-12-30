/**
 * Reading an amount typed with a food. The rule, and why it asks where it does, is written down in
 * docs/nutrition-amounts.md. Change both together.
 */
export type Size = "small" | "medium" | "large";
/** A number of things: 6 pieces, 1 small bowl, ½ fruit. Without a unit it is a number alone. */
export type Measure = { count: number; unit: string | null; size: Size | null };
export type Amount =
  | { kind: "weight"; grams: number; volume: boolean }
  | ({ kind: "count" } & Measure)
  /** A number is there, but not what it means. */
  | { kind: "unclear" };
/** One way to read what was typed: the food's name, and the amount beside it. */
export type Reading = {
  name: string;
  amount: Amount | null;
  /** The name is only what is left once every number is taken out. */
  rest?: true;
};
/** The most one record can hold. */
export const MAX_GRAMS = 5000;

/** Digits as people type them: "1,000" is a thousand and "1,5" is one and a half. NaN when it isn't a number. */
export function toNumber(raw: string) {
  const text = raw.normalize("NFKC").trim();
  if (!text) return NaN;
  return Number(/^[+-]?[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/.test(text) ? text.replace(/,/g, "") : text.replace(/^([+-]?(?:\d+(?=,\d{1,2}$)|0)),(\d+)$/, "$1.$2"));
}

// Numbers. A number is read whole or not at all: "一百五十克" must never come out as 50 g.
const ONES = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const HAN = "一二三四五六七八九";
const HAN_NUMBER = `${HAN}十百千两兩零〇`;
const DIGITS = String.raw`\d+ \d{1,2}/\d{1,2}|\d{1,2}/\d{1,2}|\d{1,2}分の\d{1,2}|[${HAN}十]+分[之の][${HAN}十]+|[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+|,\d{1,2})?`;
/** Chinese numerals count only right before a unit, so 三文鱼 stays a salmon. */
const NUMERAL = `(?<![${HAN_NUMBER}点點])(?:半|[${HAN_NUMBER}]+(?:[点點][${HAN}零〇]+)?)`;
const WORD_PART = `(?:half|quarters?|hundred|${[...ONES].reverse().join("|")}|${TENS.join("|")}|an?)`;
const WORD = String.raw`(?<!\b(?:couple|few|several|dozen|thousand) )\b${WORD_PART}(?:(?: and |[ -])${WORD_PART}(?![a-z]))*(?: of an?)?(?= )`;
const AND_PART = " and (?:an? )?(?:half|quarter|1/2|1/4)(?![a-z\\d])";
function fromWords(text: string): number {
  const core = text.replace(/-/g, " ").replace(/(?<=.)(?: of)?(?: an?)?$/, "");
  if (/^an?$/.test(core)) return 1;
  const part = /^(?:(.+) and )?(?:(an?|one|two|three) )?(half|quarters?)$/.exec(core);
  if (part) return (part[1] ? fromWords(part[1]) : 0) + (part[2] ? Math.max(1, ONES.indexOf(part[2]) + 1) : 1) * (part[3] === "half" ? 0.5 : 0.25);
  const hundred = /^(?:(.+) )?hundred(?:(?: and)? (.+))?$/.exec(core);
  if (hundred) {
    const many = !hundred[1] || /^an?$/.test(hundred[1]) ? 1 : ONES.indexOf(hundred[1]) + 1;
    return many >= 1 && many <= 9 ? many * 100 + (hundred[2] ? fromWords(hundred[2]) : 0) : NaN;
  }
  const [tens, ones] = core.split(" ");
  if (core.split(" ").length > 2) return NaN;
  if (TENS.includes(tens)) { const more = ones ? ONES.indexOf(ones) + 1 : 0; return more <= 9 && (more || !ones) ? (TENS.indexOf(tens) + 2) * 10 + more : NaN; }
  return !ones && ONES.includes(tens) ? ONES.indexOf(tens) + 1 : NaN;
}
/** 二百五十, 一百零五, 两百, 一点五. Two digits side by side are a range (两三个), so they are no number. */
function fromHan(text: string): number {
  if (text === "半") return 0.5;
  const [whole, decimals] = text.split(/[点點]/);
  const digitOf = (c: string) => (c === "两" || c === "兩" ? 2 : HAN.indexOf(c) + 1);
  let total = 0, digit = 0, place = Infinity, zero = false;
  for (const c of whole) {
    const next = { 十: 10, 百: 100, 千: 1000 }[c];
    if (next) {
      if (next >= place) return NaN;
      total += (digit || 1) * next; place = next; digit = 0; zero = false;
    } else if (digit) return NaN;
    else if (c === "零" || c === "〇") zero = true;
    else digit = digitOf(c);
  }
  // 一百五 is 150, and 一百零五 is 105.
  total += digit * (digit && place > 10 && place < Infinity && !zero ? place / 10 : 1);
  return decimals ? Number(`${total}.${[...decimals].map((c) => (c === "零" || c === "〇" ? 0 : digitOf(c))).join("")}`) : total;
}
function valueOf(raw: string, decimalComma: boolean): number {
  const text = raw.toLowerCase().replace(/^(\d.*?)(?: of)? an?$/, "$1");
  const share = /^(.+)分[之の](.+)$/.exec(text);
  if (share) { const [below, above] = [share[1], share[2]].map((n) => (/^\d/.test(n) ? Number(n) : fromHan(n))); return above / below; }
  if (!/^\d/.test(text)) return /^[a-z]/.test(text) ? fromWords(text) : fromHan(text);
  const [, digits, more] = /^(.*?)(?: and (.+))?$/.exec(text)!;
  if (more) return valueOf(digits, decimalComma) + (/^\d/.test(more) ? valueOf(more, true) : fromWords(more));
  const [, whole, top, bottom] = /^(?:(\d+) )?(\d+)\/(\d+)$/.exec(digits) ?? [];
  // "11/2" was more likely 1 1/2 than five and a half.
  if (top && !whole && top.length > 1 && Number(top) > Number(bottom)) return NaN;
  if (top) return Number(whole ?? 0) + Number(top) / Number(bottom);
  // In Chinese and Japanese "2,3" is two or three.
  return !decimalComma && /^\d+,\d{1,2}$/.test(digits) ? NaN : toNumber(digits);
}

/** Grams in a unit of weight; a unit of volume counts one millilitre as a gram. Latin units first, then the others. */
type Weight = { grams: number; volume?: true; latin?: string; other: string };
const WEIGHTS: Weight[] = [
  { grams: 1000, latin: "kilogram(?:me)?s?|kilos?|kgs?", other: "公斤|千克|キログラム|キロ" },
  { grams: 1, latin: "gram(?:me)?s?|gms?|gr|g", other: "克|公克|グラム" },
  { grams: 29.57, volume: true, latin: String.raw`fl(?:uid|\.)? ?(?:ounces?|oz)`, other: "液量盎司" },
  { grams: 28.35, latin: "ounces?|oz", other: "盎司|オンス" },
  { grams: 453.6, latin: "pounds?|lbs?", other: "磅|ポンド" },
  { grams: 1, volume: true, latin: "millilit(?:er|re)s?|mls?|cc", other: "毫升|ミリリットル|ミリ" },
  { grams: 10, volume: true, latin: "centilit(?:er|re)s?|cl", other: "厘升" },
  { grams: 100, volume: true, latin: "decilit(?:er|re)s?|dl", other: "分升|デシリットル" },
  { grams: 1000, volume: true, latin: "lit(?:er|re)s?|l", other: "公升|リットル" },
];
/** In Japanese 斤 counts loaves of bread, 両 isn't used and a 升 is 1.8 litres. */
const CHINESE_WEIGHTS: Weight[] = [{ grams: 500, latin: "jin", other: "斤" }, { grams: 50, latin: "liang", other: "两|兩" }, { grams: 1000, volume: true, other: "升" }];
const JAPANESE_WEIGHTS: Weight[] = [{ grams: 1800, volume: true, other: "升" }];
type Unit = { latin?: string; other?: string; whole?: true };
/**
 * Units a portion can be measured in. `whole` ones count things as they come, so 个 and 個 can stand for
 * them. A unit no portion is measured in is still understood, and asks.
 */
const UNITS: Record<string, Unit> = {
  piece: { latin: "pieces?|pcs?", other: "ピース", whole: true }, 個: { other: "个|個|箇|ヶ|ケ|こ|コ|つ|颗|顆|粒", whole: true }, 只: { other: "只", whole: true },
  本: { other: "本", whole: true }, 根: { other: "根|条|條|支", whole: true }, 块: { other: "块|塊", whole: true }, 貫: { other: "貫", whole: true }, 玉: { other: "玉", whole: true }, 匹: { other: "匹|尾", whole: true },
  fillet: { latin: "fil(?:l)?ets?", other: "切り身|切身", whole: true }, patty: { latin: "patty|patties", whole: true }, link: { latin: "links?", whole: true }, cob: { latin: "cobs?|ears?", whole: true }, fruit: { latin: "fruits?", whole: true },
  bar: { latin: "bars?", whole: true }, stick: { latin: "sticks?", whole: true },
  slice: { latin: "slices?" }, square: { latin: "squares?" }, wedge: { latin: "wedges?" }, block: { latin: "blocks?" }, 枚: { other: "枚" }, 切れ: { other: "切れ|切" }, 片: { other: "片" }, 丁: { other: "丁" }, かけ: { other: "かけら?" }, 束: { other: "束" }, 株: { other: "株" },
  cup: { latin: "cups?", other: "カップ" }, bowl: { latin: "bowls?", other: "碗|椀" }, glass: { latin: "glass(?:es)?" }, mug: { latin: "mugs?" }, plate: { latin: "plates?", other: "盘|皿" }, dish: { latin: "dish(?:es)?", other: "碟" }, 茶碗: { other: "膳" },
  can: { latin: "cans?|tins?", other: "罐|听|缶" }, bottle: { latin: "bottles?", other: "瓶|ボトル" }, pint: { latin: "pints?" }, pack: { latin: "packs?|packets?", other: "盒|パック" }, bag: { latin: "bags?", other: "包|袋" },
  box: { latin: "box(?:es)?", other: "箱" }, pot: { latin: "pots?|tubs?" }, 桶: { other: "桶" }, 笼: { other: "笼" }, dozen: { latin: "dozen", other: "打|ダース" },
  handful: { latin: "handfuls?", other: "把|つかみ" }, bunch: { latin: "bunch(?:es)?", other: "串|房" }, serving: { latin: "servings?|portions?|helpings?", other: "份|人份|人前|人分|食(?!パン|べ)" },
  tablespoon: { latin: "tablespoons?|tbsps?|tbs", other: "汤匙|汤勺|大勺" }, teaspoon: { latin: "teaspoons?|tsps?", other: "茶匙|茶勺|小勺" }, scoop: { latin: "scoops?", other: "勺|スクープ" }, spoon: { latin: "spoons?|spoonfuls?" },
  jar: { latin: "jars?" }, carton: { latin: "cartons?" }, punnet: { latin: "punnets?" }, loaf: { latin: "loaf|loaves" }, ball: { latin: "balls?" },
  杯: { other: "杯" },
};
/** 三角 is a shape. */
const CHINESE_UNITS: Record<string, Unit> = { 张: { other: "张|張" }, 对: { other: "对|對" }, 屉: { other: "屉|屜" }, 壶: { other: "壶|壺" }, 角: { other: "(?<!三)角" } };
/** ゆで卵8分 was boiled for eight minutes. In Chinese, 百合 is a lily. */
const JAPANESE_UNITS: Record<string, Unit> = { 斤: { other: "斤" }, 合: { other: "合" }, 錠: { other: "錠|カプセル", whole: true }, 分: { other: "分" } };
/** Japanese names the container before the number: 茶碗1杯, 大さじ2. 丼 isn't here, because カツ丼 is a dish. */
const CONTAINERS: Record<string, { unit: string; size?: Size }> = {
  お茶碗: { unit: "茶碗" }, 茶碗: { unit: "茶碗" }, お椀: { unit: "bowl" }, 小鉢: { unit: "bowl", size: "small" }, 小皿: { unit: "dish", size: "small" }, グラス: { unit: "glass" }, コップ: { unit: "glass" }, マグカップ: { unit: "mug" }, ジョッキ: { unit: "ジョッキ" },
  小袋: { unit: "bag", size: "small" }, 小房: { unit: "bunch", size: "small" }, 大さじ: { unit: "tablespoon" }, 大匙: { unit: "tablespoon" }, 小さじ: { unit: "teaspoon" }, 小匙: { unit: "teaspoon" },
};
const SIZES: Record<string, Size> = { small: "small", little: "small", mini: "small", 小: "small", medium: "medium", 中: "medium", large: "large", big: "large", 大: "large" };
const latin = (words: string) => `(?:${words})(?!(?!x ?\\d)[a-z])`;
type Spelling = { latin?: string; other?: string };
const joined = (units: Spelling[]) => [...units.flatMap((u) => (u.latin ? [latin(u.latin)] : [])), ...units.flatMap((u) => (u.other ? u.other.split(/\|(?![^(]*\))/) : [])).sort((a, b) => b.length - a.length)].join("|");
const spelled = (word: string, { latin: a, other: b }: Spelling) => new RegExp(`^(?:${[a, b].filter(Boolean).join("|")})$`, "i").test(word);
const ROUGHLY = "(?:ほど|くらい|ぐらい|程度|前後|左右|分|位|弱(?!火)|強(?!力))";
const ABOUT = "約|约|大约|大概|差不多|およそ|だいたい";
/** The units half of one is said with. 半 after 克 or 毫升 begins the next word: 250毫升半脱脂牛奶. */
const HALVED = "(?<=[斤两兩磅]|千克|(?<![毫厘分])升|キロ|キログラム|(?<!ミリ|デシ)リットル|ポンド|kg)半(?!熟)";
/** What a Chinese size without a number can stand before. 小包子 and 大盘鸡 are foods. */
const SERVED = "(?:份|碗|杯|瓶|罐|盒|袋|桶|块|盘(?!鸡)|包(?!子))";
/** Everything that differs by language is in here: which words are units, and what a comma in a number means. */
function grammar(locale: string) {
  const weights = [...WEIGHTS, ...(locale === "ja" ? JAPANESE_WEIGHTS : CHINESE_WEIGHTS)], units = { ...UNITS, ...(locale === "ja" ? JAPANESE_UNITS : CHINESE_UNITS) };
  const counters = joined(Object.values(units).map(({ other }) => ({ other })));
  const [weight, unit, container] = [joined(weights), joined(Object.values(units)), Object.keys(CONTAINERS).join("|")];
  const number = `(?:${DIGITS})(?:${AND_PART})?(?:(?<=/\\d{1,2})(?: of)? an?(?= ))?|${WORD}`;
  const size = `(?:(small|little|mini|medium|large|big)(?: |$)|(?!大勺|小勺)([小中大])(?=${unit}))`;
  // container, number, numeral, size, unit, half, and a size in brackets. A numeral needs its unit.
  const measure = `(${container})? ?(?:(${number})(?![\\d.,/]* ?%) ?|(${NUMERAL})(?=[小中大]?(?:${unit})))(?:[x×*] ?)?${size}?(${unit})?(半(?!熟))?${ROUGHLY}?(?: ?\\(([小中大])\\))?`;
  return {
    weights, units, decimalComma: locale !== "ja" && locale !== "zh-CN",
    atStart: new RegExp(`^${measure} ?(?:of |の|的)?(.*)$`, "i"),
    atEnd: new RegExp(`^(.*?)( ?[x×*] ?| ?[,、] ?| |の|を)?${measure}$`, "i"),
    anywhere: new RegExp(measure, "gi"),
    weighed: new RegExp(`(?<![\\d.,/~〜-])(?:(?:${ABOUT}|~|≈) ?)?((?:${number})|(?:${NUMERAL})) ?(${weight})\\.?(?:(${HALVED})|(?<=[斤两兩])([${HAN}])(?=$|的))?${ROUGHLY}?(?: ?[x×*] ?(\\d{1,2})(?![\\d.])(?:${counters})?)?`, "gi"),
    times: new RegExp(`(?:^| )(${DIGITS}) ?[x×*] ?$`, "i"),
    leftover: new RegExp(`[~+-]?\\d[\\d.,/]*(?![\\d.,/]* ?%)(?:(?: ?[-~〜、] ?| to )\\d[\\d.,/]*)* ?(?:[x×*]|${weight}|${unit})?|(?:${NUMERAL})(?:${weight}|${unit})`, "gi"),
    /** 薯条大份 */
    sizedLast: locale === "zh-CN" ? new RegExp(`(?<=.)(?=[小中大]${SERVED}$)`) : null,
    unnumbered: new RegExp(`^(?:(?:(?:small|little|mini|medium|large|big) )?${latin(Object.values(units).flatMap((u) => u.latin ?? []).join("|"))} of .|(?:small|little|mini|medium|large|big) .)${locale === "zh-CN" ? `|^[小中大]${SERVED}.` : ""}`, "i"),
  };
}
const GRAMMARS = new Map<string, ReturnType<typeof grammar>>();
function grammarOf(locale: string) {
  const known = GRAMMARS.get(locale) ?? grammar(locale);
  GRAMMARS.set(locale, known);
  return known;
}
/** Whether a unit counts things as they come, rather than slices, spoons or bowls of them. */
export const isWhole = (unit: string | null) => unit === null || Boolean(UNITS[unit]?.whole);

const COUNTED_IN_KANA = ["ひとつ", "ふたつ", "みっつ", "よっつ", "いつつ"];
/** The text with full-width characters, fractions and spaces made plain. */
export function plainText(typed: string) {
  return typed.replace(/[\u00bc-\u00be\u2150-\u215e]/g, (c) => ` ${c.normalize("NFKC").replace("\u2044", "/")}`).normalize("NFKC").replace(/ひと(?=つかみ|切れ|口)/g, "1").replace(/ふた(?=つかみ|切れ|口)/g, "2").replace(/半分/g, "半個").replace(/^一半的?|的?一半$/g, "半个")
    .replace(/(?:ひとつ|ふたつ|みっつ|よっつ|いつつ)(?=の|$)/g, (word) => `${COUNTED_IN_KANA.indexOf(word) + 1}つ`).replace(/\s+/g, " ").trim();
}
/** Small words between a food and its amount: ご飯を150g, 米饭大概一碗. */
const TRAILING = new RegExp(`(?<=[^\\x00-\\x7f])(?: ?(?:を|${ABOUT}))+$`);
const clean = (name: string) => name.replace(/\(\s*\)/g, " ").replace(/\s+/g, " ").replace(/^(?:of |の|的|[\s,、:]+)+|[\s,、:]+$/gi, "").replace(TRAILING, "").trim();
type Parts = (string | undefined)[];
function measured([container, digits, numeral, sizeWord, sizeSign, unit, half, sizeAfter]: Parts, { units, decimalComma }: ReturnType<typeof grammar>): Measure {
  const box = container ? CONTAINERS[container] : null;
  const size = SIZES[(sizeWord ?? sizeSign ?? sizeAfter ?? "").toLowerCase()] ?? null;
  const id = box?.unit ?? (unit ? Object.keys(units).find((key) => spelled(unit, units[key])) ?? null : null);
  // 八点一个鸡蛋 is one egg at eight, not 8.1 of them.
  const time = /[点點](?!五$)/.test(numeral ?? "") && id !== null && Boolean(units[id]?.whole);
  return { count: time ? NaN : valueOf((digits ?? numeral)!, decimalComma) + (half ? 0.5 : 0), unit: id, size: box?.size ?? size };
}
/** Whether a reading is of one thing, such as "a banana" or "1 can of cola". */
export const isOne = ({ amount, rest }: Reading) => amount?.kind === "count" && amount.count === 1 && !rest;
const real = (count: number) => count > 0 && Number.isFinite(count);
/** A larger number alone was more likely a weight without its unit. */
export const MANY = 20;
const RANGE_BEFORE = new RegExp(`[\\d${HAN_NUMBER}] ?(?:[-~〜、到至]|to) ?$`), RANGE_AFTER = new RegExp(`^ ?(?:[-~〜、到至]|to) ?[\\d${HAN_NUMBER}]`);
/**
 * What a portion or serving says it is, once for each way it says it: "1 box (6 pieces)" is a box and
 * six pieces. A number counts things only if the word after it is part of the food's name, so "1 burrito"
 * is one burrito and "1 punnet" of grapes is nothing this can use. Two different numbers of one thing,
 * as in "6枚切り1枚", say nothing, and neither do a range, "4 pack" and how thick a loaf is cut.
 */
export function readMeasures(text: string, locale: string, isName?: (word: string) => boolean): Measure[] {
  const plain = plainText(text), found: Measure[] = [];
  for (const match of plain.matchAll(grammarOf(locale).anywhere)) {
    const read = measured(match.slice(1), grammarOf(locale));
    const before = plain.slice(0, match.index), after = plain.slice(match.index + match[0].length);
    if (!real(read.count) || RANGE_BEFORE.test(before) || RANGE_AFTER.test(after) || (read.count > 1 && /^\d+ ?pack$/i.test(match[0]))) continue;
    if (read.unit === null) {
      const noun = /^ ?([\p{L}\p{M}ー]+)/u.exec(after)?.[1], inside = /\($/.test(before.trim());
      if (noun ? isName && !isName(noun) : !read.size && !inside) continue;
      // "1杯（250）" is more likely a weight without its unit.
      if (found.length && !inside || (inside && read.count > MANY)) continue;
    }
    found.push(read);
  }
  return found.filter((m) => !(m.unit === "枚" && /\d枚切/.test(plain)) && found.every((o) => o.unit !== m.unit || (o.size === m.size && o.count === m.count)));
}
/** The single weight in a text, and the text without it. "2 x 150 g" is 300 g; two separate weights are unclear. */
export function readWeight(text: string, locale: string): Reading | null {
  const { weighed, weights, times: timesBefore, decimalComma } = grammarOf(locale);
  const plain = plainText(text), found = [...plain.matchAll(weighed)];
  if (!found.length) return null;
  const [match] = found, unit = weights.find((u) => spelled(match[2], u))!;
  let before = plain.slice(0, match.index);
  const times = timesBefore.exec(before);
  if (times) before = before.slice(0, times.index);
  const grams = Math.round((valueOf(match[1], decimalComma) + (match[3] ? 0.5 : match[4] ? (HAN.indexOf(match[4]) + 1) / 10 : 0)) * unit.grams * (times ? valueOf(times[1], decimalComma) : 1) * Number(match[5] ?? 1) * 10) / 10;
  const name = clean(`${before} ${plain.slice(match.index + match[0].length)}`);
  // In grams, "1.500" was more likely a thousand and a half.
  if (found.length > 1 || (unit.grams === 1 && /^\d{1,3}\.\d{3}$/.test(match[1]))) return { name: clean(plain.replace(weighed, " ")), amount: { kind: "unclear" } };
  return { name, amount: real(grams) && grams <= MAX_GRAMS ? { kind: "weight", grams, volume: Boolean(unit.volume) } : { kind: "unclear" } };
}
const ROUGH_START = new RegExp(`^(?:about|around|approx\\.?|${ABOUT}|~|≈) ?`, "i");
/** Japanese says a size with the portion (ご飯大盛り, 卵Lサイズ2個) or before the number (バナナ大1本), and 半ライス is a small one. */
const JAPANESE_SIZE = /の?(?:(大|特|L)|(小|S)|(並|普通|M))(?:盛り?|サイズ)の?|(?<=.)(?:(大)|(小)|(中))(?=[\d一二三四五六七八九十])|^(半)(?=[ァ-ヶ])/i;
/**
 * Every way to read what was typed, the one that keeps most of the text in the name first. Which one
 * is right depends on the foods there are: "7up" is a name, and "2 eggs" is one unless a food has that name.
 */
export function readings(typed: string, locale: string): Reading[] {
  const g = grammarOf(locale), text = plainText(typed), start = text.replace(ROUGH_START, "").replace(/^(?:a )?couple (?:of )?(?=.)/i, "2 ");
  const found: Reading[] = [{ name: text, amount: null }];
  const push = (name: string, amount: Amount, only?: { rest: true }) => { const tidy = clean(name); if (tidy) found.push({ name: tidy, amount, ...only }); };
  const count = (parts: Parts, name: (rest: string) => string, only?: { rest: true }) => {
    const [, , , sizeWord, sizeSign, unit] = parts, read = measured(parts, g);
    const as = (m: Measure): Amount => (real(m.count) ? { kind: "count", ...m } : { kind: "unclear" });
    const said = `${sizeWord ? `${sizeWord} ` : sizeSign ?? ""}${unit ?? ""}`;
    // A size or a unit may belong to the name: "small latte", "cup noodles".
    if (said && parts[1]) push(name(said), as({ ...read, unit: null, size: null }), only);
    push(name(""), as(read), only);
  };
  const weight = readWeight(start, locale);
  if (weight) {
    push(weight.name, weight.amount!);
    // "a 330 ml can of cola" is one of that weight. Beside any other amount it isn't clear what the weight is of.
    for (const inner of readings(weight.name, locale).slice(1)) if (inner.amount) push(inner.name, isOne(inner) ? weight.amount! : { kind: "unclear" }, isOne(inner) ? undefined : { rest: true });
  }
  const sized = locale === "ja" ? JAPANESE_SIZE.exec(start) : null;
  if (sized) {
    const size = sized[1] || sized[4] ? "large" : sized[3] || sized[6] ? "medium" : "small";
    for (const { name, amount, rest: only } of readings(`${start.slice(0, sized.index)} ${start.slice(sized.index + sized[0].length)}`, locale))
      push(name, !amount ? { kind: "count", count: 1, unit: null, size } : amount.kind === "count" ? { ...amount, size } : amount, only && { rest: only });
  }
  const first = g.atStart.exec(start);
  // "7up" is no count of ups: a bare number needs a space, a times sign or another script after it.
  if (first && (first[6] || first[3] || !/^[\d./,]+[a-z]/i.test(start) || /^[\d./,]+ ?[x×*]/i.test(start))) {
    // 一杯半脱脂牛奶 is a cup of 半脱脂牛奶 if there is such a food.
    if (first[7] && first[6]) push(`半${first[9]}`, { kind: "count", ...measured(first.slice(1, 7), g) });
    // 三食団子 and 八丁味噌 are names, though they begin like an amount.
    const inName = locale === "ja" && first[3] && first[3] !== "半" && !/[の ]$/.test(start.slice(0, start.length - first[9].length));
    count(first.slice(1, 9), (said) => `${said} ${first[9]}`, inName ? { rest: true } : undefined);
    // 一个大苹果
    if (locale === "zh-CN" && first[6] && !first[5] && /^[大小]./.test(first[9])) push(first[9].slice(1), { kind: "count", ...measured(first.slice(1, 9), g), size: SIZES[first[9][0]] });
  }
  const last = g.atEnd.exec(g.sizedLast ? start.replace(g.sizedLast, "1") : start);
  // Without a space, only another script shows where the name ends: バナナ1本 and Oreo2块, but not "b12".
  // A name can end in a number (ヤクルト1000 2本) if a unit follows the amount.
  const [before, unit] = [last?.[1] ?? "", last?.[8] ?? ""];
  if (last && (last[2] ? !/[./,-]$/.test(before) && (!/\d$/.test(before) || unit) : /[^\x00-\x7f)]\)?$/.test(before) || (/[a-z]$/i.test(before) && /[^\x00-\x7f]/.test(unit)))) {
    // The の of ひもの1枚 is part of the name, and the one of バナナの半分 isn't.
    if (last[2] === "の") count(last.slice(3, 11), (said) => `${last[1]}の${said}`);
    count(last.slice(3, 11), (said) => `${last[1]} ${said}`);
  }
  // "cup of coffee" and "large egg" are one of it.
  if (!first && g.unnumbered.test(start)) { const one = g.atStart.exec(`1 ${start}`); if (one) count(one.slice(1, 9), (said) => `${said} ${one[9]}`); }
  // A number nobody could read still means the food is known and its amount isn't.
  const rest = clean(start.replace(g.leftover, " "));
  if (rest && rest !== text) found.push({ name: rest, amount: { kind: "unclear" }, rest: true });
  return found;
}

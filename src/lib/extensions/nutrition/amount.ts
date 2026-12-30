/**
 * Reading an amount typed with a food. The rule, and why it asks where it does, is written down in
 * docs/nutrition-amounts.md. Change both together.
 */
export type Size = "small" | "medium" | "large";
/** A number of things: 6 pieces, 1 small bowl, ½ fruit. Without a unit it counts pieces. */
export type Measure = { count: number; unit: string | null; size: Size | null };
export type Amount =
  | { kind: "weight"; grams: number; volume: boolean }
  | ({ kind: "count" } & Measure)
  /** A number is there, but not what it means. */
  | { kind: "unclear" };
/** One way to read what was typed: the food's name, and the amount beside it. */
export type Reading = { name: string; amount: Amount | null };
/** The most one record can hold. */
export const MAX_GRAMS = 5000;

/** Digits as people type them: "1,000" is a thousand and "1,5" is one and a half. NaN when it isn't a number. */
export function toNumber(raw: string) {
  const text = raw.normalize("NFKC").trim();
  if (!text) return NaN;
  return Number(/^[+-]?[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/.test(text) ? text.replace(/,/g, "") : text.replace(/^([+-]?(?:\d+(?=,\d{1,2}$)|0)),(\d+)$/, "$1.$2"));
}
const WORDS: Record<string, number> = { half: 0.5, "half a": 0.5, "half an": 0.5, a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const HAN = "一二三四五六七八九";
const DIGITS = String.raw`\d+ \d{1,2}/\d{1,2}|\d{1,2}/\d{1,2}|[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+|,\d{1,2})?`;
/** Chinese numerals count only right before a unit, so 三文鱼 stays a salmon. */
const NUMERAL = `半|[${HAN}两兩]?十[${HAN}]?|[${HAN}两兩]`;
const WORD = String.raw`\b(?:half an?|half|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?= )`;
function valueOf(raw: string) {
  const text = raw.toLowerCase();
  if (text in WORDS) return WORDS[text];
  if (text === "半") return 0.5;
  if (/^\d/.test(text)) {
    const [, whole, top, bottom] = /^(?:(\d+) )?(\d+)\/(\d+)$/.exec(text) ?? [];
    return top ? Number(whole ?? 0) + Number(top) / Number(bottom) : toNumber(text);
  }
  const digit = (c: string) => (c === "两" || c === "兩" ? 2 : HAN.indexOf(c) + 1);
  const [tens, ones] = text.includes("十") ? text.split("十") : ["", text];
  return (text.includes("十") ? (tens ? digit(tens) : 1) * 10 : 0) + (ones ? digit(ones) : 0);
}

/** Grams in a unit of weight; a unit of volume counts one millilitre as a gram. Latin units first, then the others. */
const WEIGHTS: { grams: number; volume?: true; latin: string; other: string }[] = [
  { grams: 1000, latin: "kilogram(?:me)?s?|kilos?|kgs?", other: "公斤|千克|キログラム|キロ" },
  { grams: 1, latin: "gram(?:me)?s?|gr|g", other: "克|グラム" },
  { grams: 29.57, volume: true, latin: String.raw`fl(?:uid|\.)? ?(?:ounces?|oz)`, other: "液量盎司" },
  { grams: 28.35, latin: "ounces?|oz", other: "盎司|オンス" },
  { grams: 453.6, latin: "pounds?|lbs?", other: "磅|ポンド" },
  { grams: 500, latin: "jin", other: "斤" },
  { grams: 50, latin: "liang", other: "两|兩" },
  { grams: 1, volume: true, latin: "millilit(?:er|re)s?|mls?|cc", other: "毫升|ミリリットル|ミリ" },
  { grams: 10, volume: true, latin: "centilit(?:er|re)s?|cl", other: "厘升" },
  { grams: 100, volume: true, latin: "decilit(?:er|re)s?|dl", other: "分升|デシリットル" },
  { grams: 1000, volume: true, latin: "lit(?:er|re)s?|l", other: "公升|升|リットル" },
];
/** Units a portion can be measured in. Words for one plain piece are all "piece"; a unit nothing is measured in is still understood, and asks. */
const UNITS: Record<string, { latin?: string; other?: string }> = {
  piece: { latin: "pieces?|pcs?", other: "个|個|箇|ヶ|ケ|こ|コ|つ|只|颗|粒" },
  slice: { latin: "slices?" }, fillet: { latin: "fil(?:l)?ets?", other: "切り身|切身" }, patty: { latin: "patty|patties" }, link: { latin: "links?" }, square: { latin: "squares?" },
  wedge: { latin: "wedges?" }, cob: { latin: "cobs?|ears?" }, block: { latin: "blocks?" }, fruit: { latin: "fruits?" },
  cup: { latin: "cups?", other: "カップ" }, bowl: { latin: "bowls?", other: "碗" }, glass: { latin: "glass(?:es)?" }, mug: { latin: "mugs?" }, plate: { latin: "plates?", other: "盘|皿" }, dish: { latin: "dish(?:es)?", other: "碟" },
  can: { latin: "cans?|tins?", other: "罐|听|缶" }, bottle: { latin: "bottles?", other: "瓶|ボトル" }, pint: { latin: "pints?" }, pack: { latin: "packs?|packets?", other: "盒|パック" }, bag: { latin: "bags?", other: "包|袋" },
  box: { latin: "box(?:es)?", other: "箱" }, bar: { latin: "bars?" }, pot: { latin: "pots?|tubs?" }, scoop: { latin: "scoops?" }, stick: { latin: "sticks?" }, dozen: { latin: "dozen", other: "打|ダース" },
  handful: { latin: "handfuls?", other: "把|つかみ" }, bunch: { latin: "bunch(?:es)?", other: "串|房" }, serving: { latin: "servings?|portions?|helpings?", other: "份|人前|人分" },
  tablespoon: { latin: "tablespoons?|tbsps?|tbs", other: "汤匙|大勺" }, teaspoon: { latin: "teaspoons?|tsps?", other: "茶匙|小勺" },
  杯: { other: "杯" }, 本: { other: "本" }, 枚: { other: "枚" }, 切れ: { other: "切れ|切" }, 片: { other: "片" }, 块: { other: "块|塊" }, 根: { other: "根|条|支" }, 貫: { other: "貫" }, 玉: { other: "玉" }, 丁: { other: "丁" },
  かけ: { other: "かけら?" }, 匹: { other: "匹|尾" }, 合: { other: "合" }, 束: { other: "束" }, 株: { other: "株" },
};
/** Japanese names the container before the number: 茶碗1杯, 大さじ2. */
const CONTAINERS: Record<string, { unit: string; size?: Size }> = {
  茶碗: { unit: "茶碗" }, 小鉢: { unit: "bowl", size: "small" }, 小皿: { unit: "dish", size: "small" }, グラス: { unit: "glass" }, マグカップ: { unit: "mug" }, コップ: { unit: "コップ" }, ジョッキ: { unit: "ジョッキ" }, 丼: { unit: "丼" }, どんぶり: { unit: "丼" },
  小袋: { unit: "bag", size: "small" }, 小房: { unit: "bunch", size: "small" }, 大さじ: { unit: "tablespoon" }, 大匙: { unit: "tablespoon" }, 小さじ: { unit: "teaspoon" }, 小匙: { unit: "teaspoon" },
};
const SIZES: Record<string, Size> = { small: "small", little: "small", mini: "small", 小: "small", medium: "medium", 中: "medium", large: "large", big: "large", 大: "large" };
const latin = (words: string) => `(?:${words})(?![a-z])`;
const joined = (units: { latin?: string; other?: string }[]) => [...units.flatMap((u) => (u.latin ? [latin(u.latin)] : [])), ...units.flatMap((u) => (u.other ? [u.other] : [])).join("|").split("|").sort((a, b) => b.length - a.length)].join("|");
const [WEIGHT, UNIT, CONTAINER] = [joined(WEIGHTS), joined(Object.values(UNITS)), Object.keys(CONTAINERS).join("|")];
const named = (word: string, unit: { latin?: string; other?: string }) => new RegExp(`^(?:${[unit.latin, unit.other].filter(Boolean).join("|")})$`, "i").test(word);
const unitOf = (word: string) => Object.keys(UNITS).find((id) => named(word, UNITS[id])) ?? null;
const SIZE = `(?:(small|little|mini|medium|large|big)(?: |$)|([小中大])(?=${UNIT}))`;
/** container, number, size, unit, and what follows them. A numeral needs its unit. */
const MEASURE = `(${CONTAINER})? ?(?:(${DIGITS}|${WORD})(?![\\d.,/]* ?%) ?|(${NUMERAL})(?=[小中大]?(?:${UNIT})))(?:[x×*] ?)?${SIZE}?(${UNIT})?(半(?!熟))?(?:ほど|くらい|ぐらい|程度|分)?`;
const AT_START = new RegExp(`^${MEASURE} ?(?:of |の)?(.*)$`, "i"), AT_END = new RegExp(`^(.*?)( ?[x×*] ?| )?${MEASURE}$`, "i"), ANYWHERE = new RegExp(MEASURE, "i");
const WEIGHED = new RegExp(`(^|[^\\d.,/-])((?:${DIGITS}|${WORD})|(?:${NUMERAL})) ?(${WEIGHT})\\.?`, "gi");
const TIMES = new RegExp(`(?:^| )(${DIGITS}) ?[x×*] ?$`, "i");

/** The text with full-width characters, fractions and spaces made plain. */
export function plainText(typed: string) {
  return typed.replace(/[\u00bc-\u00be\u2150-\u215e]/g, (c) => ` ${c.normalize("NFKC").replace("\u2044", "/")}`).normalize("NFKC").replace(/ひとつかみ/g, "1つかみ").replace(/半分/g, "半個").replace(/\s+/g, " ").trim();
}
const clean = (name: string) => name.replace(/\(\s*\)/g, " ").replace(/\s+/g, " ").replace(/^(?:of |の|[\s,、:]+)+|[\s,、:]+$/gi, "").trim();
type Parts = (string | undefined)[];
function measure([container, digits, numeral, sizeWord, sizeSign, unit, half]: Parts, withSize = true): Measure {
  const box = container ? CONTAINERS[container] : null;
  const size = SIZES[(sizeWord ?? sizeSign ?? "").toLowerCase()] ?? null;
  return { count: valueOf((digits ?? numeral)!) + (half ? 0.5 : 0), unit: box?.unit ?? (unit ? unitOf(unit) : null), size: box?.size ?? (withSize ? size : null) };
}
/** The measure in a portion or serving: "½ cup, shelled", "1 个（中）", "茶碗1杯". */
export function readMeasure(text: string): Measure | null {
  const plain = plainText(text), found = ANYWHERE.exec(plain);
  if (!found) return null;
  const read = measure(found.slice(1)), inside = /\(([小中大])\)/.exec(plain);
  return read.count > 0 && Number.isFinite(read.count) ? { ...read, size: read.size ?? (inside ? SIZES[inside[1]] : null) } : null;
}
/** The single weight in a text, and the text without it. "2 x 150 g" is 300 g; two separate weights are unclear. */
export function readWeight(text: string): Reading | null {
  const found = [...plainText(text).matchAll(WEIGHED)];
  if (!found.length) return null;
  const [match] = found, plain = plainText(text);
  const unit = WEIGHTS.find((u) => named(match[3], u))!;
  let before = plain.slice(0, match.index) + match[1];
  const times = TIMES.exec(before);
  if (times) before = before.slice(0, times.index);
  const grams = Math.round(valueOf(match[2]) * unit.grams * (times ? valueOf(times[1]) : 1) * 10) / 10;
  const name = clean(`${before} ${plain.slice(match.index + match[0].length)}`);
  return { name, amount: found.length === 1 && grams > 0 && grams <= MAX_GRAMS ? { kind: "weight", grams, volume: Boolean(unit.volume) } : { kind: "unclear" } };
}
/**
 * Every way to read what was typed, the one that keeps most of the text in the name first. Which one
 * is right depends on the foods there are: "7up" is a name, and "2 eggs" is one unless a food has that name.
 */
export function readings(typed: string): Reading[] {
  const text = plainText(typed), start = text.replace(/^(?:about|around|approx\.?|约|約|大约|~|≈) ?/i, "");
  const found: Reading[] = [{ name: text, amount: null }];
  const push = (name: string, amount: Amount) => { const tidy = clean(name); if (tidy) found.push({ name: tidy, amount }); };
  const count = (parts: Parts, name: (rest: string) => string) => {
    const [, , , sizeWord, sizeSign, unit] = parts;
    const as = (m: Measure) => (m.count > 0 && Number.isFinite(m.count) ? { kind: "count" as const, ...m } : { kind: "unclear" as const });
    const said = `${sizeWord ? `${sizeWord} ` : sizeSign ?? ""}${unit ?? ""}`;
    // A size or a unit may belong to the name: "small latte", "cup noodles".
    if (said && parts[1]) push(name(said), as({ ...measure(parts), unit: null, size: null }));
    push(name(""), as(measure(parts)));
  };
  const weight = readWeight(start);
  if (weight) push(weight.name, weight.amount!);
  const first = AT_START.exec(start);
  // "7up" is no count of ups: a bare number needs a space, a times sign or another script after it.
  if (first && (first[6] || first[3] || !/^[\d./,]+[a-z]/i.test(start) || /^[\d./,]+ ?[x×*]/i.test(start))) count(first.slice(1, 8), (said) => `${said} ${first[8]}`);
  const last = AT_END.exec(start);
  // Without a space, only a name in another script can end where the number starts: バナナ1本, but not "b12".
  if (last && (last[2] ? !/[\d./,-]$/.test(last[1]) : /[^\x00-\x7f)]\)?$/.test(last[1]))) count(last.slice(3, 10), (said) => `${last[1]} ${said}`);
  // A number nobody could read still means the food is known and its amount isn't.
  const rest = clean(start.replace(new RegExp(`[~+-]?\\d[\\d.,/]*(?![\\d.,/]* ?%)(?: ?[-~] ?\\d[\\d.,/]*)* ?(?:[x×*]|${WEIGHT}|${UNIT})?`, "gi"), " "));
  if (rest && rest !== text) found.push({ name: rest, amount: { kind: "unclear" } });
  return found;
}

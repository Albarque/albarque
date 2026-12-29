/**
 * An amount typed with a food: "150 g rice", "rice 150g", "2 eggs", "banana x2". Without one, the
 * usual portion is meant. Full-width digits from an East Asian keyboard count too.
 */
export function parseAmount(typed: string): { query: string; grams: number | null; servings: number } {
  const text = typed.replace(/½/g, "0.5").normalize("NFKC").trim();
  const number = (raw: string) => Number(raw.replace(",", "."));
  const none = { query: text, grams: null, servings: 1 };
  const weight = /(^|\s|[^\d.,])(\d+(?:[.,]\d+)?)\s*(?:grams?|gr|g|ml|克|毫升|グラム)(?![a-z])/i.exec(text);
  if (weight) {
    const query = `${text.slice(0, weight.index)}${weight[1]}${text.slice(weight.index + weight[0].length)}`.replace(/\s+/g, " ").trim();
    const grams = number(weight[2]);
    if (query && grams > 0 && grams <= 5000) return { query, grams, servings: 1 };
  }
  const count = /^(\d+(?:[.,]\d+)?)\s*(?:[x×]\s*|(?:個|つ|枚|本|杯|碗|份|个|片)の?\s*|\s)(.+)$/i.exec(text) ?? null;
  const after = /^(.+?)\s*[x×]\s*(\d+(?:[.,]\d+)?)$/i.exec(text);
  const [servings, query] = count ? [number(count[1]), count[2].trim()] : after ? [number(after[2]), after[1].trim()] : [0, ""];
  return query && servings > 0 && servings <= 20 ? { query, grams: null, servings } : none;
}

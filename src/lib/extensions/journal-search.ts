/**
 * Full-text search over diary entries, shared by the server (finding entries)
 * and the page (marking what matched). Every word has to appear somewhere in
 * the entry, in any order; a phrase in quotes has to appear as written. Case,
 * accents on Latin letters and full-width forms don't matter.
 */

const LATIN_ACCENTS = /[\u0300-\u036f]/g;
/** A character, with a voicing mark that is a character of its own: half-width ｶﾞ, or か followed by a combining mark. */
const CHARACTER = /[^][\u3099\u309a\uff9e\uff9f]?/gu;
/** One character as search compares it. It can become several characters, or none. */
function foldCharacter(character: string) {
  // Only Latin accents go: removing every mark would also turn が into か.
  return character.normalize("NFD").replace(LATIN_ACCENTS, "").normalize("NFKC").toLowerCase();
}
/** The text as search compares it, and for each of its characters where it came from. */
function fold(text: string) {
  let folded = "";
  const from: number[] = [];
  let at = 0;
  for (const [character] of text.matchAll(CHARACTER)) {
    const next = foldCharacter(character);
    folded += next;
    for (let i = 0; i < next.length; i++) from.push(at);
    at += character.length;
  }
  from.push(at);
  return { folded, from };
}
/** The words and quoted phrases of what someone typed in the search box. */
export function searchTerms(query: string): string[] {
  const terms: string[] = [];
  for (const [, phrase, word] of query.matchAll(/["“”「]([^"“”「」]+)["“”」]|([^\s"“”「」]+)/g)) {
    const term = fold((phrase ?? word).trim().replace(/\s+/g, " ")).folded;
    if (term && !terms.includes(term)) terms.push(term);
  }
  return terms.slice(0, 12);
}
export function matchesTerms(text: string, terms: string[]) {
  if (!terms.length) return true;
  const { folded } = fold(text);
  return terms.every((term) => folded.includes(term));
}
/** Where the terms appear in the text, in order and without overlaps, as [start, end) pairs. */
export function matchRanges(text: string, terms: string[]): [number, number][] {
  if (!terms.length) return [];
  const { folded, from } = fold(text);
  const found: [number, number][] = [];
  for (const term of terms) {
    for (let at = folded.indexOf(term); at !== -1; at = folded.indexOf(term, at + term.length)) {
      const last = from[at + term.length - 1];
      // The end is the start of the next original character after the last one that matched.
      let end = at + term.length;
      while (end < from.length - 1 && from[end] === last) end++;
      found.push([from[at], from[end]]);
    }
  }
  found.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged: [number, number][] = [];
  for (const range of found) {
    const previous = merged[merged.length - 1];
    if (previous && range[0] <= previous[1]) previous[1] = Math.max(previous[1], range[1]);
    else merged.push([...range]);
  }
  return merged;
}
/** A short piece of the text around the first match, cut at spaces where there are any. */
export function snippetOf(text: string, terms: string[], length = 180) {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= length) return flat;
  const first = matchRanges(flat, terms)[0]?.[0] ?? 0;
  let start = Math.max(0, Math.min(first - Math.floor(length / 3), flat.length - length));
  if (start > 0) {
    const space = flat.indexOf(" ", start);
    if (space !== -1 && space < first && space - start < 20) start = space + 1;
  }
  let end = Math.min(flat.length, start + length);
  if (end < flat.length) {
    const space = flat.lastIndexOf(" ", end);
    if (space > first && end - space < 20) end = space;
  }
  return `${start > 0 ? "…" : ""}${flat.slice(start, end).trim()}${end < flat.length ? "…" : ""}`;
}

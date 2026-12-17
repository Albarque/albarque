import { diffTokens, type DiffLine } from "./line-diff";

export type TextChange = DiffLine;
/** Above this many token pairs, lines are matched first and words only inside changed lines. */
const MAX_WORD_PAIRS = 4_000_000;
/** An unchanged run up to this long is folded into the changes around it when both are at least as long. */
const MAX_ABSORBED = 12;
/** Below this share of kept text, marks would cover nearly the whole message. */
const MIN_KEPT_SHARE = 0.3;

/** Letters and digits only, so spaces and punctuation do not count as shared wording. */
const wordLength = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, "").length;

function words(text: string): string[] {
  // Intl.Segmenter finds Japanese and Chinese words, which have no spaces between them.
  if (typeof Intl.Segmenter !== "function") return text.match(/\n|[^\S\n]+|[\w'’]+|[^]/gu) ?? [];
  return Array.from(new Intl.Segmenter(undefined, { granularity: "word" }).segment(text), (part) => part.segment);
}

/** Lines with their line break attached. */
const lines = (text: string) => text.match(/[^\n]*\n|[^\n]+/g) ?? [];

function diffWords(before: string, after: string): TextChange[] {
  // Keeping a real word outweighs keeping any punctuation it would displace.
  return diffTokens(words(before), words(after), (token) => 1 + 4 * wordLength(token));
}

/** Joins neighbours and puts each change's removed text before its added text. */
function joinRuns(parts: TextChange[]): TextChange[] {
  const runs: TextChange[] = [];
  let removed = "", added = "";
  const flush = () => {
    if (removed) runs.push({ kind: "removed", text: removed });
    if (added) runs.push({ kind: "added", text: added });
    removed = ""; added = "";
  };
  for (const part of parts) {
    if (!part.text) continue;
    if (part.kind === "removed") removed += part.text;
    else if (part.kind === "added") added += part.text;
    else {
      flush();
      const last = runs.at(-1);
      if (last?.kind === "same") last.text += part.text;
      else runs.push({ ...part });
    }
  }
  flush();
  return runs;
}

/**
 * Rewrites short unchanged runs between two larger changes as part of the
 * change, so a reworded phrase reads as one replacement instead of scattered
 * particles. Line breaks always stay, which keeps paragraphs apart.
 */
function absorbShortRuns(runs: TextChange[]): TextChange[] {
  for (;;) {
    const changeSize = (index: number, step: 1 | -1) => {
      let size = 0;
      for (let at = index + step; runs[at] && runs[at].kind !== "same"; at += step) size = Math.max(size, wordLength(runs[at].text));
      return size;
    };
    const index = runs.findIndex((run, at) => {
      if (run.kind !== "same" || at === 0 || at === runs.length - 1 || run.text.includes("\n")) return false;
      const size = wordLength(run.text);
      return size <= Math.min(MAX_ABSORBED, changeSize(at, -1), changeSize(at, 1));
    });
    if (index < 0) return runs;
    const { text } = runs[index];
    runs = joinRuns([...runs.slice(0, index), { kind: "removed", text }, { kind: "added", text }, ...runs.slice(index + 1)]);
  }
}

/**
 * Word-level diff of two messages for reading, in any language. Joining the
 * "same" and "added" parts gives `after`; "same" and "removed" give `before`
 * (both with line endings normalized to "\n").
 */
export function diffText(before: string, after: string): TextChange[] {
  const a = before.replace(/\r\n?/g, "\n"), b = after.replace(/\r\n?/g, "\n");
  if (words(a).length * words(b).length <= MAX_WORD_PAIRS) return absorbShortRuns(joinRuns(diffWords(a, b)));
  const runs = joinRuns(diffTokens(lines(a), lines(b)));
  return absorbShortRuns(joinRuns(runs.flatMap((run, index) => {
    const next = runs[index + 1];
    if (run.kind === "removed" && next?.kind === "added") return diffWords(run.text, next.text);
    return run.kind === "added" && runs[index - 1]?.kind === "removed" ? [] : [run];
  })));
}

/** True when so little wording survives that marking the changes would not help the reader. */
export function isMostlyRewritten(changes: TextChange[]): boolean {
  const size = { same: 0, added: 0, removed: 0 };
  for (const change of changes) size[change.kind] += wordLength(change.text);
  // Against the shorter version, so a draft that was only extended or only trimmed keeps its marks.
  const shorter = size.same + Math.min(size.added, size.removed);
  return shorter > 0 && size.same / shorter < MIN_KEPT_SHARE;
}

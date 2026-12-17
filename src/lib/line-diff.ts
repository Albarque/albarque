export type DiffLine = { kind: "same" | "added" | "removed"; text: string };
export type DiffBlock = DiffLine | { kind: "skipped"; count: number };
const MAX_CELLS = 4_000_000;
/** Whether a full comparison of lists this long fits in the table `diffTokens` builds. */
export const fitsDiffTable = (a: number, b: number) => (a + 1) * (b + 1) <= MAX_CELLS;
/**
 * Line diff for showing a suggested note edit. Very large bodies fall back
 * to "everything removed, everything added" (see `diffTokens`).
 */
export function diffLines(before: string, after: string): DiffLine[] {
  return diffTokens(before.split("\n"), after.split("\n"));
}
/**
 * Heaviest common subsequence of two token lists, with the shared start and
 * end trimmed first. `weight` is a positive integer saying how much keeping a
 * token is worth; by default all count the same. When the table would be too
 * large, everything in the middle is removed and added instead of spending
 * seconds on it.
 */
export function diffTokens(a: string[], b: string[], weight: (token: string) => number = () => 1): DiffLine[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length, endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  const head = a.slice(0, start).map((text) => ({ kind: "same" as const, text }));
  const tail = a.slice(endA).map((text) => ({ kind: "same" as const, text }));
  const midA = a.slice(start, endA), midB = b.slice(start, endB);
  if (!fitsDiffTable(midA.length, midB.length)) {
    return [...head, ...midA.map((text) => ({ kind: "removed" as const, text })), ...midB.map((text) => ({ kind: "added" as const, text })), ...tail];
  }
  // lengths[i][j] is the weight of the best common subsequence of midA[i..] and midB[j..].
  const width = midB.length + 1;
  const lengths = new Uint32Array((midA.length + 1) * width);
  for (let i = midA.length - 1; i >= 0; i--) {
    const value = weight(midA[i]);
    for (let j = midB.length - 1; j >= 0; j--) {
      lengths[i * width + j] = midA[i] === midB[j] ? lengths[(i + 1) * width + j + 1] + value : Math.max(lengths[(i + 1) * width + j], lengths[i * width + j + 1]);
    }
  }
  const middle: DiffLine[] = [];
  let i = 0, j = 0;
  while (i < midA.length && j < midB.length) {
    if (midA[i] === midB[j]) { middle.push({ kind: "same", text: midA[i] }); i++; j++; }
    else if (lengths[(i + 1) * width + j] >= lengths[i * width + j + 1]) middle.push({ kind: "removed", text: midA[i++] });
    else middle.push({ kind: "added", text: midB[j++] });
  }
  while (i < midA.length) middle.push({ kind: "removed", text: midA[i++] });
  while (j < midB.length) middle.push({ kind: "added", text: midB[j++] });
  return [...head, ...middle, ...tail];
}
/** Keeps `context` unchanged lines around each change and folds longer unchanged runs. */
export function foldUnchanged(lines: DiffLine[], context = 2): DiffBlock[] {
  const keep = lines.map((line) => line.kind !== "same");
  const near = lines.map((_, index) => {
    for (let offset = -context; offset <= context; offset++) if (keep[index + offset]) return true;
    return false;
  });
  const blocks: DiffBlock[] = [];
  for (let index = 0; index < lines.length; index++) {
    if (near[index]) { blocks.push(lines[index]); continue; }
    const last = blocks.at(-1);
    if (last?.kind === "skipped") last.count++;
    else blocks.push({ kind: "skipped", count: 1 });
  }
  return blocks;
}

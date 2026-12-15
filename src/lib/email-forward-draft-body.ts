/** Separate user-authored text from the original email. */
export function splitForwardDraft(body: string): { note: string; original: string } | null {
  const separator = /(?:^|\r?\n\r?\n|\r?\n)(?=---------- Forwarded message ---------\r?\nFrom:)/u.exec(body);
  if (!separator) return null;
  return { note: body.slice(0, separator.index), original: body.slice(separator.index + separator[0].length) };
}
export function joinForwardDraft(note: string, original: string) {
  return note ? note + "\n\n" + original : original;
}

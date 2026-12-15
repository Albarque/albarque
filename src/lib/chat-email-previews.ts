export type ChatEmailPart = { kind: "markdown" | "email"; text: string };
/** Presentation only: never creates a saved draft or grants authority to send. */
export function chatEmailParts(body: string): ChatEmailPart[] {
  const parts: ChatEmailPart[] = [];
  const markdown = (text: string) => {
    // Compatibility for older Japanese drafts with a standalone salutation,
    // conventional closing and a standalone signature. Ambiguous prose stays prose.
    const legacy = /(?:^|\n\n)([^\n]{1,50}(?:先生|様)[ \t]*\n\n[\s\S]*?(?:よろしくお願い(?:いたします|致します|申し上げます)|よろしくお願いいたします)[。.]?\s*\n\n[^\n]{1,40})(?=\n\n|$)/g;
    let cursor = 0;
    for (const match of text.matchAll(legacy)) {
      const start = match.index! + match[0].indexOf(match[1]);
      if (start > cursor) parts.push({ kind: "markdown", text: text.slice(cursor, start) });
      parts.push({ kind: "email", text: match[1] });
      cursor = start + match[1].length;
    }
    if (cursor < text.length) parts.push({ kind: "markdown", text: text.slice(cursor) });
  };
  // Consume all fences so examples/code in another language remain untouched.
  const fence = /^(`{3,}|~{3,})([^\n]*)\n([\s\S]*?)^\1[ \t]*(?:\n|$)/gm;
  let cursor = 0;
  for (const match of body.matchAll(fence)) {
    markdown(body.slice(cursor, match.index));
    const legacyEmail = !match[2].trim() && /^(?:(?:Subject|件名|主题)[:：][^\n]*\n+)?[^\n]{1,50}(?:先生|様)[ \t]*\n\n[\s\S]+?よろしくお願い(?:いたします|致します|申し上げます)[。.]?\s*\n\n\S[\s\S]*$/u.test(match[3].trim());
    const email = /^(?:email|email-draft)\s*$/i.test(match[2]) || legacyEmail;
    parts.push({ kind: email ? "email" : "markdown", text: email ? match[3].replace(/\n$/, "") : match[0] });
    cursor = match.index! + match[0].length;
  }
  markdown(body.slice(cursor));
  return parts;
}

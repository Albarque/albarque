const PREVIEW_INPUT_LIMIT = 8192;
const PREVIEW_OUTPUT_LIMIT = 180;
export function categoryPreviewSnippet(message: {
  text_body?: string | null;
  html_body?: string | null;
}) {
  const body = (message.text_body ?? message.html_body ?? "").slice(0, PREVIEW_INPUT_LIMIT);
  let text = "";
  let textStart = 0;
  let searchFrom = 0;

  // Keep the existing tag-like removal rules without rescanning unfinished tags.
  while (searchFrom < body.length) {
    const opening = body.indexOf("<", searchFrom);
    if (opening === -1) break;
    const closing = body.indexOf(">", opening + 1);
    if (closing === -1) break;
    searchFrom = closing + 1;
    if (closing === opening + 1) continue; // Leave literal <> pairs intact.
    text += body.slice(textStart, opening) + " ";
    textStart = searchFrom;
  }

  return (text + body.slice(textStart))
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, PREVIEW_OUTPUT_LIMIT);
}

import { type ReactNode } from "react";
const httpUrlPattern = /https?:\/\/[^\s<>"']+/gi;
const trailingUrlPunctuationPattern = /[.,;:!?)}\]、。！？）］｝]+$/u;
type EmailPlainTextProps = {
  className?: string;
  text: string;
};
export function EmailPlainText({ className, text }: EmailPlainTextProps) {
  return <div className={className}>{linkifyPlainEmailText(text)}</div>;
}
function linkifyPlainEmailText(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let previousEnd = 0;

  for (const [index, match] of Array.from(text.matchAll(httpUrlPattern)).entries()) {
    const start = match.index ?? 0;
    const rawUrl = match[0];
    const { url, trailingText } = splitTrailingPunctuation(rawUrl);

    if (start > previousEnd) nodes.push(text.slice(previousEnd, start));
    if (isSafeHttpUrl(url)) {
      nodes.push(<a href={url} key={`url-${index}`} rel="noopener noreferrer" target="_blank">{url}</a>);
    } else {
      nodes.push(url);
    }
    if (trailingText) nodes.push(trailingText);
    previousEnd = start + rawUrl.length;
  }

  if (previousEnd < text.length) nodes.push(text.slice(previousEnd));
  return nodes;
}
function splitTrailingPunctuation(value: string) {
  const match = value.match(trailingUrlPunctuationPattern);
  if (!match) return { url: value, trailingText: "" };
  return { url: value.slice(0, -match[0].length), trailingText: match[0] };
}
function isSafeHttpUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

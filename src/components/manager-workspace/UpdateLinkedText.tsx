"use client";
import { Children, isValidElement, cloneElement, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { validUpdateRelatedLinks, type UpdateLinkPlacement } from "@/lib/updates-related-links";
/** Only evidence-resolved destinations may turn existing message words into links. */
export function UpdateLinkedText({ text, links, placement, inlineOnly = false }: { text: string; links?: unknown; placement: UpdateLinkPlacement; inlineOnly?: boolean }) {
  const destinations = validUpdateRelatedLinks(links).filter(link => link.placement === placement);
  const used = new Set<string>();
  function linked(children: ReactNode): ReactNode {
    return Children.map(children, child => {
      if (typeof child === "string") {
        const matches = destinations.flatMap(link => {
          const phrase = link.anchorText ?? link.label;
          const at = child.toLocaleLowerCase().indexOf(phrase.toLocaleLowerCase());
          return at >= 0 && !used.has(link.url) ? [{ link, at, phrase }] : [];
        }).sort((a, b) => a.at - b.at || b.phrase.length - a.phrase.length);
        if (!matches.length) return child;
        const output: ReactNode[] = []; let offset = 0;
        for (const { link, at, phrase } of matches) {
          if (at < offset) continue;
          output.push(child.slice(offset, at), <a key={link.url} href={link.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{child.slice(at, at + phrase.length)}</a>);
          used.add(link.url); offset = at + phrase.length;
        }
        output.push(child.slice(offset)); return output;
      }
      if (isValidElement<{ children?: ReactNode }>(child)) return cloneElement(child, {}, linked(child.props.children));
      return child;
    });
  }
  return <div className="manager-message-markdown updates-linked-text"><ReactMarkdown skipHtml remarkPlugins={[remarkGfm]} components={{
    a: ({ children }) => <span>{children}</span>, img: () => null,
    p: ({ children, node }) => {
      const content = linked(children);
      return <p>{content}{!inlineOnly && node?.position?.end.offset === text.trimEnd().length ? destinations.filter(link => !used.has(link.url)).map(link => <span key={link.url}> <a href={link.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{link.label}</a></span>) : null}</p>;
    },
  }}>{text}</ReactMarkdown></div>;
}

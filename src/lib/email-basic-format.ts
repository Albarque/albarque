import { fromMarkdown } from "mdast-util-from-markdown";
type Node = ReturnType<typeof fromMarkdown>["children"][number] | import("mdast").PhrasingContent | import("mdast").ListItem;
type Rendered = { html: string; text: string; formatted: boolean };
import { safeEmailLink } from "./email-format-link";
const escape = (value: string) => value.replace(/[&<>"']/g, ch => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch] ?? ch
));
const plain = (text: string): Rendered => ({
  html: escape(text).replace(/\r?\n/g, "<br>"),
  text,
  formatted: false,
});
function combine(parts: Rendered[], separator = ""): Rendered {
  return {
    html: parts.map(part => part.html).join(separator),
    text: parts.map(part => part.text).join(separator),
    formatted: parts.some(part => part.formatted),
  };
}
/** Render only the compose toolbar's Markdown. Other syntax is ordinary, escaped text. */
export function renderBasicEmailFormatting(source: string): Rendered | undefined {
  if (!/[*_[\-]|^\s*\d+\./m.test(source)) return undefined;

  function content(nodes: Node[], start: number, end: number): Rendered {
    const parts: Rendered[] = [];
    for (const node of nodes) {
      const from = node.position?.start.offset ?? start;
      const to = node.position?.end.offset ?? from;
      if (from > start) parts.push(plain(source.slice(start, from)));
      parts.push(render(node, from, to));
      start = to;
    }
    if (end > start) parts.push(plain(source.slice(start, end)));
    return combine(parts);
  }

  function inline(children: Node[]): Rendered {
    return content(children, children[0]?.position?.start.offset ?? 0, children.at(-1)?.position?.end.offset ?? 0);
  }

  const cache = new WeakMap<Node, Rendered>();
  function render(node: Node, from: number, to: number): Rendered {
    const existing = cache.get(node);
    if (existing) return existing;
    const result = renderNode(node, from, to);
    cache.set(node, result);
    return result;
  }

  function renderNode(node: Node, from: number, to: number): Rendered {
    const raw = source.slice(from, to);
    switch (node.type) {
      case "text":
        return plain(node.value);
      case "paragraph": {
        const body = content(node.children, from, to);
        return { ...body, html: `<p style="margin:0 0 12px 0;">${body.html}</p>` };
      }
      case "strong":
      case "emphasis": {
        const body = inline(node.children);
        const tag = node.type === "strong" ? "strong" : "em";
        return { html: `<${tag}>${body.html}</${tag}>`, text: body.text, formatted: true };
      }
      case "link": {
        // Autolinks are already displayed as plain text by the original composer.
        const href = raw.startsWith("[") ? safeEmailLink(node.url) : undefined;
        if (!href) return plain(raw);
        const label = inline(node.children);
        return { html: `<a href="${escape(href)}" target="_blank" rel="noopener noreferrer">${label.html}</a>`, text: `${label.text} (${href})`, formatted: true };
      }
      case "list": {
        const tag = node.ordered ? "ol" : "ul";
        const start = node.ordered && node.start && node.start !== 1 ? ` start="${node.start}"` : "";
        const items = node.children.map(item => {
          const children = item.children.map(child => {
            const start = child.position?.start.offset ?? from;
            const end = child.position?.end.offset ?? start;
            if (child.type === "paragraph") return content(child.children, start, end).html;
            return render(child, start, end).html;
          });
          return `<li>${children.join("<br>")}</li>`;
        });
        const text = content(node.children, from, to).text;
        return { html: `<${tag}${start} style="margin:0 0 12px 0;padding-left:24px;">${items.join("")}</${tag}>`, text, formatted: true };
      }
      case "listItem":
        return content(node.children, from, to);
      default:
        return plain(raw);
    }
  }

  try {
    const nodes = fromMarkdown(source).children;
    const parts = nodes.map(node => render(node, node.position?.start.offset ?? 0, node.position?.end.offset ?? 0));
    if (!parts.some(part => part.formatted)) return undefined;
    const html = parts.map((part, i) => {
      const type = nodes[i].type;
      return type === "paragraph" || type === "list" ? part.html : `<p style="margin:0 0 12px 0;">${part.html}</p>`;
    }).join("");
    return { html, text: content(nodes, 0, source.length).text, formatted: true };
  } catch {
    // Keep delivery available as escaped plain text if a draft cannot be parsed.
    return undefined;
  }
}

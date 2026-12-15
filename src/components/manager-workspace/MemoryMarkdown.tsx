import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
export function MemoryMarkdown({ children, gfm = false }: { children: string; gfm?: boolean }) {
  // Memory can contain generated URLs. Remove images before React creates any requestable element.
  return <ReactMarkdown skipHtml disallowedElements={["img"]} remarkPlugins={gfm ? [remarkGfm] : undefined}>{children}</ReactMarkdown>;
}

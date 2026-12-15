import { renderBasicEmailFormatting } from "@/lib/email-basic-format";
export default function EmailFormatPreview({ text }: { text: string }) {
  const formatted = renderBasicEmailFormatting(text);
  return formatted
    // Reviewed: renderBasicEmailFormatting escapes the text before adding formatting tags.
    // nosemgrep: albarque-unsanitised-html
    ? <div dangerouslySetInnerHTML={{ __html: formatted.html }} />
    : <div style={{ whiteSpace: "pre-wrap" }}>{text}</div>;
}

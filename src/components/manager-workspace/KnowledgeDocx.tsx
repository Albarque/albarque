import { readOfficeXml } from "@/lib/bounded-office-xml";
import { createElement, type ReactNode } from "react";
// Only construct known document elements. Embedded objects, external relationships,
// deleted runs and field instructions never become browser content.
function renderElement(element: Element, key: number): ReactNode {
  const children = () => Array.from(element.children).map(renderElement);
  switch (element.localName) {
    case "t": return element.textContent;
    case "tab": return "\t";
    case "br": return <br key={key}/>;
    case "tbl": return <table key={key}><tbody>{children()}</tbody></table>;
    case "tr": return <tr key={key}>{children()}</tr>;
    case "tc": return <td key={key}>{children()}</td>;
    case "p": {
      const style = element.getElementsByTagNameNS("*","pStyle")[0]?.getAttribute("w:val") ?? "";
      const heading = /^Heading([1-6])$/i.exec(style);
      return createElement(heading ? "h"+heading[1] : "p",{key},element.getElementsByTagNameNS("*","numPr").length ? "• " : "",children());
    }
    case "hyperlink": case "r": case "ins": case "body": return children();
    default: return null;
  }
}
export async function previewDocx(blob: Blob) {
  const {default:JSZip} = await import("jszip");
  const archive = await JSZip.loadAsync(await blob.arrayBuffer());
  const xml = await readOfficeXml(archive.file("word/document.xml"));
  if (!xml) throw new Error("Missing document");
  const body = new DOMParser().parseFromString(xml,"application/xml").getElementsByTagNameNS("*","body")[0];
  if (!body) throw new Error("Missing document body");
  return renderElement(body,0);
}

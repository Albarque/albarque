import { OFFICE_EXPANSION_LIMIT, OfficeXmlTooLarge, readOfficeXml, streamOfficeEntry } from "@/lib/bounded-office-xml";
import { stripEmailHtml } from "@/lib/email-card-preview";
import { extractBoundedPdf } from "./bounded-pdf";
export type VisualReader = (read: () => Promise<Buffer>, mime?: string) => Promise<string | undefined>;
export type ReviewAttachment = { attachmentId: string; messageId: string; filename: string; sha256?: string; sections: Array<{ location: string; text: string }>; status: "read" | "unavailable" | "unsupported" | "too_large" | "unreadable"; truncated?: boolean };
export const MAX_BYTES = 8 * 1024 * 1024;
const MAX_TEXT = 24000;
const MAX_XLSX_CELLS = 10000;
// ExcelJS also checks each merge against earlier merges on the same sheet.
const MAX_XLSX_MERGES = 1000;
async function checkXlsxMergeBudget(bytes: Buffer): Promise<void> {
  const { default: JSZip } = await import("jszip");
  const { SaxesParser } = await import("saxes");
  const zip = await JSZip.loadAsync(bytes);
  let area = 0;
  let merges = 0;
  const column = (letters: string) =>
    [...letters].reduce((value, letter) => value * 26 + letter.charCodeAt(0) - 64, 0);

  for (const entry of Object.values(zip.files)) {
    // Match the worksheet paths ExcelJS 4.4 accepts, including its unanchored match.
    if (entry.dir || !/xl\/worksheets\/sheet\d+\.xml/.test(entry.name)) continue;
    const xml = await readOfficeXml(entry);
    const parser = new SaxesParser();
    parser.on("opentag", ({ name, attributes }) => {
      if (name !== "mergeCell") return;
      const ref = attributes.ref;
      const range = ref?.match(/^\$?([A-Z]{1,3})\$?([1-9]\d{0,6})(?::\$?([A-Z]{1,3})\$?([1-9]\d{0,6}))?$/);
      if (!range || range[0] !== ref) throw new Error("Invalid XLSX merge range");
      const [, fromColumn, fromRow, toColumn = fromColumn, toRow = fromRow] = range;
      const left = column(fromColumn), right = column(toColumn);
      const top = Number(fromRow), bottom = Number(toRow);
      if (Math.max(left, right) > 16384 || Math.max(top, bottom) > 1048576) {
        throw new Error("Invalid XLSX merge range");
      }
      area += (Math.abs(right - left) + 1) * (Math.abs(bottom - top) + 1);
      if (++merges > MAX_XLSX_MERGES || area > MAX_XLSX_CELLS) {
        throw new OfficeXmlTooLarge("XLSX merges exceed the preview size limit");
      }
    });
    parser.write(xml ?? "").close();
  }
}
export async function boundWorkbookArchive(bytes: Buffer, limit = OFFICE_EXPANSION_LIMIT): Promise<ArrayBuffer> {
  const { default: JSZip } = await import("jszip");
  const source = await JSZip.loadAsync(bytes);
  const stored = new JSZip();
  let remaining = limit;
  // ExcelJS buffers every file, including unrecognized parts. Give it a
  // STORE archive made only from bytes counted before buffering.
  for (const entry of Object.values(source.files)) {
    if (entry.dir) continue;
    const chunks: Uint8Array[] = [];
    const size = await streamOfficeEntry(entry, remaining, chunk => chunks.push(chunk));
    remaining -= size;
    stored.file(entry.name, Buffer.concat(chunks, size), { createFolders: false });
  }
  return stored.generateAsync({ type: "arraybuffer", compression: "STORE" });
}
const MAX_DOCX_ELEMENTS = 250_000;
const MAX_DOCX_DEPTH = 128;
async function extractDocxParagraphs(xml: string) {
  const { SaxesParser } = await import("saxes");
  const parser = new SaxesParser();
  const sections: ReviewAttachment["sections"] = [];
  let depth = 0, elements = 0, paragraphNumber = 0;
  let paragraphDepth = 0, excludedDepth = 0;
  let remaining = MAX_TEXT, truncated = false, paragraphText = "";

  const appendText = (value: string) => {
    if (!paragraphDepth || excludedDepth || truncated) return;
    const text = paragraphText ? value : value.trimStart();
    const room = remaining - paragraphText.length;
    paragraphText += text.slice(0, room);
    // Whitespace discarded by paragraph trimming does not count as truncation.
    if (text.length > room && /\S/.test(text.slice(room))) truncated = true;
  };

  parser.on("doctype", () => { throw new Error("DOCX document XML must not contain a DTD"); });
  parser.on("opentagstart", () => {
    if (++elements > MAX_DOCX_ELEMENTS || ++depth > MAX_DOCX_DEPTH) {
      throw new OfficeXmlTooLarge("DOCX document XML exceeds the structure limit");
    }
  });
  parser.on("opentag", ({ name }) => {
    if (excludedDepth) return;
    if (name === "w:del" || name === "w:delText" || name === "w:instrText") excludedDepth = depth;
    else if (name === "w:p" && !paragraphDepth) {
      paragraphDepth = depth;
      paragraphNumber++;
    } else if (name === "w:tab") appendText("\t");
    else if (name === "w:br") appendText("\n");
  });
  parser.on("text", appendText);
  parser.on("cdata", appendText);
  parser.on("closetag", () => {
    if (depth === excludedDepth) excludedDepth = 0;
    if (depth === paragraphDepth) {
      const text = truncated ? paragraphText : paragraphText.trimEnd();
      if (text) sections.push({ location: `Paragraph ${paragraphNumber}`, text });
      remaining -= text.length;
      paragraphText = "";
      paragraphDepth = 0;
    }
    depth--;
  });
  parser.write(xml).close();
  return { sections, truncated };
}
/** Read bytes, never execute macros, formulas, links or embedded instructions. */
export async function extractReviewAttachment(bytes: Buffer, contentType: string, visuals?: VisualReader): Promise<Pick<ReviewAttachment, "sections" | "status" | "truncated">> {
  if (bytes.length > MAX_BYTES) return { sections: [], status: "too_large" };
  const mime = contentType.split(";")[0].trim().toLowerCase();
  let sections: ReviewAttachment["sections"] = [];
  let truncated = false;
  try {
    if (mime.includes("openxmlformats")) {
      // Check central-directory expansion before loading Office ZIPs.
      let expanded = 0, entries = 0;
      for (let i = 0; i + 46 <= bytes.length; i++) {
        if (bytes.readUInt32LE(i) !== 0x02014b50) continue;
        expanded += bytes.readUInt32LE(i + 24); entries++;
        i += 45 + bytes.readUInt16LE(i + 28) + bytes.readUInt16LE(i + 30) + bytes.readUInt16LE(i + 32);
      }
      if (!entries || entries > 1000 || expanded > OFFICE_EXPANSION_LIMIT) return { sections: [], status: "too_large" };
    }
    if (visuals && ["image/jpeg", "image/png", "image/webp"].includes(mime)) {
      const label = await visuals(async () => bytes, mime);
      if (label) sections.push({ location: "Attachment", text: label });
    } else if (mime === "application/pdf") {
      const { blankPages = [], ...result } = await extractBoundedPdf(bytes, MAX_TEXT);
      if (!visuals || !blankPages.length) return result;
      for (const page of blankPages) {
        const label = await visuals(async () => {
          const { pixels } = await extractBoundedPdf(bytes, MAX_TEXT, page);
          if (!pixels) throw Error("Page unavailable");
          return Buffer.from(pixels);
        });
        if (label) result.sections.push({ location: `Page ${page}`, text: label });
        else result.truncated = true;
      }
      return result.sections.length ? { ...result, status: "read" } : result;
    } else if (mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
      const { default: JSZip } = await import("jszip");
      const zip = await JSZip.loadAsync(bytes);
      const xml = await readOfficeXml(zip.file("word/document.xml"));
      if (!xml) return { sections: [], status: "unreadable" };
      const docx = await extractDocxParagraphs(xml);
      return { ...docx, status: docx.sections.length ? "read" : "unreadable" };
    } else if (mime === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") {
      // ExcelJS creates the cells in every merge during load, before the extraction limit.
      await checkXlsxMergeBudget(bytes);
      const boundedBytes = await boundWorkbookArchive(bytes);
      const { default: ExcelJS } = await import("exceljs");
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(boundedBytes);
      let count = 0;
      for (const sheet of workbook.worksheets) {
        sheet.eachRow(row => {
          const cells: Array<{address: string; text: string}> = [];
          row.eachCell(cell => {
            if (cell.value === null || cell.value === undefined || (cell.isMerged && cell.master.address !== cell.address)) return;
            if (++count > MAX_XLSX_CELLS) { truncated = true; return; }
            const text = cell.value instanceof Date ? cell.value.toISOString().slice(0, 10) : cell.text;
            if (text.trim()) cells.push({address: cell.address, text});
          });
          if (cells.length) sections.push({location: `${sheet.name}!${cells[0].address}:${cells.at(-1)!.address}`, text: cells.map(c => visuals ? `${c.address}=${c.text}` : c.text).join("\n")});
        });
      }
    } else if (/^text\//.test(mime) || ["application/json", "application/xml"].includes(mime)) {
      const text = bytes.toString("utf8");
      sections = [{ location: "Text", text: mime === "text/html" ? stripEmailHtml(text) : text }];
    } else return { sections: [], status: "unsupported" };
    let left = MAX_TEXT;
    sections = sections.flatMap(s => {
      if (left <= 0) { truncated = true; return []; }
      const text = s.text.slice(0, left); left -= text.length;
      if (text.length < s.text.length) truncated = true;
      return text.trim() ? [{ ...s, text }] : [];
    });
    return { sections, status: sections.length ? "read" : "unreadable", truncated };
  } catch (error) { return { sections: [], status: error instanceof OfficeXmlTooLarge ? "too_large" : "unreadable" }; }
}

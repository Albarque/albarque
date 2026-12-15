/**
 * "Save as PDF" for a page that prints itself (the Diary's book): the page lays out what it prints
 * with print styles, and the main process turns the window into a PDF and asks where to save it.
 * This checks what the page asks for, so the page cannot pick a path or pass Chromium options.
 */

export const PDF_PAGE_SIZES = /** @type {const} */ (["A4", "A5", "Letter"]);

/**
 * @param {unknown} value
 * @returns {{ fileName: string; pageSize: "A4" | "A5" | "Letter"; pageNumbers: boolean }}
 */
export function parsePdfRequest(value) {
  const v = value && typeof value === "object" ? /** @type {Record<string, unknown>} */ (value) : {};
  const pageSize = PDF_PAGE_SIZES.find((size) => size === v.pageSize) ?? "A4";
  // A plain file name: no folders, no characters Windows refuses, and always .pdf.
  const base = typeof v.fileName === "string" ? v.fileName.replace(/\.pdf$/i, "").replace(/[\\/:*?"<>|\u0000-\u001f]+|\.{2,}/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "").slice(0, 80) : "";
  return { fileName: `${base || "Diary"}.pdf`, pageSize, pageNumbers: v.pageNumbers !== false };
}

/** Options for webContents.printToPDF, with the same margins as the page's own @page rule. */
export function printOptions(/** @type {{ pageSize: string; pageNumbers: boolean }} */ request) {
  return {
    pageSize: request.pageSize,
    printBackground: true,
    preferCSSPageSize: false,
    margins: { marginType: "custom", top: 0.6, bottom: 0.7, left: 0.55, right: 0.55 },
    displayHeaderFooter: request.pageNumbers,
    headerTemplate: "<span></span>",
    footerTemplate: request.pageNumbers
      ? '<div style="width:100%;text-align:center;font:9px sans-serif;color:#888"><span class="pageNumber"></span></div>'
      : "<span></span>",
  };
}

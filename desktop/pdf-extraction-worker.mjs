// One document per isolate. PDF.js grows DecodeStream buffers using typed array
// constructors. V8's worker heap limit does not cover their backing stores, so
// charge cumulative allocations before constructing them (including growth copies).
import { getHeapStatistics } from "node:v8";
import { parentPort, workerData } from "node:worker_threads";

// On Node the parent forks with explicit heap flags and no inherited environment.
// Electron uses a thread because packaged builds disable RunAsNode. Refuse to
// parse if a host-wide V8 setting enlarged that thread's configured heap.
const { bytes, maxText, maxAllocationBytes, renderPage } = parentPort
  ? workerData
  : await new Promise(resolve => process.once("message", resolve));
const heapOverride = parentPort && getHeapStatistics().heap_size_limit > 96 * 1024 * 1024;
const NativeArrayBuffer = ArrayBuffer;
let remainingBytes = maxAllocationBytes;
let exceededBudget = false;

for (const name of [
  "ArrayBuffer", "Int8Array", "Uint8Array", "Uint8ClampedArray",
  "Int16Array", "Uint16Array", "Int32Array", "Uint32Array",
  "Float16Array", "Float32Array", "Float64Array", "BigInt64Array", "BigUint64Array",
]) {
  const Native = globalThis[name];
  if (!Native) continue;
  const Bound = new Proxy(Native, {
    construct(target, args, newTarget) {
      const input = args[0];
      // A typed array view on existing storage does not allocate new bytes.
      if (!(target !== NativeArrayBuffer && (input instanceof NativeArrayBuffer || input instanceof SharedArrayBuffer))) {
        const length = typeof input === "object" && input !== null ? input.length : Number(input ?? 0);
        const charge = Math.trunc(length) * (target.BYTES_PER_ELEMENT ?? 1);
        if (!Number.isSafeInteger(charge) || charge < 0 || charge > remainingBytes) {
          exceededBudget = true;
          throw new RangeError("PDF buffer budget exceeded");
        }
        remainingBytes -= charge;
      }
      return Reflect.construct(target, args, newTarget);
    },
  });
  // Built-in methods such as TypedArray#slice also allocate via the species
  // constructor. Keep them on the same budget.
  Object.defineProperty(Native.prototype, "constructor", { value: Bound });
  globalThis[name] = Bound;
}

// PDF.js otherwise has a native Flate path that accumulates output chunks
// before copying them to a typed array. Its JS fallback uses the budget above.
globalThis.DecompressionStream = undefined;

async function read() {
  const { getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(bytes, {
    isEvalSupported: false, useSystemFonts: true, useWasm: false,
    isImageDecoderSupported: false, isOffscreenCanvasSupported: false,
  });
  try {
    const sections = [];
    const blankPages = [];
    // Render only a requested visible page inside the existing isolated parser.
    if (renderPage && Number.isInteger(renderPage) && renderPage > 0 && renderPage <= Math.min(40, pdf.numPages)) {
      const page = await pdf.getPage(renderPage);
      const { width, height } = page.getViewport({ scale: 1 });
      const scale = Math.min(2, 1440 / Math.max(width, height));
      if (!(width > 0 && height > 0 && scale > 0 && Number.isFinite(scale))) throw Error("Invalid page");
      const { renderPageAsImage } = await import("unpdf");
      const pixels = new Uint8Array(await renderPageAsImage(pdf, renderPage, { scale, canvasImport: () => import("@napi-rs/canvas") }));
      if (pixels.length > 8 * 1024 * 1024) throw Error("Page too large");
      return { sections, status: "read", pixels };
    }
    let truncated = pdf.numPages > 40;
    let textLeft = maxText, locationLeft = maxText;
    function add(location, text) {
      if (!text.trim()) return;
      if (!textLeft || location.length > locationLeft) {
        truncated = true;
        return;
      }
      locationLeft -= location.length;
      const excerpt = text.slice(0, textLeft);
      textLeft -= excerpt.length;
      if (excerpt.length < text.length) truncated = true;
      if (excerpt.trim()) sections.push({ location, text: excerpt });
    }
    for (let p = 1; p <= Math.min(pdf.numPages, 40); p++) {
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      const text = content.items.map(item => "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "").join("").trim();
      if (!text) blankPages.push(p);
      add(`Page ${p}`, text);
      for (const annotation of await page.getAnnotations()) {
        if (annotation.subtype !== "Widget" || !annotation.fieldName) continue;
        const value = annotation.fieldValue;
        if (typeof value === "string") add(`Page ${p}, ${annotation.fieldName}`, value);
      }
      if (!textLeft) {
        truncated ||= p < pdf.numPages;
        break;
      }
    }
    return { sections, blankPages, status: sections.length ? "read" : "unreadable", truncated };
  } finally {
    await pdf.loadingTask.destroy();
  }
}

const result = heapOverride ? null : await read().catch(() => ({ sections: [], status: "unreadable" }));
// PDF.js can catch a decoder error and continue with incomplete data.
const output = exceededBudget || heapOverride ? { sections: [], status: "too_large" } : result;
if (parentPort) parentPort.postMessage(output);
else process.send(output);

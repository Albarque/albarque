// The process supervises its parser thread so it can check total resident
// memory even while PDF.js is synchronously decoding content.
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { PDF_BYTES, PDF_RSS_BYTES, PDF_TEXT_CHARS } from "./statement-pdf-process.mjs";

if (!isMainThread) {
  try {
    parentPort.postMessage(await text(workerData.bytes, workerData.password));
  } catch (error) {
    parentPort.postMessage(error?.name === "PasswordException" ? "locked" : null);
  }
} else if (process.parentPort) {
  const port = process.parentPort;
  port.once("message", ({ data }) => read(data, result => port.postMessage(result)));
} else {
  process.once("message", data => read(data, result => process.send(result)));
  process.once("disconnect", () => process.exit(0));
}

function read({ bytes, password }, reply) {
  if (!(bytes instanceof Uint8Array) || !bytes.byteLength || bytes.byteLength > PDF_BYTES) {
    reply(null);
    return;
  }
  // V8's heap limit doesn't cover typed array backing stores. Sample RSS
  // independently, and exit the disposable process if it exceeds the budget.
  setInterval(() => {
    if (process.memoryUsage.rss() > PDF_RSS_BYTES) process.exit(1);
  }, 20);
  const worker = new Worker(new URL(import.meta.url), {
    workerData: { bytes, password },
    resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 12 },
  });
  worker.once("message", reply);
  worker.once("error", () => reply(null));
}

async function text(bytes, password) {
  const { getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(bytes, { isEvalSupported: false, useSystemFonts: true, password });
  // The parent reaps the process after its single result, also releasing the
  // document on failures and when the stream stops early.
  let output = "";
  for (let p = 1; p <= Math.min(pdf.numPages, 20); p++) {
    const reader = (await pdf.getPage(p)).streamTextContent().getReader();
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      for (const item of chunk.value.items) {
        if (!("str" in item)) continue;
        const part = output ? item.str : item.str.trimStart();
        output += part.slice(0, PDF_TEXT_CHARS - output.length);
        if (output && output.length < PDF_TEXT_CHARS) output += item.hasEOL ? "\n" : " ";
        if (output.length >= PDF_TEXT_CHARS) return output;
      }
    }
    if (output) output += "\n";
    if (output.length >= PDF_TEXT_CHARS) break;
  }
  return output.trimEnd() || null;
}

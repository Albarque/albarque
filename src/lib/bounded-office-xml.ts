import type JSZip from "jszip";
export const OFFICE_EXPANSION_LIMIT = 24 * 1024 * 1024;
export class OfficeXmlTooLarge extends Error {}
/** Enforce the bound on inflated bytes even if the ZIP directory reports an incorrect size. */
export async function streamOfficeEntry(
  entry: JSZip.JSZipObject,
  limit: number,
  onChunk: (chunk: Uint8Array) => void,
): Promise<number> {
  // JSZip exposes internalStream on entries but currently only types its archive stream.
  const streamingEntry = entry as JSZip.JSZipObject & {
    internalStream(format: "uint8array"): JSZip.JSZipStreamHelper<Uint8Array>;
  };
  const stream = streamingEntry.internalStream("uint8array");
  let size = 0;
  return new Promise((resolve, reject) => {
    stream.on("data", chunk => {
      size += chunk.byteLength;
      if (size > limit) {
        stream.pause();
        reject(new OfficeXmlTooLarge("Office entry exceeds the remaining preview size limit"));
        return;
      }
      onChunk(chunk);
    });
    stream.on("error", reject);
    stream.on("end", () => resolve(size));
    stream.resume();
  });
}
export async function readOfficeXml(entry: JSZip.JSZipObject | null, limit = OFFICE_EXPANSION_LIMIT): Promise<string | undefined> {
  if (!entry) return undefined;
  const decoder = new TextDecoder();
  const parts: string[] = [];
  await streamOfficeEntry(entry, limit, chunk => parts.push(decoder.decode(chunk, { stream: true })));
  return parts.join("") + decoder.decode();
}

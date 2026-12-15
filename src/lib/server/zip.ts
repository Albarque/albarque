type ZipEntry = {
  path: string;
  content: string | Buffer;
};
const crcTable = new Uint32Array(256).map((_, index) => {
  let c = index;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return c >>> 0;
});
export function createStoredZip(entries: ZipEntry[]) {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  const usedPaths = new Set<string>();
  const nextSuffix = new Map<string, number>();

  for (const entry of entries) {
    const path = safeZipPath(entry.path) || "attachment";
    let uniquePath = path;
    let key = path.toLocaleLowerCase("en-US");
    if (usedPaths.has(key)) {
      const extension = /\.[^/.]+$/.exec(path)?.[0] ?? "";
      const stem = extension ? path.slice(0, -extension.length) : path;
      uniquePath = `${stem} (2)${extension}`;
      // Inserting the suffix can change Unicode casing (e.g. Greek final sigma).
      const familyKey = uniquePath.toLocaleLowerCase("en-US");
      key = familyKey;
      let suffix = nextSuffix.get(familyKey) ?? 2;
      if (suffix !== 2) {
        uniquePath = `${stem} (${suffix})${extension}`;
        key = uniquePath.toLocaleLowerCase("en-US");
      }
      while (usedPaths.has(key)) {
        uniquePath = `${stem} (${++suffix})${extension}`;
        key = uniquePath.toLocaleLowerCase("en-US");
      }
      nextSuffix.set(familyKey, suffix + 1);
    }
    usedPaths.add(key);
    const name = Buffer.from(uniquePath, "utf8");
    const data = Buffer.isBuffer(entry.content) ? entry.content : Buffer.from(entry.content, "utf8");
    const crc = crc32(data);
    const local = Buffer.alloc(30);

    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);

    localParts.push(local, name, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);

    offset += local.length + name.length + data.length;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, end]);
}
function crc32(buffer: Buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function safeZipPath(path: string) {
  return path
    .replace(/\\/g, "/")
    .split("/")
    .filter((part) => part && part !== "." && part !== "..")
    .map((part) => part.normalize("NFC").replace(/[<>:"|?*\x00-\x1f\x7f]/g, "_").replace(/[. ]+$/g, "_").replace(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?=\.|$)/i, "_$1"))
    .join("/");
}

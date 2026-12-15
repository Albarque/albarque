/**
 * The Windows taskbar has no badge count, only an overlay icon. This draws a small red badge with
 * the unread count (a PNG made here, so no image file ships for it); the count also goes in its
 * description for screen readers.
 *
 * Electron always shrinks the overlay to 16×16 and clips it to the circle inside that square, and
 * Windows then scales it with the display, so the badge is drawn at exactly 16×16 and kept inside
 * that circle. It sits towards the bottom-right and leaves the rest clear, so it covers only the
 * corner of the app icon instead of most of it.
 */
import { deflateSync } from "node:zlib";

export const BADGE_SIZE = 16;
const RED = [0xd9, 0x30, 0x25];
const WHITE = [0xff, 0xff, 0xff];
// The badge's centre and radius (white rim included), in pixels. It touches the clip circle
// (centre 8,8, radius 8) at the bottom-right without being cut by it.
const CENTRE = 9.4;
const RADIUS = 6;
const RIM = 1;

// 5×7 digits for counts 1-9, 3×5 for "9+". "#" is ink.
const BIG = {
  1: ["..#..", ".##..", "..#..", "..#..", "..#..", "..#..", ".###."],
  2: [".###.", "#...#", "....#", "...#.", "..#..", ".#...", "#####"],
  3: ["####.", "....#", "....#", ".###.", "....#", "....#", "####."],
  4: ["...#.", "..##.", ".#.#.", "#..#.", "#####", "...#.", "...#."],
  5: ["#####", "#....", "####.", "....#", "....#", "#...#", ".###."],
  6: [".###.", "#....", "#....", "####.", "#...#", "#...#", ".###."],
  7: ["#####", "....#", "...#.", "..#..", ".#...", ".#...", ".#..."],
  8: [".###.", "#...#", "#...#", ".###.", "#...#", "#...#", ".###."],
  9: [".###.", "#...#", "#...#", ".####", "....#", "....#", ".###."],
};
const SMALL = {
  9: ["###", "#.#", "###", "..#", "###"],
  "+": ["...", ".#.", "###", ".#.", "..."],
};

/** What the badge says: the count up to 9, then "9+". */
export function badgeLabel(count) {
  return count > 9 ? "9+" : String(count);
}

/** The glyph cells to ink, as [x, y] pixel positions on the 16×16 canvas. */
function glyphPixels(label) {
  const glyphs = label.length === 1 ? [BIG[label]] : [...label].map(ch => SMALL[ch]);
  const width = glyphs.reduce((sum, rows) => sum + rows[0].length, 0) + glyphs.length - 1;
  const height = glyphs[0].length;
  let left = Math.round(CENTRE - width / 2);
  const top = Math.round(CENTRE - height / 2);
  const ink = [];
  for (const rows of glyphs) {
    rows.forEach((row, y) => [...row].forEach((cell, x) => { if (cell === "#") ink.push([left + x, top + y]); }));
    left += rows[0].length + 1;
  }
  return ink;
}

/** RGBA pixels of the badge for `count`, before PNG encoding. */
export function badgePixels(count) {
  const size = BADGE_SIZE;
  const pixels = Buffer.alloc(size * size * 4);
  const steps = 4; // 4×4 samples a pixel smooth the circle's edge.
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let rim = 0;
      let fill = 0;
      for (let sy = 0; sy < steps; sy++) {
        for (let sx = 0; sx < steps; sx++) {
          const d = Math.hypot(x + (sx + 0.5) / steps - CENTRE, y + (sy + 0.5) / steps - CENTRE);
          if (d <= RADIUS - RIM) fill++;
          else if (d <= RADIUS) rim++;
        }
      }
      const total = steps * steps;
      const alpha = (rim + fill) / total;
      if (!alpha) continue;
      // Mix red over white by coverage, so the inner edge blends into the rim.
      const red = fill / (rim + fill);
      const rgb = RED.map((c, i) => Math.round(c * red + WHITE[i] * (1 - red)));
      pixels.set([...rgb, Math.round(alpha * 255)], (y * size + x) * 4);
    }
  }
  for (const [x, y] of glyphPixels(badgeLabel(count))) pixels.set([...WHITE, 0xff], (y * size + x) * 4);
  return pixels;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes) {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/** A 16×16 PNG of the red count badge on a clear background. */
export function badgePng(count) {
  const size = BADGE_SIZE;
  const pixels = badgePixels(count);
  const rows = [];
  for (let y = 0; y < size; y++) {
    rows.push(Buffer.from([0]), pixels.subarray(y * size * 4, (y + 1) * size * 4));
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** What screen readers hear for the overlay. */
export function badgeDescription(count) {
  return count ? `${count} unread` : "";
}

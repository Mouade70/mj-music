// Generates PWA PNG icons at build time (repo snapshot push is text-only).
// Design: ONE idea — a play triangle formed by four equalizer bars whose
// heights decrease left to right, on red-orange gradient. No monogram,
// nothing overlapping; readable at 32px. Original glyph, no purple.
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function png(size, rounded) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  const u = size / 512;
  const inBar = (x, y, bx, by, bw, bh) => {
    const r = Math.min(26, bw / 2), cx = Math.max(bx + r, Math.min(x, bx + bw - r));
    const cy = Math.max(by + r, Math.min(y, by + bh - r));
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r &&
      x >= bx && x <= bx + bw && y >= by && y <= by + bh;
  };
  // Glyph inside the maskable safe zone: the old full-bleed glyph
  // made Android's splash icon enormous.
  const glyph = (x, y) =>
    inBar(x, y, 128, 176, 40, 160) || inBar(x, y, 186, 216, 40, 80) ||
    inBar(x, y, 244, 176, 40, 160) || inBar(x, y, 302, 216, 40, 80) ||
    inBar(x, y, 360, 176, 40, 160);
  const c1 = [255, 92, 115], c2 = [250, 45, 72], c3 = [255, 122, 24];
  for (let py = 0; py < size; py++) {
    const row = py * (size * 4 + 1);
    for (let px = 0; px < size; px++) {
      const x = px / u, y = py / u, t = y / 512;
      const [a, b, k] = t < 0.52 ? [c1, c2, t / 0.52] : [c2, c3, (t - 0.52) / 0.48];
      let [r, g, bl] = a.map((v, i) => Math.round(v + (b[i] - v) * k));
      let alpha = 255;
      if (rounded) {
        const R = 116, cx = Math.max(R, Math.min(x, 512 - R));
        const cy = Math.max(R, Math.min(y, 512 - R));
        if (Math.hypot(x - cx, y - cy) > R) alpha = 0;
      }
      if (!glyph(x, y)) { r = 10; g = 10; bl = 12; }
      const o = row + 1 + px * 4;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = bl; raw[o + 3] = alpha;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}
mkdirSync('public/icons', { recursive: true });
for (const [name, size, rounded] of [
  ['icon-512.png', 512, true], ['icon-192.png', 192, true],
  ['apple-touch-icon.png', 180, false], ['maskable-512.png', 512, false],
  ['favicon-32.png', 32, true],
]) writeFileSync(`public/icons/${name}`, png(size, rounded));
console.log('icons generated');

// iOS splash screens (apple-touch-startup-image): black canvas with
// the wave-M glyph centered. Generated at build (text-only repo push).
function splash(w, h) {
  const raw = Buffer.alloc(h * (w * 4 + 1));
  const s = Math.min(w, h) * 0.22, ox = (w - s) / 2, oy = (h - s) / 2, u = s / 512;
  const inBar = (x, y, bx, by, bw, bh) => {
    const r = 26, cx = Math.max(bx + r, Math.min(x, bx + bw - r));
    const cy = Math.max(by + r, Math.min(y, by + bh - r));
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r &&
      x >= bx && x <= bx + bw && y >= by && y <= by + bh;
  };
  const glyph = (x, y) =>
    inBar(x, y, 88, 138, 52, 236) || inBar(x, y, 164, 198, 52, 116) ||
    inBar(x, y, 230, 138, 52, 236) || inBar(x, y, 296, 198, 52, 116) ||
    inBar(x, y, 372, 138, 52, 236);
  const c1 = [255, 92, 115], c2 = [250, 45, 72], c3 = [255, 122, 24];
  for (let py = 0; py < h; py++) {
    const row = py * (w * 4 + 1);
    for (let px = 0; px < w; px++) {
      let r = 0, g = 0, bl = 0;
      const gx = (px - ox) / u, gy = (py - oy) / u;
      if (gx >= 0 && gx < 512 && gy >= 0 && gy < 512 && glyph(gx, gy)) {
        const t = gy / 512;
        const [a, b, k] = t < 0.52 ? [c1, c2, t / 0.52] : [c2, c3, (t - 0.52) / 0.48];
        [r, g, bl] = a.map((v, i) => Math.round(v + (b[i] - v) * k));
      }
      const o = row + 1 + px * 4;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = bl; raw[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}
mkdirSync('public/splash', { recursive: true });
for (const [w, h] of [[1170,2532],[1179,2556],[1284,2778],[750,1334],[828,1792],
  [1125,2436],[1242,2688],[1536,2048],[1668,2388],[2048,2732]])
  writeFileSync(`public/splash/splash-${w}x${h}.png`, splash(w, h));
console.log('splash generated');

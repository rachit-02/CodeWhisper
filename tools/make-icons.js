// Draws the CodeWhisper icons (icons/icon16.png, icon48.png, icon128.png):
// white sound-wave bars on an orange rounded square.
//
// Not part of the extension - the PNGs are committed. Run this only to
// change the design:   node tools/make-icons.js
// Uses only Node's built-in modules (zlib for the PNG compression).

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ORANGE = [0xff, 0xa1, 0x16]; // same orange as the panel (#ffa116)
const WHITE = [0xff, 0xff, 0xff];
const SAMPLES = 4; // 4x4 samples per pixel for smooth (anti-aliased) edges

// Is point (x, y) inside a rounded rectangle?
function inRoundedRect(x, y, left, top, width, height, radius) {
  if (x < left || x > left + width || y < top || y > top + height) return false;
  const cx = Math.min(Math.max(x, left + radius), left + width - radius);
  const cy = Math.min(Math.max(y, top + radius), top + height - radius);
  return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2;
}

// The design, in a 0..1 square. Small icons get fewer, thicker bars so they
// stay readable at 16 px.
function shapes(size) {
  const heights = size <= 16 ? [0.36, 0.64, 0.36] : [0.26, 0.48, 0.66, 0.48, 0.26];
  const area = size <= 16 ? 0.62 : 0.6; // share of the width the bars use
  const barWidth = area / (heights.length * 2 - 1); // bars and gaps are equally wide
  const startX = (1 - area) / 2;
  const bars = heights.map((height, i) => ({
    left: startX + i * 2 * barWidth,
    top: 0.5 - height / 2,
    width: barWidth,
    height,
    radius: barWidth / 2,
  }));
  return { background: { left: 0, top: 0, width: 1, height: 1, radius: 0.22 }, bars };
}

function render(size) {
  const { background, bars } = shapes(size);
  const pixels = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let inBackground = 0;
      let inBar = 0;
      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          const x = (px + (sx + 0.5) / SAMPLES) / size;
          const y = (py + (sy + 0.5) / SAMPLES) / size;
          const b = background;
          if (!inRoundedRect(x, y, b.left, b.top, b.width, b.height, b.radius)) continue;
          inBackground++;
          if (bars.some((bar) => inRoundedRect(x, y, bar.left, bar.top, bar.width, bar.height, bar.radius))) inBar++;
        }
      }
      const total = SAMPLES * SAMPLES;
      const white = inBackground ? inBar / inBackground : 0;
      const offset = (py * size + px) * 4;
      for (let c = 0; c < 3; c++) {
        pixels[offset + c] = Math.round(ORANGE[c] * (1 - white) + WHITE[c] * white);
      }
      pixels[offset + 3] = Math.round((inBackground / total) * 255);
    }
  }
  return pixels;
}

// ---------- Minimal PNG writer ----------

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData));
  return Buffer.concat([length, typeAndData, crc]);
}

function encodePng(size, rgba) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0); // width
  header.writeUInt32BE(size, 4); // height
  header[8] = 8; // 8 bits per channel
  header[9] = 6; // RGBA
  // compression, filter and interlace methods stay 0
  const rows = [];
  for (let y = 0; y < size; y++) {
    rows.push(Buffer.from([0])); // filter type: none
    rows.push(rgba.subarray(y * size * 4, (y + 1) * size * 4));
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), // PNG signature
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(rows), { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const outDir = path.join(__dirname, '..', 'icons');
fs.mkdirSync(outDir, { recursive: true });
for (const size of [16, 48, 128]) {
  const file = path.join(outDir, `icon${size}.png`);
  fs.writeFileSync(file, encodePng(size, render(size)));
  console.log(`Wrote ${path.relative(process.cwd(), file)}`);
}

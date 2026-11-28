#!/usr/bin/env node
// Draws the wave mark and writes web/icons/icon-192.png, icon-512.png and icon.svg. No dependencies.
// Only needed if you want to change the icon: node scripts/make-icons.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web/icons');
const BG = [0x0a, 0x3a, 0x44], FOAM = [0xea, 0xf6, 0xf7], SEA = [0x4f, 0xc2, 0xa3];
// Waves sit inside the middle 60% so the icon survives being cropped to a circle (maskable)
const WAVES = [
  { cy: 0.43, amp: 0.055, len: 0.30, phase: 0, thick: 0.075, col: FOAM },
  { cy: 0.59, amp: 0.055, len: 0.30, phase: Math.PI, thick: 0.075, col: SEA }
];
const X0 = 0.22, X1 = 0.78;
const waveY = (w, u) => w.cy + w.amp * Math.sin(2 * Math.PI * (u - X0) / w.len + w.phase);

function onWave(w, u, v) {
  // Distance to the curve, approximated by sampling nearby points
  let best = Infinity;
  for (let k = -12; k <= 12; k++) {
    const x = Math.min(X1, Math.max(X0, u + k * 0.004));
    best = Math.min(best, Math.hypot(u - x, v - waveY(w, x)));
  }
  return best <= w.thick / 2;
}

function pixel(u, v) {
  for (const w of WAVES) if (onWave(w, u, v)) return w.col;
  return BG;
}

function png(size) {
  const ss = 4, raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const acc = [0, 0, 0];
      for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) {
        const c = pixel((x + (sx + 0.5) / ss) / size, (y + (sy + 0.5) / ss) / size);
        acc[0] += c[0]; acc[1] += c[1]; acc[2] += c[2];
      }
      const o = y * (size * 3 + 1) + 1 + x * 3;
      for (let i = 0; i < 3; i++) raw[o + i] = Math.round(acc[i] / (ss * ss));
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(buf) { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

function svg() {
  const hex = c => '#' + c.map(v => v.toString(16).padStart(2, '0')).join('');
  const d = w => { let s = ''; for (let i = 0; i <= 60; i++) { const u = X0 + (X1 - X0) * i / 60; s += `${i ? 'L' : 'M'}${(u * 100).toFixed(2)} ${(waveY(w, u) * 100).toFixed(2)}`; } return s; };
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="22" fill="${hex(BG)}"/>` +
    WAVES.map(w => `<path d="${d(w)}" fill="none" stroke="${hex(w.col)}" stroke-width="${w.thick * 100}" stroke-linecap="round"/>`).join('') + '</svg>\n';
}

mkdirSync(OUT, { recursive: true });
for (const s of [192, 512]) writeFileSync(path.join(OUT, `icon-${s}.png`), png(s));
writeFileSync(path.join(OUT, 'icon.svg'), svg());
console.log('Wrote web/icons/icon-192.png, icon-512.png, icon.svg');

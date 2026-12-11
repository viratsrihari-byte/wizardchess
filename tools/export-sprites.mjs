// Trims the 12 source sprites, exports WebP at two scales and writes an anchor manifest.
// Usage: node tools/export-sprites.mjs
import sharp from 'sharp';
import { readdir, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const SRC = 'art/sprites-src';
const OUT = 'public/game/pieces';
const SCALES = { hi: 0.7, lo: 0.4 };
// Effect anchors measured on the source art (576x544 canvas): centre of each queen's staff crystal
// and its colour, sampled from the painted crystal.
// Effect anchors in source-sprite px (measured on a gridded contact sheet) and colours.
// `crystal` is the queen's staff crystal; `focus` is where other finishers start
// (bishop hands, rook window, king crown, pawn spear tip, knight muzzle).
const FX = {
  'w-queen': { crystal: { x: 193, y: 106 }, color: '#2f7dff', glow: '#9cc4ff' },
  'b-queen': { crystal: { x: 377, y: 98 }, color: '#b23cff', glow: '#e2a8ff' },
  'w-bishop': { focus: { x: 285, y: 240 }, color: '#ffd27a', glow: '#fff1c0' },
  'b-bishop': { focus: { x: 290, y: 240 }, color: '#ff7a3a', glow: '#ffc07a' },
  'w-rook': { focus: { x: 285, y: 290 }, color: '#3f7bff', glow: '#bcd4ff' },
  'b-rook': { focus: { x: 288, y: 300 }, color: '#cf45d0', glow: '#f0b0ff' },
  'w-king': { focus: { x: 282, y: 78 }, color: '#ffcf5a', glow: '#6fa4ff' },
  'b-king': { focus: { x: 290, y: 72 }, color: '#ffcf5a', glow: '#c35cff' },
  'w-pawn': { focus: { x: 196, y: 150 }, color: '#ffe08a', glow: '#fff6d0' },
  'b-pawn': { focus: { x: 195, y: 150 }, color: '#ff9a4a', glow: '#ffd0a0' },
  'w-knight': { focus: { x: 360, y: 170 }, color: '#bcd4ff', glow: '#ffffff' },
  'b-knight': { focus: { x: 360, y: 170 }, color: '#ff8a5a', glow: '#ffd0b0' },
};
await mkdir(OUT, { recursive: true });

const files = (await readdir(SRC)).filter((f) => /^[wb]-(king|queen|rook|bishop|knight|pawn)\.png$/.test(f)).sort();
if (files.length !== 12) throw new Error(`expected 12 sprites, found ${files.length}`);

const manifest = { source: { width: 0, height: 0 }, scales: SCALES, pieces: {} };
for (const file of files) {
  const img = sharp(path.join(SRC, file));
  const { data, info } = await img.clone().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  manifest.source = { width, height };
  const alpha = (x, y) => data[(y * width + x) * channels + 3];
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (alpha(x, y) > 8) {
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  const rowExtent = (y) => {
    let a = -1, b = -1;
    for (let x = 0; x < width; x++) if (alpha(x, y) > 200) { if (a < 0) a = x; b = x; }
    return [a, b];
  };
  // Pedestal: measure the foot 8 px above the lowest opaque row; anchor = centre of the pedestal's top ellipse.
  const [fa, fb] = rowExtent(y1 - 8);
  const [wa, wb] = rowExtent(y1 - 30);
  const anchorX = (fa + fb) / 2;
  const anchorY = y1 - 22;
  const key = file.replace('.png', '');
  const trimW = x1 - x0 + 1, trimH = y1 - y0 + 1;
  manifest.pieces[key] = {
    trim: { x: x0, y: y0, w: trimW, h: trimH },
    anchor: { x: +(anchorX - x0).toFixed(1), y: anchorY - y0 },
    pedestalWidth: wb - wa,
    figureHeight: trimH,
    ...(FX[key] ? { fx: { ...FX[key], ...(FX[key].crystal ? { crystal: { x: FX[key].crystal.x - x0, y: FX[key].crystal.y - y0 } } : {}), ...(FX[key].focus ? { focus: { x: FX[key].focus.x - x0, y: FX[key].focus.y - y0 } } : {}) } } : {}),
  };
  for (const [name, s] of Object.entries(SCALES)) {
    await sharp(path.join(SRC, file))
      .extract({ left: x0, top: y0, width: trimW, height: trimH })
      .resize(Math.round(trimW * s), Math.round(trimH * s), { kernel: 'lanczos3' })
      .webp({ quality: 86, alphaQuality: 100, effort: 6 })
      .toFile(path.join(OUT, `${key}@${name}.webp`));
  }
}
const widths = Object.values(manifest.pieces).map((p) => p.pedestalWidth).sort((a, b) => a - b);
manifest.referencePedestalWidth = widths[Math.floor(widths.length / 2)];
await writeFile(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`exported ${files.length} sprites; reference pedestal width ${manifest.referencePedestalWidth}px`);

import { loadManifest, spriteUrl } from './board/sprites';

const SIZES = [40, 64, 110]; // CSS px square widths: small phone, large phone, desktop
const PIECE_SCALE = 0.7;

async function main(): Promise<void> {
  const m = await loadManifest();
  const out = document.getElementById('out')!;
  for (const sq of SIZES) {
    const label = document.createElement('div');
    label.className = 'size';
    label.textContent = `Square ${sq} px`;
    out.append(label);
    const row = document.createElement('div');
    row.className = 'row';
    const s = (PIECE_SCALE * sq) / m.referencePedestalWidth;
    const tallest = Math.max(...Object.values(m.pieces).map((p) => p.anchor.y)) * s;
    for (const [key, info] of Object.entries(m.pieces)) {
      for (const shade of ['light', 'dark']) {
        const cell = document.createElement('div');
        cell.className = `cell ${shade}`;
        cell.style.width = `${sq}px`;
        cell.style.height = `${sq}px`;
        cell.style.marginTop = `${tallest - sq / 2 + 4}px`;
        const img = document.createElement('img');
        img.src = spriteUrl(key, sq * PIECE_SCALE * devicePixelRatio > 0.4 * m.referencePedestalWidth ? 'hi' : 'lo');
        img.style.width = `${info.trim.w * s}px`;
        img.style.left = `${sq / 2 - info.anchor.x * s}px`;
        img.style.top = `${sq / 2 - info.anchor.y * s}px`;
        const h = document.createElement('div');
        h.className = 'cross-h';
        Object.assign(h.style, { left: `${sq / 2 - 6}px`, top: `${sq / 2}px`, width: '12px', height: '1px' });
        const v = document.createElement('div');
        v.className = 'cross-v';
        Object.assign(v.style, { left: `${sq / 2}px`, top: `${sq / 2 - 6}px`, width: '1px', height: '12px' });
        cell.append(img, h, v);
        if (shade === 'light') {
          const t = document.createElement('span');
          t.className = 'tag';
          t.textContent = key;
          cell.append(t);
        }
        row.append(cell);
      }
    }
    out.append(row);
  }
}
void main();

import { FRAME, TEXTURE, applyH, type BoardLayout, type Pt } from '../board/projection';

interface Particle {
  x: number; y: number; vx: number; vy: number;
  born: number; life: number; size: number; color: string; gravity: number;
  /** 'add' (default): glowing sparkle. 'over': flat soft puff (dust). 'pixel': a solid fleck of sprite colour. */
  blend?: 'add' | 'over' | 'pixel';
}

/** A fragment of a sprite, cut with a polygon clip and thrown with simple physics. */
interface Shard {
  img: CanvasImageSource; rect: { x: number; y: number; w: number; h: number }; mirror: boolean;
  poly: Pt[]; c: Pt; // polygon and its centroid, in 0..1 sprite-rect units
  vx: number; vy: number; va: number; gravity: number;
  born: number; life: number;
}

export type ShardMode = 'chips' | 'shards' | 'blocks';

export interface SampledPoint { x: number; y: number; color: string }

/**
 * Effects canvas above the pieces. pointer-events: none, so it can never take input.
 * It holds only transient visuals; clear() empties it completely.
 */
export class FxLayer {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private particles: Particle[] = [];
  private shards: Shard[] = [];
  private drawers: ((ctx: CanvasRenderingContext2D, now: number) => void)[] = [];
  private underDrawers: ((ctx: CanvasRenderingContext2D, now: number) => void)[] = [];
  private dirty = false;
  private width = 0;
  private height = 0;

  constructor(host: HTMLElement) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'bv-fx';
    this.canvas.setAttribute('aria-hidden', 'true');
    host.append(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
  }

  resize(width: number, height: number): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = width; this.height = height;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.clear();
  }

  emit(p: Omit<Particle, 'born'>, now: number): void { this.particles.push({ ...p, born: now }); }

  /** A one-frame additive (glowing) drawing; call each frame while it should be visible. */
  draw(fn: (ctx: CanvasRenderingContext2D, now: number) => void): void { this.drawers.push(fn); }

  /** A one-frame normal-blend drawing (dark or opaque shapes); drawn before the glow pass. */
  drawOver(fn: (ctx: CanvasRenderingContext2D, now: number) => void): void { this.underDrawers.push(fn); }

  /**
   * Breaks a sprite into fragments. `rect` is the sprite's screen rectangle; `origin` (screen px)
   * is the impact point fragments fly away from; `dir` (screen px/s) is added to every fragment.
   */
  shatter(img: CanvasImageSource, rect: Shard['rect'], mirror: boolean, mode: ShardMode, now: number,
    opts: { origin?: Pt; speed?: number; dir?: Pt; gravity?: number; life?: number } = {}): void {
    const origin = opts.origin ?? { x: rect.x + rect.w / 2, y: rect.y + rect.h * 0.6 };
    const speed = opts.speed ?? rect.w * 2;
    const gravity = opts.gravity ?? rect.h * 3;
    const life = opts.life ?? 600;
    const dir = opts.dir ?? { x: 0, y: 0 };
    for (const poly of fragmentPolygons(mode)) {
      const c = centroid(poly);
      const sx = rect.x + c.x * rect.w, sy = rect.y + c.y * rect.h;
      let dx = sx - origin.x, dy = sy - origin.y;
      const len = Math.hypot(dx, dy) || 1;
      dx /= len; dy /= len;
      const k = mode === 'blocks' ? 0.25 : mode === 'chips' ? 0.7 : 1;
      const v = speed * k * (0.5 + Math.random() * 0.7);
      this.shards.push({
        img, rect, mirror, poly, c,
        vx: dx * v + dir.x + (Math.random() - 0.5) * speed * 0.2,
        vy: dy * v + dir.y - (mode === 'blocks' ? 0 : speed * 0.35 * Math.random()),
        va: (Math.random() - 0.5) * (mode === 'blocks' ? 2 : 9), gravity,
        born: now, life: life * (0.8 + Math.random() * 0.4),
      });
    }
  }

  /**
   * Cuts a sprite in two along the line a-b (0..1 sprite-rect units). The two halves slide apart
   * across the cut: `push` is their separation speed (px/s), `gravity` pulls the lower half down.
   */
  slice(img: CanvasImageSource, rect: Shard['rect'], mirror: boolean, a: Pt, b: Pt, now: number,
    opts: { push?: number; gravity?: number; life?: number } = {}): void {
    const push = opts.push ?? rect.w * 0.6;
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx * rect.w, dy * rect.h) || 1;
    // Screen-space unit normal of the cut, and the cut direction.
    let nx = -dy * rect.h / len, ny = dx * rect.w / len;
    if (ny > 0) { nx = -nx; ny = -ny; } // n points "up" (toward the upper half)
    const tx = dx * rect.w / len, ty = dy * rect.h / len;
    const unit: Pt[] = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
    const side = (p: Pt) => ((p.x - a.x) * rect.w) * nx + ((p.y - a.y) * rect.h) * ny;
    for (const sign of [1, -1]) {
      const poly = clipHalfPlane(unit, (p) => sign * side(p));
      if (poly.length < 3) continue;
      this.shards.push({
        img, rect, mirror, poly, c: centroid(poly),
        vx: sign * nx * push + (sign > 0 ? tx : -tx) * push * 0.8,
        vy: sign * ny * push + (sign > 0 ? ty : -ty) * push * 0.8,
        va: sign * 1.2, gravity: (opts.gravity ?? rect.h * 2.5) * (sign > 0 ? 0.6 : 1),
        born: now, life: opts.life ?? 600,
      });
    }
  }

  render(now: number): void {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.save();
    for (const d of this.underDrawers) d(ctx, now);
    this.underDrawers = [];
    this.renderShards(ctx, now);
    this.particles = this.particles.filter((p) => now - p.born < p.life);
    for (const p of this.particles) if (p.blend === 'over' || p.blend === 'pixel') this.renderParticle(ctx, p, now);
    ctx.globalCompositeOperation = 'lighter';
    for (const d of this.drawers) d(ctx, now);
    this.drawers = [];
    for (const p of this.particles) if (!p.blend || p.blend === 'add') this.renderParticle(ctx, p, now);
    ctx.restore();
    this.dirty = true;
  }

  private renderParticle(ctx: CanvasRenderingContext2D, p: Particle, now: number): void {
    const age = (now - p.born) / 1000;
    const k = 1 - (now - p.born) / p.life;
    const x = p.x + p.vx * age, y = p.y + p.vy * age + 0.5 * p.gravity * age * age;
    if (p.blend === 'pixel') {
      const r = p.size * (0.4 + 0.6 * k);
      ctx.fillStyle = withAlpha(p.color, Math.min(1, k * 1.4));
      ctx.fillRect(x - r / 2, y - r / 2, r, r);
      return;
    }
    if (p.blend === 'over') {
      const r = p.size * (1.6 - 0.6 * k);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, withAlpha(p.color, 0.55 * k));
      g.addColorStop(1, withAlpha(p.color, 0));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      return;
    }
    const r = p.size * (0.5 + 0.5 * k);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r * 2.2);
    g.addColorStop(0, `rgba(255,255,255,${0.95 * k})`);
    g.addColorStop(0.35, withAlpha(p.color, 0.8 * k));
    g.addColorStop(1, withAlpha(p.color, 0));
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r * 2.2, 0, Math.PI * 2); ctx.fill();
  }

  private renderShards(ctx: CanvasRenderingContext2D, now: number): void {
    this.shards = this.shards.filter((s) => now - s.born < s.life);
    for (const s of this.shards) {
      const age = (now - s.born) / 1000;
      const f = (now - s.born) / s.life;
      const { x, y, w, h } = s.rect;
      const cx = s.c.x * w, cy = s.c.y * h;
      ctx.save();
      ctx.globalAlpha = f < 0.55 ? 1 : Math.max(0, 1 - (f - 0.55) / 0.45);
      ctx.translate(x + cx + s.vx * age, y + cy + s.vy * age + 0.5 * s.gravity * age * age);
      ctx.rotate(s.va * age);
      ctx.translate(-cx, -cy);
      ctx.beginPath();
      s.poly.forEach((p, i) => (i ? ctx.lineTo(p.x * w, p.y * h) : ctx.moveTo(p.x * w, p.y * h)));
      ctx.closePath();
      ctx.clip();
      if (s.mirror) { ctx.translate(w, 0); ctx.scale(-1, 1); }
      try { ctx.drawImage(s.img, 0, 0, w, h); } catch { /* image not decoded: skip this fragment */ }
      ctx.restore();
    }
  }

  clear(): void {
    this.particles = [];
    this.shards = [];
    this.drawers = [];
    this.underDrawers = [];
    this.ctx.clearRect(0, 0, this.width, this.height);
    this.dirty = false;
  }

  /** True when nothing is drawn and nothing is pending. */
  get isEmpty(): boolean { return !this.dirty && this.particles.length === 0 && this.shards.length === 0; }

  /** Picks up to `n` opaque pixels of a sprite, with their colours, in screen px. */
  static sample(img: CanvasImageSource, rect: { x: number; y: number; w: number; h: number }, mirror: boolean, n: number): SampledPoint[] {
    try {
      const cw = Math.max(8, Math.round(rect.w / 4)), ch = Math.max(8, Math.round(rect.h / 4));
      const c = document.createElement('canvas');
      c.width = cw; c.height = ch;
      const g = c.getContext('2d', { willReadFrequently: true })!;
      if (mirror) { g.translate(cw, 0); g.scale(-1, 1); }
      g.drawImage(img, 0, 0, cw, ch);
      const data = g.getImageData(0, 0, cw, ch).data;
      const opaque: number[] = [];
      for (let i = 0; i < cw * ch; i++) if (data[i * 4 + 3] > 200) opaque.push(i);
      const out: SampledPoint[] = [];
      for (let k = 0; k < n && opaque.length; k++) {
        const i = opaque[Math.floor(Math.random() * opaque.length)];
        const px = i % cw, py = Math.floor(i / cw);
        const hex = '#' + [0, 1, 2].map((j) => data[i * 4 + j].toString(16).padStart(2, '0')).join('');
        out.push({ x: rect.x + ((px + 0.5) / cw) * rect.w, y: rect.y + ((py + 0.5) / ch) * rect.h, color: hex });
      }
      return out;
    } catch {
      return []; // canvas unavailable: the caller falls back to plain sparkles
    }
  }

  /** Strokes a closed polygon lying on the board plane (points in texture px). */
  static boardPolygon(ctx: CanvasRenderingContext2D, layout: BoardLayout, pts: Pt[], lineWidth: number, color: string, alpha: number, fill = 0): void {
    ctx.beginPath();
    pts.forEach((t, i) => { const p = applyH(layout.H, t.x, t.y); if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); });
    ctx.closePath();
    if (fill > 0) { ctx.fillStyle = withAlpha(color, alpha * fill); ctx.fill(); }
    ctx.lineWidth = lineWidth;
    ctx.strokeStyle = withAlpha(color, alpha);
    ctx.shadowColor = withAlpha(color, alpha);
    ctx.shadowBlur = lineWidth * 3;
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  /** Draws a ring lying on the board plane around a texture point (perspective-correct). */
  static boardRing(ctx: CanvasRenderingContext2D, layout: BoardLayout, centre: Pt, radiusTex: number, lineWidth: number, color: string, alpha: number): void {
    const pts: Pt[] = [];
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      pts.push({ x: centre.x + Math.cos(a) * radiusTex, y: centre.y + Math.sin(a) * radiusTex });
    }
    FxLayer.boardPolygon(ctx, layout, pts, lineWidth, color, alpha);
  }

  /** A square outline on the board plane, `half` texture px from its centre to each side. */
  static boardSquare(ctx: CanvasRenderingContext2D, layout: BoardLayout, centre: Pt, half: number, lineWidth: number, color: string, alpha: number): void {
    FxLayer.boardPolygon(ctx, layout, [
      { x: centre.x - half, y: centre.y - half }, { x: centre.x + half, y: centre.y - half },
      { x: centre.x + half, y: centre.y + half }, { x: centre.x - half, y: centre.y + half },
    ], lineWidth, color, alpha);
  }

  /** A five-point crown outline on the board plane, peaks pointing away from the viewer. */
  static boardCrown(ctx: CanvasRenderingContext2D, layout: BoardLayout, centre: Pt, size: number, lineWidth: number, color: string, alpha: number): void {
    const shape: [number, number][] = [[-1, 0.5], [1, 0.5], [1, -0.55], [0.5, -0.05], [0, -0.75], [-0.5, -0.05], [-1, -0.55]];
    FxLayer.boardPolygon(ctx, layout, shape.map(([x, y]) => ({ x: centre.x + x * size, y: centre.y + y * size })), lineWidth, color, alpha, 0.18);
  }

  /** An open polyline on the board plane (points in texture px), e.g. ground cracks. */
  static boardPolyline(ctx: CanvasRenderingContext2D, layout: BoardLayout, pts: Pt[], lineWidth: number, color: string, alpha: number, blur = 0): void {
    ctx.beginPath();
    pts.forEach((t, i) => { const p = applyH(layout.H, t.x, t.y); if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); });
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.lineWidth = lineWidth;
    ctx.strokeStyle = withAlpha(color, alpha);
    if (blur) { ctx.shadowColor = withAlpha(color, alpha); ctx.shadowBlur = blur; }
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  /** A translucent copy of a sprite (motion afterimage). */
  static ghost(ctx: CanvasRenderingContext2D, img: CanvasImageSource, rect: { x: number; y: number; w: number; h: number }, mirror: boolean, alpha: number): void {
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    ctx.translate(rect.x, rect.y);
    if (mirror) { ctx.translate(rect.w, 0); ctx.scale(-1, 1); }
    try { ctx.drawImage(img, 0, 0, rect.w, rect.h); } catch { /* not decoded */ }
    ctx.restore();
  }

  /** A wash over the board's frame (outside the squares), e.g. red on checkmate. */
  static frameWash(ctx: CanvasRenderingContext2D, layout: BoardLayout, color: string, alpha: number): void {
    const quad = (a: number, b: number) => [applyH(layout.H, a, a), applyH(layout.H, b, a), applyH(layout.H, b, b), applyH(layout.H, a, b)];
    ctx.beginPath();
    for (const ring of [quad(0, TEXTURE), quad(FRAME, TEXTURE - FRAME)]) {
      ring.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.closePath();
    }
    ctx.fillStyle = withAlpha(color, alpha);
    ctx.fill('evenodd');
  }

  /** A bright streak between two screen points. */
  static streak(ctx: CanvasRenderingContext2D, a: Pt, b: Pt, width: number, color: string, alpha: number): void {
    ctx.lineCap = 'round';
    ctx.strokeStyle = withAlpha(color, alpha * 0.6);
    ctx.lineWidth = width * 2.4;
    ctx.shadowColor = withAlpha(color, alpha);
    ctx.shadowBlur = width * 4;
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = `rgba(255,255,255,${(alpha * 0.95).toFixed(3)})`;
    ctx.lineWidth = width;
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }

  static glow(ctx: CanvasRenderingContext2D, at: Pt, radius: number, color: string, alpha: number): void {
    if (radius <= 0 || alpha <= 0) return;
    const g = ctx.createRadialGradient(at.x, at.y, 0, at.x, at.y, radius);
    g.addColorStop(0, `rgba(255,255,255,${Math.min(1, alpha)})`);
    g.addColorStop(0.25, withAlpha(color, alpha * 0.9));
    g.addColorStop(1, withAlpha(color, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(at.x, at.y, radius, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** Fragment polygons covering the unit square. */
export function fragmentPolygons(mode: ShardMode): Pt[][] {
  if (mode === 'blocks') {
    const out: Pt[][] = [];
    const cols = 3, rows = 6;
    for (let r = 0; r < rows; r++) {
      const off = r % 2 ? 0.5 / cols : 0; // staggered like masonry
      for (let c = -1; c < cols; c++) {
        const x0 = Math.max(0, c / cols + off), x1 = Math.min(1, (c + 1) / cols + off);
        if (x1 - x0 < 0.02) continue;
        const y0 = r / rows, y1 = (r + 1) / rows;
        out.push([{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]);
      }
    }
    return out;
  }
  const cols = mode === 'chips' ? 5 : 4, rows = mode === 'chips' ? 8 : 6;
  const jitter = 0.35;
  const v: Pt[][] = [];
  for (let r = 0; r <= rows; r++) {
    v.push([]);
    for (let c = 0; c <= cols; c++) {
      const edge = r === 0 || c === 0 || r === rows || c === cols;
      v[r].push({
        x: (c + (edge ? 0 : (Math.random() - 0.5) * jitter)) / cols,
        y: (r + (edge ? 0 : (Math.random() - 0.5) * jitter)) / rows,
      });
    }
  }
  const out: Pt[][] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const a = v[r][c], b = v[r][c + 1], d = v[r + 1][c], e = v[r + 1][c + 1];
    if ((r + c) % 2) { out.push([a, b, e], [a, e, d]); } else { out.push([a, b, d], [b, e, d]); }
  }
  return out;
}

/** Keeps the part of a convex polygon where f(p) >= 0 (Sutherland-Hodgman, one edge). */
export function clipHalfPlane(poly: Pt[], f: (p: Pt) => number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const fp = f(p), fq = f(q);
    if (fp >= 0) out.push(p);
    if ((fp >= 0) !== (fq >= 0)) {
      const t = fp / (fp - fq);
      out.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
    }
  }
  return out;
}

function centroid(poly: Pt[]): Pt {
  const n = poly.length;
  return { x: poly.reduce((s, p) => s + p.x, 0) / n, y: poly.reduce((s, p) => s + p.y, 0) / n };
}

export function withAlpha(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
}

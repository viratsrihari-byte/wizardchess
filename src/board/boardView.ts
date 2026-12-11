import type { Color, PieceSymbol, Square } from 'chess.js';
import {
  ALL_SQUARES, FRAME, SQUARE, TEXTURE, type BoardLayout, type CameraOptions, type Orientation, type Pt,
  applyH, computeLayout, screenToSquare, squareCentre, squareOnScreen, squareOrigin, toMatrix3d,
} from './projection';
import { type SpriteManifest, spriteKey, spriteUrl } from './sprites';
import { FxLayer } from '../anim/fxLayer';

export interface PieceOnSquare { square: Square; color: Color; type: PieceSymbol }
export interface PieceEntry {
  el: HTMLImageElement; shadow: HTMLDivElement; key: string;
  /** Height (px) the figure was hovering at when selected; eased away over the move's first moments. */
  carry?: { px: number; t0: number };
}
export interface Placement { x: number; y: number; w: number; h: number; z: number; s: number; squareWidth: number }
export interface Pose {
  lift?: number; scale?: number; opacity?: number; z?: number; zBias?: number; filter?: string; mirror?: boolean;
  /** Degrees, pivoting on the pedestal anchor. */
  rotate?: number;
  /** Squash and stretch around the pedestal anchor. */
  scaleX?: number; scaleY?: number;
  /** Shadow size factor (a leaping piece's shadow shrinks). */
  shadowScale?: number;
}
export interface Highlights {
  selected?: Square | null;
  quietTargets?: Square[];
  captureTargets?: Square[];
  lastMove?: { from: Square; to: Square } | null;
  check?: Square | null;
  claimTargets?: Square[];
}

const FILES = 'abcdefgh';
const BADGE_CENTRE = 67;

/**
 * Visual board: layers, sprite placement and the pointer hit-test. It never decides legality;
 * it draws whatever position it is given.
 */
export class BoardView {
  readonly host: HTMLElement;
  private boardLayer: HTMLDivElement;
  private planeLayer: HTMLDivElement; // highlights + shadows + labels, in texture px
  private hlLayer: HTMLDivElement;
  private shadowLayer: HTMLDivElement;
  private labelLayer: HTMLDivElement;
  private pieceLayer: HTMLDivElement;
  private pieces = new Map<Square, PieceEntry>();
  readonly fx: FxLayer;
  layout!: BoardLayout;
  orientation: Orientation = 'w';
  density: 'hi' | 'lo' = 'hi';
  private lastPosition: PieceOnSquare[] = [];

  constructor(host: HTMLElement, private manifest: SpriteManifest, private camera: CameraOptions) {
    this.host = host;
    host.classList.add('bv-host');
    this.boardLayer = div('bv-board');
    this.planeLayer = div('bv-plane');
    this.shadowLayer = div('bv-shadows');
    this.hlLayer = div('bv-highlights');
    this.labelLayer = div('bv-labels');
    this.planeLayer.append(this.hlLayer, this.shadowLayer, this.labelLayer);
    this.pieceLayer = div('bv-pieces');
    host.append(this.boardLayer, this.planeLayer, this.pieceLayer);
    this.fx = new FxLayer(host);
  }

  get manifestData(): SpriteManifest { return this.manifest; }
  get pieceScale(): number { return this.camera.pieceScale; }
  /** Texture px from a square's centre to where pieces stand (texture +y is toward the viewer). */
  get footOffset(): number { return this.camera.footForward * SQUARE; }
  /** The texture point a piece standing on `tex` actually touches the board. */
  footTex(tex: Pt): Pt { return { x: tex.x, y: tex.y + this.footOffset }; }

  /** Recomputes the camera fit for the host's current size. */
  relayout(): void {
    const { width, height } = this.host.getBoundingClientRect();
    if (this.host.dataset.fit === 'width') {
      // Phones: the host takes exactly the height the board needs at this width.
      const need = computeLayout(width, 100000, this.camera).contentHeightForWidth;
      if (Math.abs(need - height) > 1) this.host.style.height = `${need}px`;
      this.layout = computeLayout(width, need, this.camera);
    } else {
      this.host.style.height = '';
      this.layout = computeLayout(width, height, this.camera);
    }
    const m = toMatrix3d(this.layout.H);
    this.boardLayer.style.transform = m;
    this.planeLayer.style.transform = m;
    const near = squareOnScreen(this.layout, 'e1', 'w').squareWidth;
    const needed = (near * this.camera.pieceScale * (window.devicePixelRatio || 1)) / this.manifest.referencePedestalWidth;
    this.density = needed <= this.manifest.scales.lo * 1.05 ? 'lo' : 'hi';
    this.boardLayer.dataset.density = this.density;
    this.fx.resize(this.layout.width, this.layout.height);
    this.drawLabels();
  }

  setOrientation(o: Orientation): void {
    this.orientation = o;
    this.drawLabels();
  }

  squareAt(clientX: number, clientY: number): Square | null {
    const r = this.host.getBoundingClientRect();
    return screenToSquare(this.layout, clientX - r.left, clientY - r.top, this.orientation);
  }

  /** Client coordinates of a square centre (used by tests and drag visuals). */
  squareToClient(sq: Square): Pt {
    const r = this.host.getBoundingClientRect();
    const { centre } = squareOnScreen(this.layout, sq, this.orientation);
    return { x: centre.x + r.left, y: centre.y + r.top };
  }

  /** Rebuilds the piece layer so it exactly matches `position`. */
  sync(position: PieceOnSquare[]): void {
    this.fx.clear();
    this.host.style.translate = '';
    this.lastPosition = position;
    const seen = new Set<Square>();
    for (const p of position) {
      seen.add(p.square);
      const key = spriteKey(p.color, p.type);
      let entry = this.pieces.get(p.square);
      if (entry && entry.key !== key) { entry.el.remove(); entry.shadow.remove(); entry = undefined; }
      if (!entry) {
        const el = document.createElement('img');
        el.className = 'bv-piece';
        el.alt = '';
        el.draggable = false;
        const shadow = div('bv-shadow');
        this.pieceLayer.append(el);
        this.shadowLayer.append(shadow);
        entry = { el, shadow, key };
        this.pieces.set(p.square, entry);
      }
      const src = spriteUrl(key, this.density);
      if (entry.el.getAttribute('src') !== src) entry.el.src = src;
      entry.el.dataset.square = p.square;
      entry.el.dataset.piece = key;
      entry.el.style.opacity = '';
      entry.el.style.filter = '';
      entry.shadow.style.opacity = '';
      entry.el.classList.remove('dragging');
      entry.carry = undefined;
      this.place(entry, p.square);
    }
    for (const [sq, e] of this.pieces) if (!seen.has(sq)) { e.el.remove(); e.shadow.remove(); this.pieces.delete(sq); }
  }

  /** Shakes the whole board by a screen offset (impacts). sync() always resets it. */
  shake(dx: number, dy: number): void {
    this.host.style.translate = dx || dy ? `${dx.toFixed(1)}px ${dy.toFixed(1)}px` : '';
  }

  /** Re-places everything after a resize or flip without changing the position. */
  refresh(): void { this.sync(this.lastPosition); }

  /** Screen placement of a sprite whose pedestal anchor stands on a texture point. */
  placementAtTexture(key: string, tex: Pt, pose: Pose = {}): Placement {
    const info = this.manifest.pieces[key];
    const centre = applyH(this.layout.H, tex.x, tex.y + this.footOffset);
    const l = applyH(this.layout.H, tex.x - SQUARE / 2, tex.y), r = applyH(this.layout.H, tex.x + SQUARE / 2, tex.y);
    const squareWidth = Math.hypot(r.x - l.x, r.y - l.y);
    const s = ((this.camera.pieceScale * squareWidth) / this.manifest.referencePedestalWidth) * (pose.scale ?? 1);
    return { x: centre.x - info.anchor.x * s, y: centre.y - info.anchor.y * s - (pose.lift ?? 0), w: info.trim.w * s, h: info.trim.h * s, z: Math.round(centre.y * 10), s, squareWidth };
  }

  placement(key: string, sq: Square): Placement {
    return this.placementAtTexture(key, squareCentre(sq, this.orientation));
  }

  /** Texture-pixel centre of a square in the current orientation. */
  texCentre(sq: Square): Pt { return squareCentre(sq, this.orientation); }

  entry(sq: Square): PieceEntry | undefined { return this.pieces.get(sq); }

  /** Poses a sprite (and its shadow) at a texture point; used by animations. */
  pose(e: PieceEntry, tex: Pt, pose: Pose = {}): Placement {
    if (e.carry) {
      const k = 1 - (performance.now() - e.carry.t0) / 180;
      if (k > 0) pose = { ...pose, lift: (pose.lift ?? 0) + e.carry.px * k * k };
      else e.carry = undefined;
    }
    const p = this.placementAtTexture(e.key, tex, pose);
    e.el.style.width = `${p.w}px`;
    e.el.style.height = `${p.h}px`;
    const info = this.manifest.pieces[e.key];
    const sx = (pose.mirror ?? this.isMirrored(e)) ? -(pose.scaleX ?? 1) : (pose.scaleX ?? 1);
    const sy = pose.scaleY ?? 1;
    e.el.style.transformOrigin = `${info.anchor.x * p.s}px ${info.anchor.y * p.s}px`;
    // Placement goes in the `translate` property so the CSS idle animations (rotate/scale properties)
    // pivot on the pedestal anchor; `transform` holds this pose's own rotation, squash and mirroring.
    e.el.style.translate = `${p.x.toFixed(2)}px ${p.y.toFixed(2)}px`;
    e.el.style.transform = `${pose.rotate ? `rotate(${pose.rotate}deg) ` : ''}${sx !== 1 || sy !== 1 ? `scale(${sx}, ${sy})` : ''}`.trim();
    e.el.style.setProperty('--h', `${p.h.toFixed(1)}px`);
    e.el.style.setProperty('--face', sx < 0 ? '-1' : '1');
    e.el.style.zIndex = String(pose.z ?? p.z + (pose.zBias ?? 0));
    e.el.style.opacity = pose.opacity === undefined ? '' : String(pose.opacity);
    e.el.style.filter = pose.filter ?? '';
    e.shadow.style.transform = `translate(${tex.x - SQUARE / 2}px, ${tex.y + this.footOffset - SQUARE / 2}px)${` scale(${((pose.shadowScale ?? 1) * this.camera.pieceScale / 0.64).toFixed(3)})`}`;
    e.shadow.style.opacity = pose.opacity === undefined ? String(Math.max(0, 1 - (pose.lift ?? 0) / (p.squareWidth * 0.8))) : String(pose.opacity);
    return p;
  }

  private place(e: PieceEntry, sq: Square): void {
    this.pose(e, squareCentre(sq, this.orientation));
    e.el.style.opacity = '';
    e.shadow.style.opacity = '';
  }

  /**
   * Knights face the way they last travelled (the art faces right). Facing is stored as a board
   * direction, so it stays correct when the board is flipped.
   */
  private facing = new Map<Square, 'a' | 'h'>();

  isMirrored(e: PieceEntry): boolean {
    const sq = e.el.dataset.square as Square | undefined;
    return sq ? this.isMirroredSquare(sq) : false;
  }

  /** Mirroring the knight on `to` should have after `mv` (used by plans before the facing map updates). */
  mirrorAfter(piece: string, from: Square, to: Square): boolean {
    if (piece !== 'n') return this.isMirroredSquare(from);
    const dir = to.charCodeAt(0) < from.charCodeAt(0) ? 'a' : to.charCodeAt(0) > from.charCodeAt(0) ? 'h' : this.facing.get(from) ?? 'h';
    return (dir === 'a') !== (this.orientation === 'b');
  }

  /** Unmoved knights keep the art's facing (screen right) in both orientations. */
  isMirroredSquare(sq: Square): boolean {
    const f = this.facing.get(sq);
    return f === undefined ? false : (f === 'a') !== (this.orientation === 'b');
  }

  /** Updates facing after a committed move (called once per move, even if its animation is skipped). */
  noteMove(m: { from: Square; to: Square; piece: string; captureSquare?: Square; rook?: { from: Square; to: Square } }): void {
    if (m.captureSquare) this.facing.delete(m.captureSquare);
    const prev = this.facing.get(m.from);
    this.facing.delete(m.from);
    if (m.piece === 'n') {
      const df = m.to.charCodeAt(0) - m.from.charCodeAt(0);
      this.facing.set(m.to, df < 0 ? 'a' : df > 0 ? 'h' : prev ?? 'h');
    } else if (prev) this.facing.set(m.to, prev);
  }

  resetFacing(): void { this.facing.clear(); }

  setHighlights(h: Highlights): void {
    const parts: string[] = [];
    const cell = (sq: Square, cls: string) => {
      const o = squareOrigin(sq, this.orientation);
      parts.push(`<div class="hl ${cls}" data-square="${sq}" style="transform:translate(${o.x}px,${o.y}px)"></div>`);
    };
    if (h.lastMove) { cell(h.lastMove.from, 'hl-last'); cell(h.lastMove.to, 'hl-last'); }
    if (h.check) cell(h.check, 'hl-check');
    if (h.selected) cell(h.selected, 'hl-selected');
    for (const sq of h.quietTargets ?? []) cell(sq, 'hl-target');
    for (const sq of h.captureTargets ?? []) cell(sq, 'hl-capture');
    for (const sq of h.claimTargets ?? []) cell(sq, 'hl-claim');
    this.hlLayer.innerHTML = parts.join('');
    // The selected figure answers with its selection animation (CSS).
    for (const [sq, e] of this.pieces) e.el.classList.toggle('alive-selected', sq === h.selected);
  }

  /** Keeps the selected figure's hover height when its selection animation stops (no jump). */
  carryHover(sq: Square): void {
    const e = this.pieces.get(sq);
    if (!e) return;
    const top = parseFloat(getComputedStyle(e.el).top) || 0;
    if (top < -0.5) e.carry = { px: -top, t0: performance.now() };
  }

  /**
   * After a move's animation, hands the moving sprites to their new squares (and drops the
   * captured one) so the final sync reuses them instead of creating new images: no flicker.
   */
  adopt(m: { from: Square; to: Square; captureSquare?: Square; rook?: { from: Square; to: Square } }): void {
    const move = (from: Square, to: Square) => {
      const e = this.pieces.get(from);
      if (!e) return;
      const there = this.pieces.get(to);
      if (there && there !== e) { there.el.remove(); there.shadow.remove(); }
      this.pieces.delete(from);
      this.pieces.set(to, e);
      e.el.dataset.square = to;
    };
    if (m.captureSquare && m.captureSquare !== m.to) {
      const v = this.pieces.get(m.captureSquare);
      if (v) { v.el.remove(); v.shadow.remove(); this.pieces.delete(m.captureSquare); }
    }
    move(m.from, m.to);
    if (m.rook) move(m.rook.from, m.rook.to);
  }



  private drawLabels(): void {
    const parts: string[] = [];
    for (let i = 0; i < 8; i++) {
      const c = FRAME + i * SQUARE + SQUARE / 2;
      const rank = this.orientation === 'w' ? 8 - i : i + 1;
      const file = this.orientation === 'w' ? FILES[i] : FILES[7 - i];
      for (const [x, y, t] of [[BADGE_CENTRE, c, rank], [TEXTURE - BADGE_CENTRE, c, rank], [c, BADGE_CENTRE, file], [c, TEXTURE - BADGE_CENTRE, file]] as const) {
        parts.push(`<span class="bv-label" style="transform:translate(${x}px,${y}px)">${t}</span>`);
      }
    }
    this.labelLayer.innerHTML = parts.join('');
  }

  /** Drag visuals: moves the sprite on `from` so its anchor sits at a client point. */
  dragTo(from: Square, clientX: number, clientY: number): void {
    const e = this.pieces.get(from);
    if (!e) return;
    const r = this.host.getBoundingClientRect();
    const p = this.placement(e.key, from);
    const info = this.manifest.pieces[e.key];
    const s = p.w / info.trim.w;
    e.el.style.translate = `${clientX - r.left - info.anchor.x * s}px ${clientY - r.top - info.anchor.y * s}px`;
    e.el.style.transform = this.isMirrored(e) ? 'scale(-1, 1)' : '';
    e.el.style.zIndex = '100000';
    e.el.classList.add('dragging');
  }

  endDrag(from: Square): void {
    const e = this.pieces.get(from);
    if (!e) return;
    e.el.classList.remove('dragging');
    this.place(e, from);
  }

  allSquares(): Square[] { return ALL_SQUARES; }
}

function div(cls: string): HTMLDivElement {
  const d = document.createElement('div');
  d.className = cls;
  return d;
}

/**
 * Camera and projection for the tilted board.
 *
 * The board is a flat, top-down texture (TEXTURE x TEXTURE px). A pinhole camera looks at it
 * with the board plane tilted `tiltDeg` away from a straight top-down view. The mapping from
 * texture pixels to screen pixels is a planar homography H, used three ways:
 *  - CSS matrix3d() on the board and highlight layers,
 *  - placing each piece's pedestal anchor on its square centre,
 *  - inverted, to resolve a pointer position to exactly one square (the only hit-test).
 */
import type { Square } from 'chess.js';

export const TEXTURE = 2048;
export const SQUARE = 224;
export const FRAME = 128;

export type Mat3 = [number, number, number, number, number, number, number, number, number];
export interface Pt { x: number; y: number }

export interface CameraOptions {
  /** Tilt for wide screens. */
  tiltDeg: number;
  /** Tilt below `narrowWidth` px: flatter, so far-rank squares stay at least 24 px tall at 360 px. */
  narrowTiltDeg: number;
  narrowWidth: number;
  /** Camera distance in board widths; larger = weaker perspective. */
  distance: number;
  /** Pedestal width as a fraction of the local square width. */
  pieceScale: number;
  /**
   * How far toward the viewer (in squares) a piece's pedestal stands from its square's centre.
   * Standing near the front edge gives the figure the whole square's depth to rise into, so it
   * stays inside its own square.
   */
  footForward: number;
  /** Tallest sprite anchor height divided by the reference pedestal width (from the manifest). */
  maxAnchorHeightRatio: number;
  /** Outer margin in screen px. */
  margin: number;
}

export const DEFAULT_CAMERA: CameraOptions = {
  tiltDeg: 20,
  narrowTiltDeg: 16,
  narrowWidth: 600,
  distance: 2.6,
  pieceScale: 0.45,
  footForward: 0.37,
  maxAnchorHeightRatio: 1.9,
  margin: 6,
};

export function applyH(h: Mat3, x: number, y: number): Pt {
  const w = h[6] * x + h[7] * y + h[8];
  return { x: (h[0] * x + h[1] * y + h[2]) / w, y: (h[3] * x + h[4] * y + h[5]) / w };
}

export function invert3(m: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) throw new Error('singular homography');
  const inv = 1 / det;
  return [
    A * inv, -(b * i - c * h) * inv, (b * f - c * e) * inv,
    B * inv, (a * i - c * g) * inv, -(a * f - c * d) * inv,
    C * inv, -(a * h - b * g) * inv, (a * e - b * d) * inv,
  ];
}

/** Homography mapping src[i] -> dst[i] for four point pairs. */
export function homography(src: Pt[], dst: Pt[]): Mat3 {
  const A: number[][] = [];
  const bvec: number[] = [];
  for (let k = 0; k < 4; k++) {
    const { x, y } = src[k];
    const { x: X, y: Y } = dst[k];
    A.push([x, y, 1, 0, 0, 0, -X * x, -X * y]); bvec.push(X);
    A.push([0, 0, 0, x, y, 1, -Y * x, -Y * y]); bvec.push(Y);
  }
  const s = solve(A, bvec);
  return [s[0], s[1], s[2], s[3], s[4], s[5], s[6], s[7], 1];
}

function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    [M[col], M[piv]] = [M[piv], M[col]];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col] / M[col][col];
      for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

/** CSS matrix3d for an element whose local px are texture px (transform-origin 0 0). */
export function toMatrix3d(h: Mat3): string {
  const v = [h[0], h[3], 0, h[6], h[1], h[4], 0, h[7], 0, 0, 1, 0, h[2], h[5], 0, h[8]];
  return `matrix3d(${v.map((n) => +n.toPrecision(12)).join(',')})`;
}

/** Pinhole projection of a board-plane point (u, v in [-0.5, 0.5], v grows toward the viewer). */
function project(u: number, v: number, cam: CameraOptions): Pt {
  const t = (cam.tiltDeg * Math.PI) / 180;
  const z = cam.distance - v * Math.sin(t);
  return { x: (u * cam.distance) / z, y: (v * Math.cos(t) * cam.distance) / z };
}

export interface BoardLayout {
  width: number;
  height: number;
  /** texture px -> screen px (relative to the board host element) */
  H: Mat3;
  /** screen px -> texture px */
  Hinv: Mat3;
  camera: CameraOptions;
  /** Height the content needs when the board is fitted to `width` alone. */
  contentHeightForWidth: number;
}

/** Fits the projected board plus the tallest back-rank piece into a width x height box. */
export function computeLayout(width: number, height: number, baseCamera: CameraOptions = DEFAULT_CAMERA): BoardLayout {
  const camera = { ...baseCamera, tiltDeg: width < baseCamera.narrowWidth ? baseCamera.narrowTiltDeg : baseCamera.tiltDeg };
  const corners = [project(-0.5, -0.5, camera), project(0.5, -0.5, camera), project(0.5, 0.5, camera), project(-0.5, 0.5, camera)];
  // Headroom: the tallest piece standing on the far rank.
  const farV = (FRAME + SQUARE / 2) / TEXTURE - 0.5;
  const halfSq = SQUARE / TEXTURE / 2;
  const farCentre = project(0, farV + camera.footForward * SQUARE / TEXTURE, camera);
  const farSqW = project(halfSq, farV, camera).x - project(-halfSq, farV, camera).x;
  const pieceTop = farCentre.y - camera.maxAnchorHeightRatio * camera.pieceScale * farSqW;

  const minX = Math.min(...corners.map((c) => c.x));
  const maxX = Math.max(...corners.map((c) => c.x));
  const minY = Math.min(pieceTop, ...corners.map((c) => c.y));
  const maxY = Math.max(...corners.map((c) => c.y));
  const availW = Math.max(1, width - 2 * camera.margin);
  const availH = Math.max(1, height - 2 * camera.margin);
  const scale = Math.min(availW / (maxX - minX), availH / (maxY - minY));
  const offX = (width - (maxX - minX) * scale) / 2 - minX * scale;
  const offY = (height - (maxY - minY) * scale) / 2 - minY * scale;
  const toScreen = (p: Pt): Pt => ({ x: p.x * scale + offX, y: p.y * scale + offY });

  const src: Pt[] = [{ x: 0, y: 0 }, { x: TEXTURE, y: 0 }, { x: TEXTURE, y: TEXTURE }, { x: 0, y: TEXTURE }];
  const dst = corners.map(toScreen);
  const H = homography(src, dst);
  const contentHeightForWidth = Math.ceil(((maxY - minY) * availW) / (maxX - minX) + 2 * camera.margin);
  return { width, height, H, Hinv: invert3(H), camera, contentHeightForWidth };
}

export type Orientation = 'w' | 'b';
const FILES = 'abcdefgh';

/** Texture-pixel centre of a square for the given orientation. */
export function squareCentre(sq: Square, orientation: Orientation): Pt {
  let f = FILES.indexOf(sq[0]);
  let r = Number(sq[1]) - 1;
  if (orientation === 'b') { f = 7 - f; r = 7 - r; }
  return { x: FRAME + f * SQUARE + SQUARE / 2, y: FRAME + (7 - r) * SQUARE + SQUARE / 2 };
}

/** Top-left texture pixel of a square's cell. */
export function squareOrigin(sq: Square, orientation: Orientation): Pt {
  const c = squareCentre(sq, orientation);
  return { x: c.x - SQUARE / 2, y: c.y - SQUARE / 2 };
}

/** Texture pixel -> square, or null outside the 8x8 playing area. */
export function textureToSquare(x: number, y: number, orientation: Orientation): Square | null {
  const fx = Math.floor((x - FRAME) / SQUARE);
  const ry = Math.floor((y - FRAME) / SQUARE);
  if (fx < 0 || fx > 7 || ry < 0 || ry > 7) return null;
  let f = fx, r = 7 - ry;
  if (orientation === 'b') { f = 7 - f; r = 7 - r; }
  return `${FILES[f]}${r + 1}` as Square;
}

/** Screen point (relative to the board host) -> square. The single hit-test for pointer input. */
export function screenToSquare(layout: BoardLayout, x: number, y: number, orientation: Orientation): Square | null {
  const t = applyH(layout.Hinv, x, y);
  return textureToSquare(t.x, t.y, orientation);
}

/** Screen position of a square centre and the local on-screen width of that square. */
export function squareOnScreen(layout: BoardLayout, sq: Square, orientation: Orientation): { centre: Pt; squareWidth: number } {
  const c = squareCentre(sq, orientation);
  const centre = applyH(layout.H, c.x, c.y);
  const l = applyH(layout.H, c.x - SQUARE / 2, c.y);
  const r = applyH(layout.H, c.x + SQUARE / 2, c.y);
  return { centre, squareWidth: Math.hypot(r.x - l.x, r.y - l.y) };
}

export const ALL_SQUARES: Square[] = (() => {
  const out: Square[] = [];
  for (const r of '87654321') for (const f of FILES) out.push(`${f}${r}` as Square);
  return out;
})();

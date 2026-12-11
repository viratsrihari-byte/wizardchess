import type { Color, PieceSymbol } from 'chess.js';

export interface SpriteInfo {
  trim: { x: number; y: number; w: number; h: number };
  anchor: { x: number; y: number };
  pedestalWidth: number;
  figureHeight: number;
  /**
   * Effect anchors in trimmed-sprite px and colours. `crystal`: queen staff crystal.
   * `focus`: where the other finishers start (bishop hands, rook window, king crown, pawn spear tip).
   */
  fx?: { crystal?: { x: number; y: number }; focus?: { x: number; y: number }; color: string; glow: string };
}
export interface SpriteManifest {
  source: { width: number; height: number };
  scales: Record<string, number>;
  pieces: Record<string, SpriteInfo>;
  referencePedestalWidth: number;
}

const NAMES: Record<PieceSymbol, string> = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };

export function spriteKey(color: Color, type: PieceSymbol): string {
  return `${color}-${NAMES[type]}`;
}

export function spriteUrl(key: string, density: 'hi' | 'lo'): string {
  return `${import.meta.env.BASE_URL}game/pieces/${key}@${density}.webp`;
}

export async function loadManifest(): Promise<SpriteManifest> {
  const res = await fetch(`${import.meta.env.BASE_URL}game/pieces/manifest.json`);
  if (!res.ok) throw new Error(`manifest ${res.status}`);
  return res.json();
}

/** Ratio of the tallest anchor height to the reference pedestal width, used for camera headroom. */
export function maxAnchorHeightRatio(m: SpriteManifest): number {
  return Math.max(...Object.values(m.pieces).map((p) => p.anchor.y)) / m.referencePedestalWidth;
}

/** Preload every sprite at a density so moves never wait on the network. */
export function preload(m: SpriteManifest, density: 'hi' | 'lo'): Promise<unknown> {
  return Promise.all(Object.keys(m.pieces).map((k) => new Promise((res) => {
    const img = new Image();
    img.onload = img.onerror = res;
    img.src = spriteUrl(k, density);
  })));
}

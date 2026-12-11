import type { Chess, Color, Square } from 'chess.js';

const FILES = 'abcdefgh';
const sq = (f: number, r: number) => `${FILES[f]}${r + 1}` as Square;

/**
 * Proof-based dead-position test for positions with only kings and pawns (FIDE 5.2.2 / 6.9).
 * Returns true only when it can PROVE that no sequence of legal moves can ever lead to checkmate:
 *  1. every pawn is blocked forever: the square ahead holds a pawn and no enemy pawn stands on
 *     either of its capture squares (pawns never move, so this never changes), and
 *  2. neither king can ever reach a square next to an enemy pawn: a flood fill over squares that
 *     hold no pawn and are not attacked by an enemy pawn. The enemy king is ignored, which only
 *     makes the reachable area larger, so the test stays conservative.
 * Then only kings can ever move, and kings alone can never give check, so mate is impossible.
 * Any other case returns false, which means "not proven", never "not dead".
 */
export function isLockedPawnDeadPosition(chess: Chess): boolean {
  const pawns: { f: number; r: number; color: Color }[] = [];
  const kings: { f: number; r: number; color: Color }[] = [];
  const board = chess.board(); // board[0] is rank 8
  for (let row = 0; row < 8; row++) {
    for (let f = 0; f < 8; f++) {
      const p = board[row][f];
      if (!p) continue;
      const r = 7 - row;
      if (p.type === 'p') pawns.push({ f, r, color: p.color });
      else if (p.type === 'k') kings.push({ f, r, color: p.color });
      else return false; // any other piece: not covered by this proof
    }
  }
  if (pawns.length === 0) return false; // bare kings are covered by insufficient material
  const pawnAt = new Map(pawns.map((p) => [p.f * 8 + p.r, p]));
  const at = (f: number, r: number) => (f < 0 || f > 7 || r < 0 || r > 7 ? undefined : pawnAt.get(f * 8 + r));

  for (const p of pawns) {
    const dir = p.color === 'w' ? 1 : -1;
    if (!at(p.f, p.r + dir)) return false; // can (or may later) advance
    for (const df of [-1, 1]) {
      const t = at(p.f + df, p.r + dir);
      if (t && t.color !== p.color) return false; // a capture is available
    }
  }

  const attackedBy = (color: Color, f: number, r: number) => {
    const dir = color === 'w' ? 1 : -1;
    return [-1, 1].some((df) => { const p = at(f + df, r - dir); return p !== undefined && p.color === color; });
  };

  for (const k of kings) {
    const enemy: Color = k.color === 'w' ? 'b' : 'w';
    const seen = new Set<number>();
    const stack = [[k.f, k.r]];
    while (stack.length) {
      const [f, r] = stack.pop()!;
      const key = f * 8 + r;
      if (seen.has(key)) continue;
      seen.add(key);
      for (let df = -1; df <= 1; df++) for (let dr = -1; dr <= 1; dr++) {
        if (!df && !dr) continue;
        const nf = f + df, nr = r + dr;
        if (nf < 0 || nf > 7 || nr < 0 || nr > 7) continue;
        const p = at(nf, nr);
        if (p && p.color === enemy) return false; // the king could reach this pawn
        if (p) continue; // own pawn blocks
        if (attackedBy(enemy, nf, nr)) continue;
        stack.push([nf, nr]);
      }
    }
  }
  return true;
}

export { sq as squareName };

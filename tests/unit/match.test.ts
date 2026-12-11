import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { Match, START_FEN, positionKey } from '../../src/engine/match';
import type { PromotionPiece, Square } from '../../src/engine/types';
import { PROMOTION_FEN, SAMPLE_A, SAMPLE_A_FINAL_FEN, SAMPLE_B } from '../fixtures/games';

/** Plays SAN moves through the Match API (via from/to, as the UI does). */
function playSan(match: Match, sans: string[]): void {
  for (const san of sans) {
    const probe = new Chess(match.fen());
    const m = probe.move(san);
    const out = match.play({ from: m.from, to: m.to, promotion: m.promotion as PromotionPiece | undefined }, match.ply);
    if (!out.ok) throw new Error(`${san} rejected: ${out.reason}`);
  }
}

describe('Match: legality and single acceptance', () => {
  it('rejects an illegal move and leaves position and history unchanged', () => {
    const m = new Match();
    const before = m.fen();
    expect(m.play({ from: 'e2', to: 'e5' }, 0)).toEqual({ ok: false, reason: 'illegal' });
    expect(m.play({ from: 'e7', to: 'e5' }, 0)).toEqual({ ok: false, reason: 'illegal' }); // wrong side
    expect(m.fen()).toBe(before);
    expect(m.moves).toHaveLength(0);
  });

  it('accepts a move once: a repeated intent for the same ply is stale', () => {
    const m = new Match();
    expect(m.play({ from: 'e2', to: 'e4' }, 0).ok).toBe(true);
    expect(m.play({ from: 'e2', to: 'e4' }, 0)).toEqual({ ok: false, reason: 'stale-ply' });
    expect(m.moves).toHaveLength(1);
  });

  it('refuses a move into check and respects pins', () => {
    const m = new Match('4k3/p7/8/8/1b6/8/3B4/4K3 w - - 0 1'); // Bd2 pinned by Bb4
    expect(m.legalMovesFrom('d2').map((x) => x.to).sort()).toEqual(['b4', 'c3']);
    expect(m.play({ from: 'd2', to: 'e3' }, 0).ok).toBe(false);
  });
});

describe('Match: special moves', () => {
  it.each(['q', 'r', 'b', 'n'] as PromotionPiece[])('capture-promotes to %s', (piece) => {
    const m = new Match(PROMOTION_FEN);
    expect(m.play({ from: 'a7', to: 'b8' }, 0)).toEqual({ ok: false, reason: 'promotion-required' });
    expect(m.fen()).toBe(new Chess(PROMOTION_FEN).fen());
    const out = m.play({ from: 'a7', to: 'b8', promotion: piece }, 0);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.move.promotion).toBe(piece);
    expect(out.move.captured).toBe('n');
    expect(m.fen().split(' ')[0].startsWith(`1${piece.toUpperCase()}5k`)).toBe(true);
  });

  it('reports the en passant victim on its real square', () => {
    const m = new Match();
    playSan(m, ['e4', 'a6', 'e5', 'd5']);
    const out = m.play({ from: 'e5', to: 'd6' }, m.ply);
    expect(out.ok && out.move.captureSquare).toBe('d5');
  });

  it('reports the rook for both castlings', () => {
    const m = new Match('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
    const a = m.play({ from: 'e1', to: 'g1' }, 0);
    const b = m.play({ from: 'e8', to: 'c8' }, 1);
    expect(a.ok && a.move.rook).toEqual({ from: 'h1', to: 'f1' });
    expect(b.ok && b.move.rook).toEqual({ from: 'a8', to: 'd8' });
  });
});

describe('Match: endings', () => {
  it('sample game A ends in checkmate for White', () => {
    const m = new Match();
    playSan(m, SAMPLE_A);
    expect(m.result).toEqual({ winner: 'w', reason: 'checkmate' });
    expect(m.fen()).toBe(SAMPLE_A_FINAL_FEN);
    expect(m.kingSquare('b')).toBe('a6'); // the mated king stays on the board
    expect(m.play({ from: 'a6', to: 'a5' }, m.ply)).toEqual({ ok: false, reason: 'game-over' });
  });

  it('sample game B: capture-promotion to a knight, then resignation', () => {
    const m = new Match();
    playSan(m, SAMPLE_B);
    expect(m.moves[13].san).toBe('fxg1=N+');
    expect(m.result).toBeNull();
    m.resign('w');
    expect(m.result).toEqual({ winner: 'b', reason: 'resignation' });
  });

  it('stalemate', () => {
    const m = new Match('7k/8/6K1/8/8/8/5Q2/8 w - - 0 1');
    m.play({ from: 'f2', to: 'f7' }, 0);
    expect(m.result).toEqual({ winner: null, reason: 'stalemate' });
  });

  it('insufficient material, including same-coloured bishops', () => {
    expect(new Match('8/8/8/2b1k3/8/8/8/2B1K3 w - - 0 1').result).toEqual({ winner: null, reason: 'insufficient-material' });
    expect(new Match('8/8/8/4k3/8/8/8/1NN1K3 w - - 0 1').result).toBeNull();
  });

  it('threefold repetition and the 50-move rule do NOT end the game automatically', () => {
    const m = new Match();
    playSan(m, ['Nf3', 'Nf6', 'Ng1', 'Ng8', 'Nf3', 'Nf6', 'Ng1', 'Ng8']);
    expect(m.positionCount(START_FEN)).toBe(3);
    expect(m.result).toBeNull();
    const f = new Match('8/8/8/8/8/5k2/8/R3K3 w - - 99 80');
    f.play({ from: 'a1', to: 'a2' }, 0);
    expect(f.result).toBeNull();
  });

  it('draw offers: only the opponent can accept; a move by the opponent declines', () => {
    const m = new Match();
    expect(m.offerDraw('w')).toBe(true);
    expect(m.acceptDraw('w')).toBe(false);
    m.play({ from: 'e2', to: 'e4' }, 0); // offerer moves: offer stands
    expect(m.drawOffer?.by).toBe('w');
    m.play({ from: 'e7', to: 'e5' }, 1); // opponent moves: declined
    expect(m.drawOffer).toBeNull();
    m.offerDraw('w');
    expect(m.acceptDraw('b')).toBe(true);
    expect(m.result).toEqual({ winner: null, reason: 'draw-agreement' });
  });

  it('positionKey keeps placement, side, castling and en passant only', () => {
    expect(positionKey(START_FEN)).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -');
  });

  it('new game resets everything and changes the game id', () => {
    const m = new Match();
    playSan(m, ['e4']);
    const id = m.gameId;
    m.reset(START_FEN);
    expect(m.gameId).toBe(id + 1);
    expect(m.moves).toHaveLength(0);
    expect(m.fen()).toBe(START_FEN);
  });
});

export type { Square };

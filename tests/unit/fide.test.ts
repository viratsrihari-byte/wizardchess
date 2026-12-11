import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { Match, START_FEN, restoreGame, saveGame } from '../../src/engine/match';
import type { PromotionPiece } from '../../src/engine/types';
import { FIFTY_FEN, LOCKED_WALL_FEN, OPEN_WALL_FEN, SEVENTY_FIVE_FEN, SHUFFLE } from '../fixtures/games';

function playSan(m: Match, sans: string[]): void {
  for (const san of sans) {
    const mv = new Chess(m.fen()).move(san);
    const out = m.play({ from: mv.from, to: mv.to, promotion: mv.promotion as PromotionPiece | undefined }, m.ply);
    if (!out.ok) throw new Error(`${san}: ${out.reason}`);
  }
}
const shuffle = (n: number) => Array.from({ length: n }, (_, i) => SHUFFLE[i % 4]);

describe('threefold repetition (claim, FIDE 9.2)', () => {
  it('current-position claim by the player to move', () => {
    const m = new Match();
    playSan(m, shuffle(8));
    expect(m.claimableNow()).toBe('threefold');
    expect(m.result).toBeNull(); // never automatic
    expect(m.claimDraw('b')).toBeNull(); // only the player having the move may claim
    const r = m.claimDraw('w')!;
    expect(r.claim).toEqual({ ply: 8, by: 'w', kind: 'threefold', declaredMove: undefined, valid: true });
    expect(m.result).toEqual({ winner: null, reason: 'threefold-claim' });
    expect(m.moves).toHaveLength(8); // claim recorded apart from moves
  });

  it('intended-move claim is validated on a copy, then the move is played and the game drawn', () => {
    const m = new Match();
    playSan(m, shuffle(7));
    const fenBefore = m.fen();
    expect(m.claimableNow()).toBeNull();
    expect(m.claimForMove({ from: 'f6', to: 'g8' })).toBe('threefold');
    expect(m.fen()).toBe(fenBefore); // validating did not touch the live game
    expect(m.moves).toHaveLength(7);
    expect(m.claimForMove({ from: 'f6', to: 'e4' })).toBeNull();
    const r = m.claimDraw('b', { from: 'f6', to: 'g8' })!;
    expect(r.claim.declaredMove?.san).toBe('Ng8');
    expect(r.claim.valid).toBe(true);
    expect(r.outcome?.ok && r.outcome.move.result).toEqual({ winner: null, reason: 'threefold-claim' });
    expect(m.moves.map((x) => x.san)).toEqual(shuffle(8));
    expect(m.claims).toHaveLength(1);
  });

  it('an invalid claim is recorded, the declared move stands and play continues', () => {
    const m = new Match();
    const r = m.claimDraw('w', { from: 'e2', to: 'e4' })!;
    expect(r.claim.valid).toBe(false);
    expect(m.result).toBeNull();
    expect(m.moves.map((x) => x.san)).toEqual(['e4']);
    expect(m.claimDraw('b')!.claim.valid).toBe(false);
    expect(m.claims).toHaveLength(2);
    expect(m.result).toBeNull();
  });

  it('an illegal declared move is not a claim', () => {
    const m = new Match();
    expect(m.claimDraw('w', { from: 'e2', to: 'e5' })).toBeNull();
    expect(m.claims).toHaveLength(0);
  });
});

describe('50-move rule (claim, FIDE 9.3)', () => {
  it('claim on an intended quiet move that reaches 100 half-moves', () => {
    const m = new Match(FIFTY_FEN);
    expect(m.claimableNow()).toBeNull();
    expect(m.claimForMove({ from: 'a1', to: 'a2' })).toBe('fifty-move');
    const r = m.claimDraw('w', { from: 'a1', to: 'a2' })!;
    expect(r.claim.valid).toBe(true);
    expect(m.result?.reason).toBe('fifty-move-claim');
  });

  it('claimable at 100 half-moves, never automatic', () => {
    const m = new Match(FIFTY_FEN);
    m.play({ from: 'a1', to: 'a2' }, 0);
    expect(m.result).toBeNull();
    expect(m.claimableNow()).toBe('fifty-move');
  });

  it('a capture or pawn move resets the count and is no claim', () => {
    const m = new Match('8/8/8/8/8/5k2/p7/R3K3 w - - 99 80');
    expect(m.claimForMove({ from: 'a1', to: 'a2' })).toBeNull(); // capture
  });
});

describe('automatic draws (FIDE 9.6)', () => {
  it('fivefold repetition ends the game with no claim', () => {
    const m = new Match();
    playSan(m, shuffle(15));
    expect(m.result).toBeNull();
    playSan(m, shuffle(16).slice(15));
    expect(m.positionCount(START_FEN)).toBe(5);
    expect(m.result).toEqual({ winner: null, reason: 'fivefold-repetition' });
    expect(m.play({ from: 'e2', to: 'e4' }, m.ply)).toEqual({ ok: false, reason: 'game-over' });
  });

  it('75-move rule ends the game at 150 half-moves', () => {
    const m = new Match(SEVENTY_FIVE_FEN);
    m.play({ from: 'a1', to: 'a2' }, 0);
    expect(m.result).toEqual({ winner: null, reason: 'seventy-five-move' });
  });

  it('checkmate on the 75th move takes precedence (9.6.2)', () => {
    const m = new Match(SEVENTY_FIVE_FEN);
    const out = m.play({ from: 'a1', to: 'a8' }, 0);
    expect(out.ok && out.move.san).toBe('Ra8#');
    expect(m.result).toEqual({ winner: 'w', reason: 'checkmate' });
  });
});

describe('dead position: proofs only', () => {
  it('a locked pawn wall with separated kings is a proven dead position', () => {
    expect(new Match(LOCKED_WALL_FEN).result).toEqual({ winner: null, reason: 'dead-position' });
  });

  it('a wall a king can get round is not proven, so play continues', () => {
    expect(new Match(OPEN_WALL_FEN).result).toBeNull();
  });

  it('any piece besides kings and pawns: not covered by the proof', () => {
    expect(new Match('k7/8/1p1p1p1p/pPpPpPpP/P1P1P1P1/8/8/6NK w - - 0 1').result).toBeNull();
  });
});

describe('autosave', () => {
  it('round-trips moves, claims and resignation', () => {
    const m = new Match();
    playSan(m, ['e4']);
    m.claimDraw('b', { from: 'e7', to: 'e5' }); // invalid claim with a declared move
    playSan(m, ['Nf3']);
    m.resign('b');
    const saved = JSON.parse(JSON.stringify(saveGame(m)));
    const r = new Match();
    expect(restoreGame(r, saved)).toBe(true);
    expect(r.fen()).toBe(m.fen());
    expect(r.moves.map((x) => x.san)).toEqual(['e4', 'e5', 'Nf3']);
    expect(r.claims).toEqual(m.claims);
    expect(r.result).toEqual({ winner: 'w', reason: 'resignation' });
  });

  it('round-trips a valid intended-move claim', () => {
    const m = new Match();
    playSan(m, shuffle(7));
    m.claimDraw('b', { from: 'f6', to: 'g8' });
    const r = new Match();
    expect(restoreGame(r, JSON.parse(JSON.stringify(saveGame(m))))).toBe(true);
    expect(r.result?.reason).toBe('threefold-claim');
    expect(r.moves).toHaveLength(8);
  });

  it('rejects a corrupted save', () => {
    const r = new Match();
    expect(restoreGame(r, { version: 1, startFen: START_FEN, moves: [{ from: 'e2', to: 'e5' }], claims: [] })).toBe(false);
    expect(r.fen()).toBe(START_FEN);
  });
});

import { Chess, type Move } from 'chess.js';
import type {
  Claim, ClaimKind, Color, CommittedMove, DrawOffer, GameResult, MoveIntent, PlayOutcome, SavedGame, Square,
} from './types';
import { isLockedPawnDeadPosition } from './deadPosition';

/** FIDE 9.3: 50 moves by each player = 100 half-moves; 9.6.2: 75 moves each = 150. */
export const FIFTY_MOVE_PLIES = 100;
export const SEVENTY_FIVE_MOVE_PLIES = 150;

const halfmoveClock = (fen: string) => Number(fen.split(' ')[4]);

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/** FIDE position identity: placement, side to move, castling rights, en passant (chess.js only writes a capturable e.p. square). */
export function positionKey(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ');
}

/**
 * The match is the single source of truth. It wraps chess.js for move legality and owns
 * results, offers and position counts. It never calls chess.js isDraw()/isGameOver(),
 * because those end the game on threefold repetition and the 50-move rule, which FIDE
 * makes claimable rather than automatic.
 */
export class Match {
  private chess: Chess;
  private _gameId = 0;
  private _result: GameResult | null = null;
  private _drawOffer: DrawOffer | null = null;
  private _positionCounts = new Map<string, number>();
  private _moves: CommittedMove[] = [];
  private _startFen: string;
  private _claims: Claim[] = [];
  private _ending: SavedGame['ending'];

  constructor(fen: string = START_FEN) {
    this._startFen = fen;
    this.chess = new Chess(fen);
    this.reset(fen);
  }

  reset(fen: string = this._startFen): void {
    this._startFen = fen;
    this.chess = new Chess(fen);
    this._gameId += 1;
    this._result = null;
    this._drawOffer = null;
    this._moves = [];
    this._claims = [];
    this._ending = undefined;
    this._positionCounts = new Map([[positionKey(this.chess.fen()), 1]]);
    // A position loaded from FEN may already be over (used by tests and fixtures).
    this._result = this.evaluate(null);
  }

  get gameId(): number { return this._gameId; }
  get result(): GameResult | null { return this._result; }
  get drawOffer(): DrawOffer | null { return this._drawOffer; }
  get moves(): readonly CommittedMove[] { return this._moves; }
  get ply(): number { return this._moves.length; }
  get claims(): readonly Claim[] { return this._claims; }
  get ending(): SavedGame['ending'] { return this._ending; }
  get startFen(): string { return this._startFen; }
  halfmoveClock(): number { return halfmoveClock(this.chess.fen()); }

  fen(): string { return this.chess.fen(); }
  turn(): Color { return this.chess.turn(); }
  inCheck(): boolean { return this.chess.isCheck(); }
  board() { return this.chess.board(); }
  positionCount(fen = this.chess.fen()): number { return this._positionCounts.get(positionKey(fen)) ?? 0; }

  /** Square of the king of `color`. */
  kingSquare(color: Color): Square | null {
    for (const row of this.chess.board()) for (const p of row) if (p && p.type === 'k' && p.color === color) return p.square;
    return null;
  }

  legalMovesFrom(square: Square): Move[] {
    if (this._result) return [];
    return this.chess.moves({ square, verbose: true });
  }

  /**
   * Plays a move once. `expectedPly` must equal the current ply count, so a duplicated
   * tap or a stale UI event cannot play twice. Illegal intents leave everything unchanged.
   */
  play(intent: MoveIntent, expectedPly: number): PlayOutcome {
    if (this._result) return { ok: false, reason: 'game-over' };
    if (expectedPly !== this._moves.length) return { ok: false, reason: 'stale-ply' };
    const candidates = this.chess.moves({ square: intent.from, verbose: true }).filter((m) => m.to === intent.to);
    if (candidates.length === 0) return { ok: false, reason: 'illegal' };
    if (candidates.some((m) => m.isPromotion()) && !intent.promotion) return { ok: false, reason: 'promotion-required' };

    const beforeFen = this.chess.fen();
    let mv: Move;
    try {
      mv = this.chess.move({ from: intent.from, to: intent.to, promotion: intent.promotion });
    } catch {
      return { ok: false, reason: 'illegal' };
    }
    const afterFen = this.chess.fen();
    const key = positionKey(afterFen);
    this._positionCounts.set(key, (this._positionCounts.get(key) ?? 0) + 1);

    // Any move by the side that did not make the offer declines it (FIDE 9.1).
    if (this._drawOffer && this._drawOffer.by !== mv.color) this._drawOffer = null;

    this._result = this.evaluate(mv.color);
    const committed: CommittedMove = {
      gameId: this._gameId,
      ply: this._moves.length + 1,
      from: mv.from,
      to: mv.to,
      color: mv.color,
      piece: mv.piece,
      captured: mv.captured,
      promotion: mv.promotion,
      san: mv.san,
      flags: mv.flags,
      captureSquare: mv.captured ? (mv.isEnPassant() ? ((mv.to[0] + mv.from[1]) as Square) : mv.to) : undefined,
      rook: castleRook(mv),
      beforeFen,
      afterFen,
      result: this._result,
    };
    this._moves.push(committed);
    return { ok: true, move: committed };
  }

  /**
   * Result checks, strongest first. Only proofs end a game automatically:
   * checkmate (5.1.1) takes precedence over everything, including the 75-move rule (9.6.2).
   */
  private evaluate(lastMover: Color | null): GameResult | null {
    if (this.chess.isCheckmate()) return { winner: lastMover ?? (this.chess.turn() === 'w' ? 'b' : 'w'), reason: 'checkmate' };
    if (this.chess.isStalemate()) return { winner: null, reason: 'stalemate' };
    if (this.chess.isInsufficientMaterial()) return { winner: null, reason: 'insufficient-material' };
    if (isLockedPawnDeadPosition(this.chess)) return { winner: null, reason: 'dead-position' };
    if (this.positionCount() >= 5) return { winner: null, reason: 'fivefold-repetition' };
    if (this.halfmoveClock() >= SEVENTY_FIVE_MOVE_PLIES) return { winner: null, reason: 'seventy-five-move' };
    return null;
  }

  /** Claim the side to move could make right now, without a move (threefold preferred). */
  claimableNow(): ClaimKind | null {
    if (this._result) return null;
    if (this.positionCount() >= 3) return 'threefold';
    if (this.halfmoveClock() >= FIFTY_MOVE_PLIES) return 'fifty-move';
    return null;
  }

  /**
   * Claim that the side to move could make by declaring `intent` (FIDE 9.2.1.1, 9.3.1).
   * Evaluated on a copy of the game; the live game is never touched. A move that gives
   * checkmate or ends the game by itself is not a claim.
   */
  claimForMove(intent: MoveIntent): ClaimKind | null {
    if (this._result) return null;
    const copy = new Chess(this.chess.fen());
    try {
      copy.move({ from: intent.from, to: intent.to, promotion: intent.promotion });
    } catch {
      return null;
    }
    if (copy.isCheckmate() || copy.isStalemate() || copy.isInsufficientMaterial()) return null;
    const after = copy.fen();
    if (this.positionCount(after) + 1 >= 3) return 'threefold';
    if (halfmoveClock(after) >= FIFTY_MOVE_PLIES) return 'fifty-move';
    return null;
  }

  /**
   * Records a draw claim by `by` (who must have the move), optionally with a declared move.
   * Valid: the declared move (if any) is played and the game is drawn.
   * Invalid: the claim is still recorded; a declared move must then be played (9.5.1) and the game continues.
   */
  claimDraw(by: Color, intent?: MoveIntent): { claim: Claim; outcome?: PlayOutcome } | null {
    if (this._result || by !== this.chess.turn()) return null;
    const ply = this._moves.length;
    let kind: ClaimKind | null;
    let declared: Claim['declaredMove'];
    if (intent) {
      kind = this.claimForMove(intent);
      const probe = new Chess(this.chess.fen());
      try {
        const m = probe.move({ from: intent.from, to: intent.to, promotion: intent.promotion });
        declared = { from: m.from, to: m.to, promotion: intent.promotion, san: m.san };
      } catch {
        return null; // an illegal declared move is not a claim
      }
    } else {
      kind = this.claimableNow();
    }
    const claim: Claim = { ply, by, kind, declaredMove: declared, valid: kind !== null };
    this._claims.push(claim);
    let outcome: PlayOutcome | undefined;
    if (intent) {
      outcome = this.play(intent, ply);
      if (!outcome.ok) return { claim, outcome };
    }
    if (claim.valid && !this._result) {
      this._result = { winner: null, reason: kind === 'threefold' ? 'threefold-claim' : 'fifty-move-claim' };
      this._drawOffer = null;
      if (outcome?.ok) outcome.move.result = this._result;
    }
    return { claim, outcome };
  }

  resign(color: Color): boolean {
    if (this._result) return false;
    this._result = { winner: color === 'w' ? 'b' : 'w', reason: 'resignation' };
    this._ending = { kind: 'resignation', by: color };
    this._drawOffer = null;
    return true;
  }

  offerDraw(by: Color): boolean {
    if (this._result || this._drawOffer) return false;
    this._drawOffer = { by, ply: this._moves.length };
    return true;
  }

  /** Only the opponent of the player who offered may accept or decline. */
  acceptDraw(by: Color): boolean {
    if (this._result || !this._drawOffer || this._drawOffer.by === by) return false;
    this._result = { winner: null, reason: 'draw-agreement' };
    this._ending = { kind: 'draw-agreement' };
    this._drawOffer = null;
    return true;
  }

  declineDraw(by: Color): boolean {
    if (!this._drawOffer || this._drawOffer.by === by) return false;
    this._drawOffer = null;
    return true;
  }
}

/** Serialises the game as moves, claims and non-move endings (for autosave). */
export function saveGame(m: Match): SavedGame {
  return {
    version: 1,
    startFen: m.startFen,
    moves: m.moves.map((x) => ({ from: x.from, to: x.to, promotion: x.promotion as MoveIntent['promotion'] })),
    claims: [...m.claims],
    ending: m.ending,
  };
}

/** Rebuilds a match by replaying a saved game through the rules. Returns null if anything fails to replay. */
export function restoreGame(m: Match, saved: SavedGame): boolean {
  if (saved?.version !== 1 || !Array.isArray(saved.moves)) return false;
  try {
    m.reset(saved.startFen);
  } catch {
    return false;
  }
  const claimsByPly = new Map<number, Claim[]>();
  for (const c of saved.claims ?? []) claimsByPly.set(c.ply, [...(claimsByPly.get(c.ply) ?? []), c]);
  let next = 0; // index of the next saved move to replay
  for (let ply = 0; ply <= saved.moves.length; ply++) {
    let consumed = false;
    for (const claim of claimsByPly.get(ply) ?? []) {
      const d = claim.declaredMove;
      if (d && consumed) continue;
      const r = m.claimDraw(claim.by, d ? { from: d.from, to: d.to, promotion: d.promotion } : undefined);
      if (!r || (r.outcome && !r.outcome.ok)) { m.reset(); return false; }
      if (d) { consumed = true; next++; }
    }
    if (consumed) continue;
    const intent = saved.moves[next];
    if (!intent) break;
    if (!m.play(intent, m.ply).ok) { m.reset(); return false; }
    next++;
  }
  if (saved.ending?.kind === 'resignation') m.resign(saved.ending.by);
  if (saved.ending?.kind === 'draw-agreement') { const t = m.turn(); m.offerDraw(t); m.acceptDraw(t === 'w' ? 'b' : 'w'); }
  return true;
}

function castleRook(mv: Move): { from: Square; to: Square } | undefined {
  const rank = mv.from[1];
  if (mv.isKingsideCastle()) return { from: `h${rank}` as Square, to: `f${rank}` as Square };
  if (mv.isQueensideCastle()) return { from: `a${rank}` as Square, to: `d${rank}` as Square };
  return undefined;
}

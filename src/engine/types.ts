import type { Color, PieceSymbol, Square } from 'chess.js';

export type { Color, PieceSymbol, Square };

export type PromotionPiece = 'q' | 'r' | 'b' | 'n';

export interface MoveIntent {
  from: Square;
  to: Square;
  promotion?: PromotionPiece;
}

export type ResultReason =
  | 'checkmate'
  | 'stalemate'
  | 'insufficient-material'
  | 'resignation'
  | 'draw-agreement'
  | 'threefold-claim'
  | 'fifty-move-claim'
  | 'fivefold-repetition'
  | 'seventy-five-move'
  | 'dead-position';

export type ClaimKind = 'threefold' | 'fifty-move';

/** A draw claim, kept apart from the played moves (FIDE 9.2, 9.3, 9.5). */
export interface Claim {
  /** Number of plies already played when the claim was made. */
  ply: number;
  by: Color;
  kind: ClaimKind | null;
  /** The move written down and declared with the claim, if any. */
  declaredMove?: { from: Square; to: Square; promotion?: PromotionPiece; san: string };
  valid: boolean;
}

export interface SavedGame {
  version: 1;
  startFen: string;
  moves: MoveIntent[];
  claims: Claim[];
  /** Results not produced by a move: resignation or agreement. */
  ending?: { kind: 'resignation'; by: Color } | { kind: 'draw-agreement' };
}

export interface GameResult {
  /** null means a draw */
  winner: Color | null;
  reason: ResultReason;
}

/** A move accepted by the engine, with the authoritative positions around it. */
export interface CommittedMove {
  gameId: number;
  ply: number; // 1-based ply number of this move
  from: Square;
  to: Square;
  color: Color;
  piece: PieceSymbol;
  captured?: PieceSymbol;
  promotion?: PieceSymbol;
  san: string;
  flags: string;
  /** Square of the captured piece; differs from `to` for en passant. */
  captureSquare?: Square;
  /** Rook move for castling. */
  rook?: { from: Square; to: Square };
  beforeFen: string;
  afterFen: string;
  result: GameResult | null;
}

export type PlayOutcome =
  | { ok: true; move: CommittedMove }
  | { ok: false; reason: 'game-over' | 'stale-ply' | 'illegal' | 'promotion-required' };

export interface DrawOffer {
  by: Color;
  ply: number;
}

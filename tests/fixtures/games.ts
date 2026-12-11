/** Sample game A: captures by all six piece types, both castlings, en passant, checkmate. */
export const SAMPLE_A = 'e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6 Nf3 Bf5 Bc4 e6 O-O Nc6 Bd2 O-O-O Nb5 Qb6 a4 a6 a5 Qa7 Nxa7+ Nxa7 c3 b5 axb6 cxb6 Bxe6+ fxe6 Rxa6 Kb7 Qb3 Kxa6 Qd5 Rd6 Ra1#'.split(' ');
export const SAMPLE_A_FINAL_FEN = '5b1r/n5pp/kp1rpn2/3Q1b2/3P4/2P2N2/1P1B1PPP/R5K1 b - - 3 19';

/** Sample game B: capture-promotion to a knight with check, then White resigns. */
export const SAMPLE_B = 'd4 d5 c4 e5 dxe5 d4 e3 Bb4+ Bd2 dxe3 Bxb4 exf2+ Ke2 fxg1=N+ Ke1 Qh4+ Kd2 Nc6 Bc3 Bg4'.split(' ');

/** White pawn on a7 can capture b8 and promote. */
export const PROMOTION_FEN = '1n5k/P7/8/8/8/8/8/K7 w - - 0 1';

/** White queen h5 can capture f7 (with check); black queen d8 can capture d5. */
export const WHITE_QUEEN_CAPTURE = { fen: 'r1bqkbnr/pppp1ppp/2n5/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR w KQkq - 2 3', from: 'h5', to: 'f7', san: 'Qxf7+' };
export const BLACK_QUEEN_CAPTURE = { fen: 'rnbqkbnr/ppp1pppp/8/3P4/8/8/PPPP1PPP/RNBQKBNR b KQkq - 0 2', from: 'd8', to: 'd5', san: 'Qxd5' };

/** Knight shuffle: after these 8 plies the start position has appeared 3 times; after 16, 5 times. */
export const SHUFFLE = ['Nf3', 'Nf6', 'Ng1', 'Ng8'];
export const FIFTY_FEN = '8/8/8/8/8/5k2/8/R3K3 w - - 99 80';
export const SEVENTY_FIVE_FEN = '7k/8/6K1/8/8/8/8/R7 w - - 149 120';
export const LOCKED_WALL_FEN = 'k7/8/1p1p1p1p/pPpPpPpP/P1P1P1P1/8/8/7K w - - 0 1';
/** Same wall with the black b6 pawn removed: the white king can walk round, so it is NOT proven dead. */
export const OPEN_WALL_FEN = 'k7/8/3p1p1p/pPpPpPpP/P1P1P1P1/8/8/7K w - - 0 1';

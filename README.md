# Wizard Chess

Local two-player chess (same screen, mouse or touch) with the wizard miniature sprites.
Phase 0 (project and assets) and Phase 1 (playable match) of the plan.

## Run

Requires Node.js 20 or newer.

```
npm install
npm run dev          # http://localhost:5173  (asset check page: /assets.html)
npm run build        # type-check + production build in dist/
```

## Tests

```
npm test                                  # rules and projection unit tests (Vitest)
npx playwright install chromium           # once
npm run test:e2e                          # UI tests: desktop 1440x900 and phone 360x740 (touch)
```

Set `PW_CHANNEL=chrome` to run the UI tests with an installed Google Chrome instead.

## Layout

| Path | What it is |
| --- | --- |
| `src/engine/match.ts` | Source of truth. Wraps chess.js; owns results, draw offers, position counts. Never uses chess.js `isDraw()`/`isGameOver()` (they end the game on threefold/50-move, which FIDE makes claimable). |
| `src/engine/deadPosition.ts` | Proof-based dead-position test (kings and locked pawns only). Anything it cannot prove is "not proven", never a draw. |
| `src/board/projection.ts` | Camera, homography, and the only pointer hit-test (screen point to square). Tilt 20° on wide screens, 16° under 600 px, pedestal 0.45 of a square, standing 0.37 of a square in front of the centre: every figure stays inside its own square (at most about 1% of a figure crosses a line), so a tap anywhere on a piece selects it. Try other values with `?tilt=24&ntilt=20&scale=0.5&foot=0.4` in the address bar. |
| `src/board/boardView.ts` | Layers: board texture, highlights/shadows/labels (same perspective transform), sprites in screen space. Plain slide animation; `sync()` redraws from the engine. |
| `src/app.ts` | Input flow: select, validate, animate, sync. Taps during a move skip it. |
| `src/anim/timeline.ts` | Frame-driven timeline: play, skip (every track jumps to its end), cancel (no further updates). |
| `src/anim/director.ts` | Runs one move animation at a time, tagged with gameId and ply; the board is always redrawn from the engine afterwards. |
| `src/anim/plans.ts` | Move plans. Movement per piece (pawn hops, knight gathers, rears and springs in a high arc pitching along its flight with faint afterimages, lands front-first with a bounce and turns to face its travel, bishop hovers, rook slides heavily with dust, queen sweeps with a crystal trail, king lifts and sets down). One capture finisher per piece (see below), castling, promotion flash with sprite swap, check ring, checkmate glow and frame wash. Reduced motion: no travel, a still emblem per finisher for 400 ms. |
| `src/anim/fxLayer.ts` | Effects canvas above the pieces (pointer-events: none); cleared after every move. Particles, sprite fragments (polygon clips of the real sprite), pixel sampling, and shapes drawn on the board plane (ring, square, crown, frame wash). |
| `src/audio/sfx.ts` | Synthesized sound effects (Web Audio, no files), including horse sounds (a whinny with a trill and snort, hoof clops on take-off and landing), an elephant trumpet for rook moves, a temple bell for bishop moves and a harp sweep for queen moves. Starts on the first press; Sound toggle stored in localStorage. |
| `src/ui/panel.ts` | Turn status, 2D board, gear Menu (game controls and settings), promotion chooser, result and confirm dialogs. |
| `art/sprites-src/` | The 12 original sprites (unchanged). |
| `tools/export-sprites.mjs` | Trims sprites, writes `public/game/pieces/*@hi.webp`, `*@lo.webp` and `manifest.json` (anchor per piece). |
| `tools/board/generate_board.py` | Generates the board texture (Python 3 + numpy + Pillow): `python tools/board/generate_board.py public/game/board`. |
| `tests/` | Unit tests, UI tests, fixtures (sample games A and B). |

## Capture finishers

Visual only: the engine has already accepted the move, and the board is redrawn from the engine afterwards (also after a skip, New Game, Flip or resize).

| Piece | Finisher (normal speed) |
| --- | --- |
| Pawn | Winds up and lunges; cuts the target twice in an X (hit-stop, flash, board shake on each cut); the target falls apart in two halves (about 1.1 s). |
| Knight | Rears up, high leap with afterimages, stomps down: floor cracks, three shockwave rings, heavy shake, the target shatters; rears in triumph (about 1.4 s). |
| Bishop | Glides into range and levitates; light gathers in the hands while the target is lifted, writhing; a beam strikes; the target bursts into its own pixels inside a pillar of light (about 1.5 to 1.8 s). |
| Rook | Awakens (ground rumble, windows kindle, dust sifts, the target trembles), braces, charges with afterimages and a dust plume, rams with a hit-stop flash; the target is flung high, tumbling, and crashes down in blocks; the rook rolls onto the square and blazes (about 2.7 s). |
| Queen | Sweep with crystal trail, staff pulse, ring burst with a shake; the target spins up and dissolves into sparkles (about 1 s). |
| King | Rises as his crown blazes; a golden crown seal descends and crushes the target flat; gold cracks, crown shockwaves, rising gold dust; the king strides in (about 1.4 s). |

Selection: the selected figure answers with its own short gesture (pawn salute, knight rearing, bishop glow, rook squash, queen sway, king drawing himself up), then hovers with a soft glow while a ring pulses on its square; its hover height carries smoothly into the move. No other figure moves while idle. Normal moves have wind-up and follow-through per piece (pawns keep the simple hop). Reduced motion turns this off.

2D board (`src/ui/miniBoard.ts`): a flat diagram beside the 3D board shows the position with the last move marked, check, and captured pieces with the material balance. The arrows step back through the game's moves to see what changed; this never changes the game, and any new move returns it to the live position. It turns with Flip. Moves can also be played on it: tap a piece, then a marked square; the 3D board selects and animates the same move. While reviewing an earlier move, a tap returns to the live game.

Menu: the gear button in the top bar opens a popover with the game controls (New game, Flip board, Offer draw, Claim draw, Resign) and the settings. It closes on a choice, a press outside it, or Escape; a green dot on the gear means a draw can be claimed.

Settings: Motion (full/reduced, follows the system setting until changed), Speed (normal/fast = 0.6 of the time), Sound (on/off). En passant strikes the pawn on its real square. A capture that promotes plays the pawn finisher, then the promotion flash. Effect anchors (bishop hands, rook window, king crown, pawn spear tip, queen crystal) are in `tools/export-sprites.mjs`.

## FIDE ending rules

| Rule | Behaviour |
| --- | --- |
| Checkmate, stalemate, insufficient material | Automatic |
| Threefold repetition (9.2) | Claim only: **Claim draw** button for the player to move, or **Play and claim draw** when the chosen move would repeat the position a third time (a scales badge marks such squares). Validated on a copy; claims are stored apart from the moves. |
| 50-move rule (9.3) | Claim only, same two ways |
| Fivefold repetition, 75-move rule (9.6) | Automatic; checkmate on the 75th move wins instead |
| Dead position | Automatic only when proven (insufficient material, or the locked-pawn proof) |
| Autosave | The game (moves, claims, resignation or agreement) is saved in the browser and replayed on reload |

Not covered: dead positions outside both proofs (they continue; players can agree, claim, or reach fivefold/75 moves), clocks and timeout adjudication, and the 9.5 time penalty for an incorrect claim (only meaningful with clocks; the UI only offers valid claims).

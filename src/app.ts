import type { Move, Square } from 'chess.js';
import { Match, START_FEN, restoreGame, saveGame } from './engine/match';
import type { SavedGame } from './engine/types';
import type { CommittedMove } from './engine/types';
import { BoardView, type PieceOnSquare } from './board/boardView';
import { DEFAULT_CAMERA, type CameraOptions } from './board/projection';
import { type SpriteManifest, maxAnchorHeightRatio, preload } from './board/sprites';
import { Panel } from './ui/panel';
import { AnimationDirector } from './anim/director';
import { Sfx } from './audio/sfx';

const DRAG_THRESHOLD = 6;

interface DragState { from: Square; pointerId: number; x: number; y: number; active: boolean; wasSelected: boolean }

/**
 * Controller: turns pointer input into move intents and drives the flow
 * select -> validate (Match) -> animate (BoardView) -> sync to the engine position.
 */
export class App {
  readonly match = new Match();
  readonly view: BoardView;
  readonly panel: Panel;
  readonly director: AnimationDirector;
  readonly sfx = new Sfx();
  private selected: Square | null = null;
  private targets: Move[] = [];
  private drag: DragState | null = null;
  private choosing = false;
  /** Follows the system setting until the player toggles it. */
  private reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor(root: HTMLElement, manifest: SpriteManifest, camera: Partial<CameraOptions> = {}) {
    const boardHost = root.querySelector<HTMLElement>('#board')!;
    const cam: CameraOptions = { ...DEFAULT_CAMERA, maxAnchorHeightRatio: maxAnchorHeightRatio(manifest), ...camera };
    this.view = new BoardView(boardHost, manifest, cam);
    this.director = new AnimationDirector(this.view, this.sfx);
    try { this.director.speed = localStorage.getItem(App.SPEED_KEY) === 'fast' ? 0.6 : 1; } catch { /* storage blocked */ }
    this.panel = new Panel(root.querySelector('#status')!, root.querySelector('#panel')!, root.querySelector('#overlay')!, {
      newGame: () => this.newGame(),
      flip: () => this.flip(),
      resign: (c) => { if (this.match.resign(c)) this.afterResult(); },
      claimDraw: () => { if (this.match.claimDraw(this.match.turn())) this.afterResult(); },
      offerDraw: () => { this.match.offerDraw(this.match.turn()); this.syncAll(); },
      acceptDraw: () => { const by = this.match.drawOffer?.by === 'w' ? 'b' : 'w'; if (this.match.acceptDraw(by)) this.afterResult(); },
      toggleMotion: () => { this.reducedMotion = !this.reducedMotion; this.view.host.dataset.motion = this.reducedMotion ? 'reduced' : 'full'; return this.reducedMotion; },
      toggleSpeed: () => {
        this.director.speed = this.director.speed === 1 ? 0.6 : 1;
        try { localStorage.setItem(App.SPEED_KEY, this.director.speed === 1 ? 'normal' : 'fast'); } catch { /* storage blocked */ }
        return this.director.speed !== 1;
      },
      toggleSound: () => { this.sfx.unlock(); this.sfx.setEnabled(!this.sfx.enabled); return this.sfx.enabled; },
      declineDraw: () => { const by = this.match.drawOffer?.by === 'w' ? 'b' : 'w'; this.match.declineDraw(by); this.syncAll(); },
    });

    const wide = window.matchMedia('(min-width: 900px) and (min-aspect-ratio: 1/1)');
    const setFit = () => { boardHost.dataset.fit = wide.matches ? 'box' : 'width'; };
    setFit();
    wide.addEventListener('change', () => { setFit(); this.view.relayout(); this.syncAll(); });
    window.addEventListener('pointerdown', () => this.sfx.unlock(), { capture: true });
    boardHost.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    this.panel.mini.onSquare = (sq) => this.onMiniSquare(sq as Square);
    boardHost.addEventListener('pointermove', (e) => this.onPointerMove(e));
    boardHost.addEventListener('pointerup', (e) => this.onPointerUp(e));
    boardHost.addEventListener('pointercancel', () => this.cancelDrag());
    window.addEventListener('keydown', (e) => {
      if ((e.key === ' ' || e.key === 'Escape') && this.director.animating) { e.preventDefault(); this.director.skip(); }
      else if (e.key === 'Escape' && !this.panel.dialogOpen) this.clearSelection();
    });
    new ResizeObserver(() => { this.view.relayout(); this.syncAll(); }).observe(boardHost);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.syncAll(); });

    this.panel.setMotionLabel(this.reducedMotion);
    this.view.host.dataset.motion = this.reducedMotion ? 'reduced' : 'full';

    this.panel.setSpeedLabel(this.director.speed !== 1);
    this.panel.setSoundLabel(this.sfx.enabled);
    this.restore();
    this.view.relayout();
    void preload(manifest, this.view.density);
    this.syncAll();
    this.exposeTestHooks();
  }

  private position(): PieceOnSquare[] {
    const out: PieceOnSquare[] = [];
    for (const row of this.match.board()) for (const p of row) if (p) out.push({ square: p.square, color: p.color, type: p.type });
    return out;
  }

  /** Redraws everything from the engine. Cancels any running animation. */
  syncAll(): void {
    this.director.cancel();
    // Knights face the way they last moved: rebuild facing from the engine's move list.
    this.view.resetFacing();
    for (const m of this.match.moves) this.view.noteMove(m);
    this.view.sync(this.position());
    const last = this.match.moves.at(-1);
    this.view.setHighlights({
      lastMove: last ? { from: last.from, to: last.to } : null,
      check: this.match.inCheck() ? this.match.kingSquare(this.match.turn()) : null,
      selected: this.selected,
      quietTargets: this.targets.filter((m) => !m.captured).map((m) => m.to),
      captureTargets: this.targets.filter((m) => m.captured).map((m) => m.to),
      claimTargets: this.claimTargets(),
    });
    this.syncMiniMarks();
    this.panel.update({
      turn: this.match.turn(), inCheck: this.match.inCheck(), result: this.match.result,
      moves: this.match.moves, offerBy: this.match.drawOffer?.by ?? null, claimable: this.match.claimableNow(), startFen: this.match.startFen,
    });
    document.body.dataset.turn = this.match.turn();
    this.save();
  }

  private select(sq: Square | null): void {
    if (sq && sq !== this.selected) this.sfx.play('select');
    this.selected = sq;
    this.targets = sq ? this.match.legalMovesFrom(sq) : [];
    this.syncHighlightsOnly();
  }

  private clearSelection(): void { if (this.selected) this.select(null); }

  private syncHighlightsOnly(): void {
    const last = this.match.moves.at(-1);
    this.syncMiniMarks();
    this.view.setHighlights({
      lastMove: last ? { from: last.from, to: last.to } : null,
      check: this.match.inCheck() ? this.match.kingSquare(this.match.turn()) : null,
      selected: this.selected,
      quietTargets: this.targets.filter((m) => !m.captured).map((m) => m.to),
      captureTargets: this.targets.filter((m) => m.captured).map((m) => m.to),
      claimTargets: this.claimTargets(),
    });
  }

  private syncMiniMarks(): void {
    this.panel.mini.setMarks(this.selected, this.targets.filter((m) => !m.captured).map((m) => m.to), this.targets.filter((m) => m.captured).map((m) => m.to));
  }

  /** Targets whose move would let the mover claim a draw: they get a small scales badge. */
  private claimTargets(): Square[] {
    return [...new Set(this.targets.filter((m) => this.match.claimForMove({ from: m.from, to: m.to, promotion: m.promotion as 'q' | undefined })).map((m) => m.to))];
  }

  private isTarget(sq: Square): boolean { return this.targets.some((m) => m.to === sq); }

  /** A tap on the 2D board: select, move or deselect exactly as a tap on the 3D board does. */
  private onMiniSquare(sq: Square): void {
    if (this.panel.dialogOpen || this.choosing) return;
    if (this.director.animating) { this.director.skip(); return; }
    if (this.match.result) return;
    if (this.selected && this.isTarget(sq)) { void this.tryMove(this.selected, sq, false); return; }
    const piece = this.match.board().flat().find((p) => p?.square === sq);
    if (piece && piece.color === this.match.turn()) { this.select(this.selected === sq ? null : sq); return; }
    this.clearSelection();
  }

  private onPointerDown(e: PointerEvent): void {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (this.panel.dialogOpen || this.choosing) return;
    if (this.director.animating) { this.director.skip(); return; } // a tap during a move skips it, never selects
    if (this.match.result) return;
    const sq = this.view.squareAt(e.clientX, e.clientY);
    if (!sq) { this.clearSelection(); return; }
    if (this.selected && this.isTarget(sq)) { void this.tryMove(this.selected, sq, false); return; }
    const piece = this.match.board().flat().find((p) => p?.square === sq);
    if (piece && piece.color === this.match.turn()) {
      const wasSelected = this.selected === sq;
      this.select(sq);
      this.drag = { from: sq, pointerId: e.pointerId, x: e.clientX, y: e.clientY, active: false, wasSelected };
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      return;
    }
    this.clearSelection();
  }

  private onPointerMove(e: PointerEvent): void {
    const d = this.drag;
    if (!d || d.pointerId !== e.pointerId) return;
    if (!d.active && Math.hypot(e.clientX - d.x, e.clientY - d.y) < DRAG_THRESHOLD) return;
    d.active = true;
    this.view.dragTo(d.from, e.clientX, e.clientY);
  }

  private onPointerUp(e: PointerEvent): void {
    const d = this.drag;
    if (!d || d.pointerId !== e.pointerId) return;
    this.drag = null;
    if (d.active) {
      const sq = this.view.squareAt(e.clientX, e.clientY);
      if (sq && sq !== d.from && this.isTarget(sq)) { void this.tryMove(d.from, sq, true); return; }
      this.view.endDrag(d.from);
    } else if (d.wasSelected) {
      this.clearSelection(); // second tap on the selected piece deselects it
    }
  }

  private cancelDrag(): void {
    if (this.drag?.active) this.view.endDrag(this.drag.from);
    this.drag = null;
  }

  private async tryMove(from: Square, to: Square, dragged: boolean): Promise<void> {
    const candidates = this.targets.filter((m) => m.from === from && m.to === to);
    if (candidates.length === 0) { if (dragged) this.view.endDrag(from); return; }
    let promotion: 'q' | 'r' | 'b' | 'n' | undefined;
    const ply = this.match.ply;
    const gameId = this.match.gameId;
    if (candidates[0].isPromotion()) {
      this.choosing = true;
      if (dragged) this.view.endDrag(from);
      const choice = await this.panel.choosePromotion(this.match.turn(), this.view.density);
      this.choosing = false;
      if (!choice || this.match.gameId !== gameId) return; // cancelled: board and selection unchanged
      promotion = choice;
      dragged = false;
    }
    let claimChoice: 'play' | 'claim' | null = 'play';
    const claimKind = this.match.claimForMove({ from, to, promotion });
    if (claimKind) {
      this.choosing = true;
      if (dragged) this.view.endDrag(from);
      const probe = candidates.find((m) => !promotion || m.promotion === promotion)!;
      claimChoice = await this.panel.chooseClaim(this.match.turn(), claimKind, probe.san);
      this.choosing = false;
      if (!claimChoice || this.match.gameId !== gameId || this.match.ply !== ply) return;
      dragged = false;
    }
    const outcome = claimChoice === 'claim'
      ? this.match.claimDraw(this.match.turn(), { from, to, promotion })?.outcome
      : this.match.play({ from, to, promotion }, ply);
    if (!outcome || !outcome.ok) { if (dragged) this.view.endDrag(from); return; }
    this.selected = null;
    this.targets = [];
    await this.animate(outcome.move, dragged);
  }

  private async animate(mv: CommittedMove, dragged: boolean): Promise<void> {
    if (!dragged) this.view.carryHover(mv.from);
    this.view.setHighlights({ lastMove: { from: mv.from, to: mv.to } });
    // The result is announced after the move (and any checkmate effect) has played.
    this.panel.update({ turn: this.match.turn(), inCheck: this.match.inCheck(), result: null, moves: this.match.moves, offerBy: this.match.drawOffer?.by ?? null, startFen: this.match.startFen });
    await this.director.play(mv, { reducedMotion: this.reducedMotion, dragged });
    // A new game, flip or resize during the animation already redrew the board from the engine.
    if (this.match.gameId !== mv.gameId || this.match.ply !== mv.ply) return;
    this.view.adopt(mv);
    this.syncAll();
    if (mv.result) this.panel.showResult(mv.result);
  }

  private afterResult(): void {
    this.selected = null;
    this.targets = [];
    this.syncAll();
    if (this.match.result) this.panel.showResult(this.match.result);
  }

  newGame(fen?: string): void {
    this.match.reset(fen ?? START_FEN); // New Game always means the standard start position
    this.selected = null;
    this.targets = [];
    this.drag = null;
    this.panel.closeDialog();
    this.choosing = false;
    this.syncAll();
    if (this.match.result) this.panel.showResult(this.match.result);
  }

  private static SAVE_KEY = 'wizardChess.game.v1';
  private static SPEED_KEY = 'wizardChess.speed';

  private save(): void {
    try { localStorage.setItem(App.SAVE_KEY, JSON.stringify(saveGame(this.match))); } catch { /* storage full or blocked: play on */ }
  }

  private restore(): void {
    try {
      const raw = localStorage.getItem(App.SAVE_KEY);
      if (raw && !restoreGame(this.match, JSON.parse(raw) as SavedGame)) localStorage.removeItem(App.SAVE_KEY);
    } catch { localStorage.removeItem(App.SAVE_KEY); }
  }

  flip(): void {
    this.view.setOrientation(this.view.orientation === 'w' ? 'b' : 'w');
    document.body.dataset.orientation = this.view.orientation;
    this.panel.mini.setOrientation(this.view.orientation);
    this.syncAll();
  }

  /** Read-only hooks for automated UI tests; they cannot change the game. */
  private exposeTestHooks(): void {
    (window as unknown as { __wizardChess: unknown }).__wizardChess = {
      fen: () => this.match.fen(),
      history: () => this.match.moves.map((m) => m.san),
      result: () => this.match.result,
      animating: () => this.director.animating,
      fxEmpty: () => this.view.fx.isEmpty,
      setTimeScale: (k: number) => { this.director.timeScale = k; },
      orientation: () => this.view.orientation,
      squareToClient: (sq: Square) => this.view.squareToClient(sq),
      squareAt: (x: number, y: number) => this.view.squareAt(x, y),
      loadFen: (fen: string) => this.newGame(fen),
      claims: () => this.match.claims,
      lastPlan: () => this.director.lastPlan,
      sfxLog: () => [...this.sfx.log],
      knightMirrored: (sq: Square) => this.view.isMirroredSquare(sq),
      spriteAt: (sq: Square) => this.view.entry(sq)?.el.dataset.piece ?? null,
    };
  }
}

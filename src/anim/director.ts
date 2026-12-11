import type { CommittedMove } from '../engine/types';
import type { BoardView } from '../board/boardView';
import { Timeline, browserClock, type TimelineEnd } from './timeline';
import { buildPlan } from './plans';
import type { Sfx } from '../audio/sfx';

/**
 * Runs at most one move animation at a time. Each run is tagged with the move's gameId and ply.
 * The engine has already accepted the move; whatever happens here (finish, skip, cancel), the
 * caller redraws from the engine afterwards, so a visual can never change the game.
 */
export class AnimationDirector {
  private current: { tl: Timeline; gameId: number; ply: number } | null = null;
  /** Test and settings hook: >1 slows animations, 0 makes them instant. */
  timeScale = 1;
  /** Player setting: 1 normal, 0.6 fast. */
  speed = 1;
  /** Label of the last plan built (e.g. 'capture-n+check'), for tests. */
  lastPlan = '';

  constructor(private view: BoardView, private sfx?: Sfx) {}

  get animating(): boolean { return this.current?.tl.state === 'running'; }
  get token(): { gameId: number; ply: number } | null { return this.current && { gameId: this.current.gameId, ply: this.current.ply }; }

  async play(mv: CommittedMove, opts: { reducedMotion: boolean; dragged: boolean }): Promise<TimelineEnd> {
    this.cancel();
    const tl = new Timeline(browserClock, this.timeScale * this.speed);
    this.lastPlan = buildPlan(tl, mv, {
      view: this.view, reducedMotion: opts.reducedMotion, dragged: opts.dragged, now: () => performance.now(),
      cue: (c) => { if (!tl.skipping) this.sfx?.play(c); },
    });
    tl.onFrame = () => this.view.fx.render(performance.now());
    const run = { tl, gameId: mv.gameId, ply: mv.ply };
    this.current = run;
    const end = await tl.play();
    if (this.current === run) { this.current = null; this.view.fx.clear(); }
    return end;
  }

  /** Every running track jumps to its end. */
  skip(): void { this.current?.tl.skip(); }

  /** Stops with no further visual updates and clears effects. */
  cancel(): void {
    const run = this.current;
    this.current = null;
    run?.tl.cancel();
    this.view.fx.clear();
  }
}

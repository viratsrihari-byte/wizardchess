/**
 * A small frame-driven timeline. Every visual change of a move is a track with a start time,
 * a duration and an update(progress) function, so the whole move can be:
 *  - played (driven by animation frames),
 *  - skipped (every track jumps to progress 1, in time order, then it resolves 'skipped'),
 *  - cancelled (stops with no further updates; the caller redraws from the engine).
 * It never touches game state.
 */
export interface Track {
  start: number;
  duration: number;
  update(t: number): void;
}

export interface Clock {
  now(): number;
  request(cb: (t: number) => void): number;
  cancel(id: number): void;
}

export const browserClock: Clock = {
  now: () => performance.now(),
  request: (cb) => requestAnimationFrame(cb),
  cancel: (id) => cancelAnimationFrame(id),
};

export type TimelineEnd = 'finished' | 'skipped' | 'cancelled';
export type TimelineState = 'idle' | 'running' | TimelineEnd;

export class Timeline {
  private tracks: { track: Track; done: boolean }[] = [];
  private frame = 0;
  private startedAt = 0;
  private resolve: ((e: TimelineEnd) => void) | null = null;
  private _state: TimelineState = 'idle';
  /** True while skip() is applying end states (sound cues check it so a skip stays silent). */
  skipping = false;
  /** Called every frame while running, after the tracks (used by the effects canvas). */
  onFrame: ((elapsed: number) => void) | null = null;

  constructor(private clock: Clock = browserClock, private timeScale = 1) {}

  get state(): TimelineState { return this._state; }

  add(track: Track): this {
    this.tracks.push({ track: { ...track, start: track.start * this.timeScale, duration: track.duration * this.timeScale }, done: false });
    return this;
  }

  get duration(): number {
    return this.tracks.reduce((m, { track }) => Math.max(m, track.start + track.duration), 0);
  }

  play(): Promise<TimelineEnd> {
    if (this._state !== 'idle') throw new Error(`timeline already ${this._state}`);
    this._state = 'running';
    this.startedAt = this.clock.now();
    const p = new Promise<TimelineEnd>((res) => { this.resolve = res; });
    this.tick(this.startedAt);
    return p;
  }

  private tick = (now: number): void => {
    if (this._state !== 'running') return;
    const elapsed = now - this.startedAt;
    for (const entry of this.tracks) {
      if (entry.done) continue;
      const { start, duration, update } = entry.track;
      if (elapsed < start) continue;
      const t = duration <= 0 ? 1 : Math.min(1, (elapsed - start) / duration);
      update(t);
      if (t >= 1) entry.done = true;
    }
    this.onFrame?.(elapsed);
    if (this.tracks.every((e) => e.done)) { this.end('finished'); return; }
    this.frame = this.clock.request(this.tick);
  };

  /** Jumps every unfinished track to its end state, in time order. */
  skip(): void {
    if (this._state !== 'running') return;
    this.clock.cancel(this.frame);
    const pending = this.tracks.filter((e) => !e.done)
      .sort((a, b) => (a.track.start + a.track.duration) - (b.track.start + b.track.duration));
    this.skipping = true;
    try { for (const e of pending) { e.track.update(1); e.done = true; } } finally { this.skipping = false; }
    this.end('skipped');
  }

  /** Stops without applying any further updates. */
  cancel(): void {
    if (this._state !== 'running') return;
    this.clock.cancel(this.frame);
    this.end('cancelled');
  }

  private end(e: TimelineEnd): void {
    this._state = e;
    const r = this.resolve;
    this.resolve = null;
    r?.(e);
  }
}

export const ease = {
  linear: (t: number) => t,
  inOutSine: (t: number) => -(Math.cos(Math.PI * t) - 1) / 2,
  outCubic: (t: number) => 1 - (1 - t) ** 3,
  inOutCubic: (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2),
  outBack: (t: number) => { const c = 1.4; return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2; },
};

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

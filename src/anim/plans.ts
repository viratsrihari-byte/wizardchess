import type { Color, PieceSymbol, Square } from 'chess.js';
import type { CommittedMove } from '../engine/types';
import type { BoardView, PieceEntry, Placement, Pose } from '../board/boardView';
import { SQUARE, applyH, type Pt } from '../board/projection';
import { spriteKey, spriteUrl, type SpriteInfo } from '../board/sprites';
import type { Cue } from '../audio/sfx';
import { FxLayer, withAlpha } from './fxLayer';
import { ease, lerp, type Timeline } from './timeline';

export interface PlanContext {
  view: BoardView;
  reducedMotion: boolean;
  dragged: boolean;
  now: () => number;
  /** Plays a sound cue (silent while a skip applies end states). */
  cue: (c: Cue) => void;
}

/** What a plan did, for tests and debugging: e.g. 'capture-n+promotion+check'. */
export type PlanLabel = string;

const lerpPt = (a: Pt, b: Pt, t: number): Pt => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) });
const distSquares = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y) / SQUARE;
const smooth = (t: number) => t * t * (3 - 2 * t);
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const DUST = '#b9a684';
const CHECK_RED = '#ff3b30';
const SIDE_FLASH: Record<Color, { color: string; glow: string }> = {
  w: { color: '#2f7dff', glow: '#cfe0ff' },
  b: { color: '#b23cff', glow: '#ecc8ff' },
};
const DEFAULT_FX = { color: '#ffd27a', glow: '#fff1c0' };

/** Adds an instant event at `time` (runs once; on skip it runs in time order). */
const at = (tl: Timeline, time: number, fn: () => void) => tl.add({ start: time, duration: 0, update: fn });
/** Keeps the timeline alive (for particles and fragments) until `until`. */
const hold = (tl: Timeline, until: number) => tl.add({ start: 0, duration: until, update: () => {} });

/** Effect colours and anchors of a sprite. */
function fxOf(view: BoardView, key: string): NonNullable<SpriteInfo['fx']> {
  return view.manifestData.pieces[key].fx ?? DEFAULT_FX;
}

/** Screen point of a trimmed-sprite point for a sprite drawn at placement `p`. */
function spritePoint(view: BoardView, key: string, p: Placement, pt: Pt, mirror: boolean, lift = 0): Pt {
  const info = view.manifestData.pieces[key];
  const x = mirror ? 2 * info.anchor.x - pt.x : pt.x;
  return { x: p.x + x * p.s, y: p.y + pt.y * p.s - lift };
}

/** Screen point at the middle of a figure's body. */
function bodyCentre(view: BoardView, key: string, p: Placement): Pt {
  const info = view.manifestData.pieces[key];
  return { x: p.x + info.anchor.x * p.s, y: p.y + info.anchor.y * 0.55 * p.s };
}

const toScreen = (view: BoardView, tex: Pt): Pt => applyH(view.layout.H, tex.x, tex.y);

function stopShort(a: Pt, b: Pt, short: number): Pt {
  const d = distSquares(a, b);
  return d <= short ? a : lerpPt(a, b, (d - short) / d);
}

/* ------------------------------------------------------------------------------------------ */
/* Movement styles                                                                             */
/* ------------------------------------------------------------------------------------------ */

interface Motion { dur: number; at(t: number): { tex: Pt; pose: Pose } }

interface MotionOpts { mFrom: boolean; mTo: boolean; dirSign: number; S: number; dur?: number }

/** The normal movement of each piece type between two texture points. */
export function motionFor(piece: PieceSymbol, a: Pt, b: Pt, o: MotionOpts): Motion {
  const d = distSquares(a, b);
  const { S } = o;
  const lean = o.dirSign;
  /** Wind-up then follow-through: leans back first, into the move, overshoots on arrival, settles. */
  const body = (t: number, back: number, fwd: number, over: number) =>
    lean * (t < 0.15 ? -back * Math.sin((Math.PI / 2) * (t / 0.15))
      : t < 0.8 ? lerp(-back, fwd, smooth((t - 0.15) / 0.65))
        : lerp(fwd, 0, smooth((t - 0.8) / 0.2)) + over * Math.sin(Math.PI * (t - 0.8) / 0.2));
  switch (piece) {
    case 'p': {
      // The original pawn step: one light hop per square.
      const hops = Math.max(1, Math.round(d));
      return {
        dur: o.dur ?? (d > 1.5 ? 380 : 300),
        at: (t) => {
          const hop = Math.abs(Math.sin(Math.PI * t * hops));
          return { tex: lerpPt(a, b, ease.inOutCubic(t)), pose: { lift: hop * 0.12 * S, mirror: o.mFrom, scaleY: 1 - 0.04 * (1 - hop) * Math.sin(Math.PI * t) } };
        },
      };
    }
    case 'n':
      return {
        dur: o.dur ?? 780,
        at: (t) => {
          // A horse's jump: gathers itself (0-0.14), rears (0.14-0.3), springs in a high arc with the
          // body pitching along the flight path (0.3-0.84), lands front-first and settles with a bounce.
          let mirror = o.mTo, scaleX = 1;
          if (o.mFrom !== o.mTo && t < 0.12) {
            const k = t / 0.12;
            mirror = k < 0.5 ? o.mFrom : o.mTo;
            scaleX = Math.max(0.05, Math.abs(Math.cos(Math.PI * k)));
          }
          if (t < 0.14) {
            const e = Math.sin((Math.PI / 2) * (t / 0.14));
            return { tex: a, pose: { mirror, scaleX: scaleX * (1 + 0.04 * e), scaleY: 1 - 0.07 * e, rotate: lean * 5 * e } };
          }
          if (t < 0.3) {
            const e = ease.outCubic((t - 0.14) / 0.16);
            return { tex: a, pose: { mirror, rotate: lerp(lean * 5, -lean * 22, e), scaleY: lerp(0.93, 1.05, e), scaleX: lerp(1.04, 0.98, e), lift: 0.1 * S * e } };
          }
          if (t < 0.84) {
            const k = (t - 0.3) / 0.54;
            const u = ease.inOutSine(k);
            const arc = Math.sin(Math.PI * k);
            return {
              tex: lerpPt(a, b, u),
              pose: { mirror, lift: 0.1 * S * (1 - k) + arc * 1.0 * S, shadowScale: 1 - 0.55 * arc, rotate: -lean * 22 * Math.cos(Math.PI * k), scaleY: lerp(1.05, 1, k) - 0.06 * arc, scaleX: lerp(0.98, 1, k) },
            };
          }
          const k = (t - 0.84) / 0.16;
          const bounce = Math.sin(Math.PI * 2 * k) * (1 - k);
          const squash = Math.sin(Math.PI * k);
          return { tex: b, pose: { mirror, rotate: lean * 22 * (1 - k) * (1 - k) - lean * 4 * squash, scaleX: 1 + 0.08 * squash * (1 - k), scaleY: 1 - 0.13 * squash * (1 - k), lift: Math.max(0, bounce) * 0.05 * S } };
        },
      };
    case 'b':
      return {
        dur: o.dur ?? Math.min(640, 380 + 50 * d),
        at: (t) => {
          // Levitates, drifts with a gentle sway, floats down.
          const h = smooth(Math.min(1, t / 0.25, (1 - t) / 0.25));
          return {
            tex: lerpPt(a, b, ease.inOutCubic(t)),
            pose: { lift: h * 0.22 * S + Math.sin(2 * Math.PI * t * 2) * 0.015 * S * h, shadowScale: 1 - 0.35 * h, rotate: 3 * Math.sin(2 * Math.PI * t) * h, filter: h > 0.01 ? `brightness(${(1 + 0.18 * h).toFixed(3)})` : '', mirror: o.mFrom },
          };
        },
      };
    case 'r':
      return {
        dur: o.dur ?? Math.min(620, 440 + 35 * d),
        at: (t) => {
          // Heavy: braces itself, grinds forward with a rumble, rocks to a stop.
          const brace = t < 0.18 ? Math.sin(Math.PI * t / 0.18) : 0;
          const stop = t > 0.82 ? Math.sin(Math.PI * (t - 0.82) / 0.18) : 0;
          const u = t < 0.12 ? 0 : ease.inOutCubic((t - 0.12) / 0.88);
          return { tex: lerpPt(a, b, u), pose: { rotate: body(t, 4, 2, 5), scaleX: 1 + 0.05 * (brace + stop), scaleY: 1 - 0.07 * (brace + stop), mirror: o.mFrom } };
        },
      };
    case 'q':
      return {
        dur: o.dur ?? Math.min(560, 320 + 45 * d),
        at: (t) => ({ tex: lerpPt(a, b, ease.inOutCubic(t)), pose: { lift: Math.sin(Math.PI * t) * 0.12 * S, rotate: body(t, 3, 7, 3), shadowScale: 1 - 0.2 * Math.sin(Math.PI * t), mirror: o.mFrom } }),
      };
    case 'k':
    default:
      return {
        dur: o.dur ?? 520,
        at: (t) => {
          // Rises tall, strides, sets down with weight.
          const l = t < 0.25 ? ease.outCubic(t / 0.25) : t > 0.8 ? 1 - ease.inOutCubic((t - 0.8) / 0.2) : 1;
          const u = t < 0.25 ? 0 : t > 0.8 ? 1 : ease.inOutCubic((t - 0.25) / 0.55);
          const land = t > 0.9 ? Math.sin(Math.PI * (t - 0.9) / 0.1) : 0;
          return { tex: lerpPt(a, b, u), pose: { lift: l * 0.12 * S, scaleY: 1 + 0.05 * l - 0.08 * land, scaleX: 1 + 0.05 * land, rotate: lean * 4 * Math.sin(Math.PI * u), shadowScale: 1 - 0.18 * l, mirror: o.mFrom } };
        },
      };
  }
}

interface Mover {
  e: PieceEntry; piece: PieceSymbol; a: Pt; b: Pt; d: number;
  mFrom: boolean; mTo: boolean; dirSign: number; S: number;
}

function moverFor(view: BoardView, e: PieceEntry, piece: PieceSymbol, from: Square, to: Square): Mover {
  const a = view.texCentre(from), b = view.texCentre(to);
  const mFrom = view.isMirroredSquare(from);
  const mTo = view.mirrorAfter(piece, from, to);
  const dx = toScreen(view, b).x - toScreen(view, a).x;
  const dirSign = Math.abs(dx) > 1 ? Math.sign(dx) : mTo ? -1 : 1;
  const S = view.placementAtTexture(e.key, lerpPt(a, b, 0.5)).squareWidth;
  return { e, piece, a, b, d: distSquares(a, b), mFrom, mTo, dirSign, S };
}

/**
 * Adds a piece's normal movement from `a` to `b` (texture px), with its trail or dust.
 * Returns the end time.
 */
function runMotion(tl: Timeline, ctx: PlanContext, m: Mover, a: Pt, b: Pt, start: number, opts: { dur?: number; sound?: boolean } = {}): number {
  const { view } = ctx;
  const mo = motionFor(m.piece, a, b, { mFrom: m.mFrom, mTo: m.mTo, dirSign: m.dirSign, S: m.S, dur: opts.dur });
  const fx = fxOf(view, m.e.key);
  const crystal = fx.crystal;
  const focus = fx.focus;
  let last: Pt | null = null;
  let landed = false, tookOff = false;
  const trail: { x: number; y: number; w: number; h: number }[] = [];
  if (opts.sound !== false) {
    if (m.piece === 'n') {
      // A short whinny as it rears, hooves on take-off and landing.
      at(tl, start + mo.dur * 0.14, () => ctx.cue('neigh-short'));
      at(tl, start + mo.dur * 0.29, () => ctx.cue('hoof'));
      at(tl, start + mo.dur * 0.84, () => ctx.cue('move-n'));
    } else at(tl, start, () => ctx.cue(`move-${m.piece}`));
  }
  tl.add({
    start, duration: mo.dur, update: (t) => {
      const { tex, pose } = mo.at(t);
      const p = view.pose(m.e, tex, { ...pose, zBias: 1 });
      const now = ctx.now();
      if (m.piece === 'n' && mo.dur > 0) {
        if (!tookOff && t >= 0.3) { tookOff = true; dustPuff(ctx, toScreen(view, a), m.S * 0.7, 6, now); }
        if (!landed && t >= 0.84) { landed = true; dustPuff(ctx, toScreen(view, b), m.S, 14, now); }
        // Faint afterimages while airborne.
        if (t > 0.32 && t < 0.84) {
          trail.unshift({ x: p.x, y: p.y, w: p.w, h: p.h });
          if (trail.length > 4) trail.pop();
          const img = m.e.el, mir = pose.mirror ?? false;
          view.fx.drawOver((g) => trail.slice(1).forEach((r, i) => FxLayer.ghost(g, img, r, mir, 0.18 - i * 0.05)));
        } else trail.length = 0;
      }
      if (t >= 1) return;
      if (m.piece === 'q' && crystal) {
        const c = spritePoint(view, m.e.key, p, crystal, pose.mirror ?? false);
        if (last) for (let i = 0; i < 3; i++) {
          const f = i / 3;
          view.fx.emit({ x: lerp(last.x, c.x, f), y: lerp(last.y, c.y, f), vx: rand(-10, 10), vy: rand(10, 35), gravity: 30, life: rand(320, 480), size: m.S * rand(0.035, 0.065), color: i % 2 ? fx.glow : fx.color }, now);
        }
        last = c;
      } else if (m.piece === 'b' && focus && Math.random() < 0.6) {
        const c = spritePoint(view, m.e.key, p, focus, pose.mirror ?? false);
        view.fx.emit({ x: c.x + rand(-3, 3), y: c.y + rand(-3, 3), vx: rand(-8, 8), vy: rand(-20, 0), gravity: -10, life: rand(280, 420), size: m.S * rand(0.025, 0.045), color: fx.color }, now);
      } else if (m.piece === 'r' && t > 0.05 && t < 0.95) {
        const g = toScreen(view, tex);
        view.fx.emit({ x: g.x + rand(-0.3, 0.3) * m.S, y: g.y + rand(-0.05, 0.05) * m.S, vx: rand(-15, 15), vy: rand(-18, -4), gravity: 0, life: rand(300, 480), size: m.S * rand(0.07, 0.12), color: DUST, blend: 'over' }, now);
      }
    },
  });
  let end = start + mo.dur;
  if (m.piece === 'k' && mo.dur > 0) {
    tl.add({ start: end - 40, duration: 280, update: (t) => {
      if (t >= 1) return;
      view.fx.draw((g) => FxLayer.boardRing(g, view.layout, b, SQUARE * (0.3 + 0.25 * ease.outCubic(t)), Math.max(1, m.S * 0.04), DUST, 0.6 * (1 - t)));
    } });
    end += 240;
  }
  return end;
}

function dustPuff(ctx: PlanContext, at: Pt, S: number, n: number, now: number): void {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rand(-0.3, 0.3);
    ctx.view.fx.emit({ x: at.x + Math.cos(a) * S * 0.2, y: at.y + Math.sin(a) * S * 0.08, vx: Math.cos(a) * S * rand(0.5, 1.1), vy: Math.sin(a) * S * 0.3 - S * 0.15, gravity: 0, life: rand(350, 520), size: S * rand(0.08, 0.14), color: DUST, blend: 'over' }, now);
  }
}

/* ------------------------------------------------------------------------------------------ */
/* Plan selection                                                                              */
/* ------------------------------------------------------------------------------------------ */

/** Chooses and builds the plan for a committed move. Plans only move sprites and draw effects. */
export function buildPlan(tl: Timeline, mv: CommittedMove, ctx: PlanContext): PlanLabel {
  const { view } = ctx;
  const e = view.entry(mv.from);
  const parts: string[] = [];
  let end = 0;
  if (!e) return 'none';
  const m = moverFor(view, e, mv.piece, mv.from, mv.to);
  if (mv.rook) {
    end = castle(tl, mv, ctx, m);
    parts.push('castle');
  } else if (mv.captured && mv.captureSquare) {
    end = ctx.reducedMotion ? captureEmblem(tl, mv, ctx, m) : FINISHERS[mv.piece](tl, mv, ctx, m);
    parts.push(`capture-${mv.piece}${ctx.reducedMotion ? '-reduced' : ''}`);
  } else {
    if (ctx.reducedMotion || ctx.dragged) { at(tl, 0, () => { view.pose(e, m.b, { zBias: 1, mirror: m.mTo }); ctx.cue(`move-${mv.piece}`); }); end = 0; }
    else end = runMotion(tl, ctx, m, m.a, m.b, 0);
    parts.push(`move-${mv.piece}`);
  }
  if (mv.promotion) { end = promotionFlash(tl, mv, ctx, m, end); parts.push('promotion'); }
  const after = checkEffects(tl, mv, ctx, end);
  if (after.label) parts.push(after.label);
  return parts.join('+');
}

function castle(tl: Timeline, mv: CommittedMove, ctx: PlanContext, king: Mover): number {
  const { view } = ctx;
  const re = view.entry(mv.rook!.from);
  const rook = re ? moverFor(view, re, 'r', mv.rook!.from, mv.rook!.to) : null;
  at(tl, 0, () => ctx.cue('castle'));
  if (ctx.reducedMotion) {
    at(tl, 0, () => { view.pose(king.e, king.b, { zBias: 1 }); if (rook) view.pose(rook.e, rook.b, { zBias: 1 }); });
    return 0;
  }
  const kEnd = ctx.dragged ? (at(tl, 0, () => view.pose(king.e, king.b, { zBias: 1 })), 0) : runMotion(tl, ctx, king, king.a, king.b, 0, { dur: 520, sound: false });
  const rEnd = rook ? runMotion(tl, ctx, rook, rook.a, rook.b, ctx.dragged ? 0 : 100, { dur: 420, sound: false }) : 0;
  return Math.max(kEnd, rEnd);
}

/* ------------------------------------------------------------------------------------------ */
/* Capture finishers                                                                           */
/* ------------------------------------------------------------------------------------------ */

type Finisher = (tl: Timeline, mv: CommittedMove, ctx: PlanContext, m: Mover) => number;

interface Victim { e: PieceEntry; tex: Pt; mirror: boolean; rect: Placement; centre: Pt; S: number }

function victimOf(view: BoardView, mv: CommittedMove): Victim | null {
  const sq = mv.captureSquare!;
  const e = view.entry(sq);
  if (!e) return null;
  const tex = view.texCentre(sq);
  const rect = view.placementAtTexture(e.key, tex);
  return { e, tex, mirror: view.isMirroredSquare(sq), rect, centre: bodyCentre(view, e.key, rect), S: rect.squareWidth };
}

function hide(v: Victim): void { v.e.el.style.opacity = '0'; v.e.shadow.style.opacity = '0'; }

/** Shakes the board with a decaying random offset; amplitude in screen px. */
function shake(tl: Timeline, ctx: PlanContext, start: number, duration: number, amp: number): void {
  tl.add({ start, duration, update: (t) => {
    const k = (1 - t) * (1 - t) * amp;
    if (t >= 1) ctx.view.shake(0, 0); else ctx.view.shake(rand(-1, 1) * k, rand(-1, 1) * k * 0.6);
  } });
}

/**
 * Pawn: winds up, lunges with its blade, and cuts the target twice in an X with a hit-stop and a
 * board shake on each cut; the target falls apart along the last cut while chips and sparks fly.
 */
const pawnFinisher: Finisher = (tl, mv, ctx, m) => {
  const { view } = ctx;
  const v = victimOf(view, mv);
  const fx = fxOf(view, m.e.key);
  const lean = m.dirSign;
  const a = ctx.dragged ? m.b : m.a;
  const stop = ctx.dragged ? m.b : stopShort(a, m.b, 0.45);
  const back = ctx.dragged ? m.b : lerpPt(a, stop, -0.12);
  const tW = ctx.dragged ? 0 : 150; // wind-up
  const tL = tW + (ctx.dragged ? 0 : 160); // first cut
  const tX = tL + 170; // second cut
  const tCut = tX + 170; // the target falls apart
  // 1. Wind-up: crouch and lean back.
  tl.add({ start: 0, duration: tW, update: (t) => {
    const e = ease.outCubic(t);
    view.pose(m.e, lerpPt(a, back, e), { zBias: 1, mirror: m.mFrom, rotate: -lean * 6 * e, scaleY: 1 - 0.06 * e, scaleX: 1 + 0.03 * e });
  } });
  // 2. Lunge, accelerating into the strike; then hold through both cuts with a small recoil.
  tl.add({ start: tW, duration: tL - tW, update: (t) => {
    const e = t * t;
    view.pose(m.e, lerpPt(back, stop, e), { zBias: 1, mirror: m.mFrom, rotate: lerp(-lean * 6, lean * 14, e), lift: Math.sin(Math.PI * t) * 0.1 * m.S, scaleY: 1 + 0.04 * Math.sin(Math.PI * t) });
  } });
  tl.add({ start: tL, duration: tCut - tL, update: (t) => {
    const recoil = Math.sin(Math.PI * Math.min(1, t * 2)) * 0.5 + Math.sin(Math.PI * Math.max(0, t * 2 - 1)) * 0.5;
    view.pose(m.e, stop, { zBias: 1, mirror: m.mFrom, rotate: lean * (14 - 5 * recoil) });
  } });
  at(tl, Math.max(0, tL - 20), () => ctx.cue('capture-p'));
  if (v) {
    const r = v.rect;
    const P = (u: Pt): Pt => ({ x: r.x + r.w * u.x, y: r.y + r.h * u.y });
    const s1: [Pt, Pt] = lean > 0 ? [{ x: 0.12, y: 0.18 }, { x: 0.88, y: 0.78 }] : [{ x: 0.88, y: 0.18 }, { x: 0.12, y: 0.78 }];
    const s2: [Pt, Pt] = lean > 0 ? [{ x: 0.88, y: 0.22 }, { x: 0.12, y: 0.72 }] : [{ x: 0.12, y: 0.22 }, { x: 0.88, y: 0.72 }];
    const slash = (start: number, [ua, ub]: [Pt, Pt], strength: number) => {
      const p0 = P(ua), p1 = P(ub);
      at(tl, start, () => {
        ctx.cue('slash');
        const now = ctx.now();
        for (let i = 0; i < 26; i++) {
          const q = lerpPt(p0, p1, Math.random());
          view.fx.emit({ x: q.x, y: q.y, vx: lean * v.S * rand(0.4, 2.4), vy: -v.S * rand(0.2, 1.8), gravity: v.S * 6, life: rand(260, 480), size: v.S * rand(0.02, 0.045), color: i % 3 ? fx.color : '#ffffff' }, now);
        }
      });
      tl.add({ start, duration: 300, update: (t) => {
        if (t >= 1) return;
        const head = lerpPt(p0, p1, Math.min(1, t / 0.3));
        const alpha = t < 0.3 ? 1 : 1 - (t - 0.3) / 0.7;
        view.fx.draw((g) => {
          FxLayer.streak(g, p0, head, Math.max(2, v.S * 0.07 * strength), fx.color, alpha);
          if (t < 0.25) FxLayer.glow(g, head, v.S * 0.35, '#ffffff', 0.9 * (1 - t / 0.25));
        });
      } });
      // Hit-stop flash on the target, which recoils from the blow.
      tl.add({ start, duration: 140, update: (t) => {
        const k = 1 - t;
        view.pose(v.e, lerpPt(v.tex, lerpPt(m.a, v.tex, 1.08), Math.sin(Math.PI * t) * strength), { mirror: v.mirror, rotate: lean * 7 * Math.sin(Math.PI * t) * strength, filter: t < 1 ? `brightness(${(1 + 2.2 * k).toFixed(2)}) saturate(${(1 - 0.6 * k).toFixed(2)})` : '' });
      } });
      shake(tl, ctx, start, 180, v.S * 0.07 * strength);
    };
    slash(tL, s1, 1);
    slash(tX, s2, 1.25);
    at(tl, tCut, () => {
      hide(v);
      const now = ctx.now();
      view.fx.slice(v.e.el, v.rect, v.mirror, s2[0], s2[1], now, { push: v.S * 0.9, gravity: v.S * 5, life: 560 });
      for (let i = 0; i < 18; i++) {
        const q = lerpPt(P(s2[0]), P(s2[1]), Math.random());
        view.fx.emit({ x: q.x, y: q.y, vx: rand(-1, 1) * v.S * 1.4, vy: -v.S * rand(0.3, 1.4), gravity: v.S * 7, life: rand(380, 560), size: v.S * rand(0.03, 0.06), color: '#8d7c66', blend: 'over' }, now);
      }
      dustPuff(ctx, toScreen(view, v.tex), v.S, 10, now);
    });
    tl.add({ start: tCut, duration: 260, update: (t) => {
      if (t >= 1) return;
      view.fx.draw((g) => FxLayer.streak(g, P(s2[0]), P(s2[1]), Math.max(1.5, v.S * 0.05), '#ffffff', 1 - t));
    } });
  }
  // 3. Step onto the square, straightening up.
  tl.add({ start: tCut + 80, duration: ctx.dragged ? 140 : 280, update: (t) => {
    const e = ease.inOutCubic(t);
    view.pose(m.e, lerpPt(stop, m.b, e), { zBias: 1, mirror: m.mFrom, rotate: lean * 9 * (1 - e), lift: Math.sin(Math.PI * t) * 0.08 * m.S });
  } });
  hold(tl, tCut + 600);
  return tCut + 600;
};

/** Jagged crack lines on the board plane from a texture point. */
function crackLines(centre: Pt): Pt[][] {
  const out: Pt[][] = [];
  const n = 9;
  for (let i = 0; i < n; i++) {
    const base = (i / n) * Math.PI * 2 + rand(-0.2, 0.2);
    const len = SQUARE * rand(0.45, 1.05);
    const pts: Pt[] = [{ x: centre.x + Math.cos(base) * SQUARE * 0.2, y: centre.y + Math.sin(base) * SQUARE * 0.2 }];
    const segs = 4;
    for (let s = 1; s <= segs; s++) {
      // Zig-zag around the main direction: sharp, short kinks like cracked stone.
      const ang = base + (s % 2 ? 1 : -1) * rand(0.25, 0.6);
      const prev = pts[pts.length - 1];
      pts.push({ x: prev.x + Math.cos(ang) * (len / segs), y: prev.y + Math.sin(ang) * (len / segs) });
    }
    out.push(pts);
    if (i % 3 === 0) { // a short branch
      const from = pts[2];
      const ang = base + rand(0.6, 1.1) * (Math.random() < 0.5 ? 1 : -1);
      out.push([from, { x: from.x + Math.cos(ang) * len * 0.3, y: from.y + Math.sin(ang) * len * 0.3 }]);
    }
  }
  return out;
}

/** Part of a polyline: the first `f` (0..1) of its length. */
function polyPart(pts: Pt[], f: number): Pt[] {
  if (f >= 1) return pts;
  const n = (pts.length - 1) * f;
  const i = Math.floor(n);
  return [...pts.slice(0, i + 1), lerpPt(pts[i], pts[Math.min(i + 1, pts.length - 1)], n - i)];
}

/**
 * Knight: rears up, makes a high leap trailed by afterimages, and stomps down on the target: hit-stop,
 * heavy board shake, cracks in the floor, three shockwave rings, the target shatters, the knight rears in triumph.
 */
const knightFinisher: Finisher = (tl, mv, ctx, m) => {
  const { view } = ctx;
  const v = victimOf(view, mv);
  const fx = fxOf(view, m.e.key);
  const d = m.dirSign;
  const a = ctx.dragged ? m.b : m.a;
  const tR = ctx.dragged ? 180 : 260; // rear up
  const tJ = ctx.dragged ? 260 : 420; // leap
  const H = tR + tJ; // impact
  const peak = (ctx.dragged ? 0.6 : 1.5) * m.S;
  const turn = m.mFrom !== m.mTo;
  at(tl, 0, () => ctx.cue('neigh'));
  at(tl, tR, () => ctx.cue('hoof'));
  tl.add({ start: 0, duration: tR, update: (t) => {
    let mirror = m.mTo, scaleX = 1;
    if (turn && t < 0.35) { const k = t / 0.35; mirror = k < 0.5 ? m.mFrom : m.mTo; scaleX = Math.max(0.05, Math.abs(Math.cos(Math.PI * k))); }
    const e = ease.outCubic(t);
    view.pose(m.e, a, { zBias: 1, mirror, scaleX, rotate: -d * 22 * e, lift: 0.06 * m.S * e, scaleY: 1 + 0.04 * e });
  } });
  const trail: { x: number; y: number; w: number; h: number }[] = [];
  tl.add({ start: tR, duration: tJ, update: (t) => {
    const u = smooth(t);
    const arc = Math.sin(Math.PI * u);
    const tex = lerpPt(a, m.b, u);
    // Coming down on the target, the knight is drawn in front of it even before it reaches the square.
    const zHere = view.placementAtTexture(m.e.key, tex).z;
    const zBias = v && u > 0.4 ? Math.max(1, v.rect.z + 2 - zHere) : 1;
    const p = view.pose(m.e, tex, { zBias, mirror: m.mTo, rotate: d * lerp(-22, 16, u), lift: 0.06 * m.S * (1 - u) + arc * peak, shadowScale: 1 - 0.55 * arc });
    if (t >= 1) return;
    trail.unshift({ x: p.x, y: p.y, w: p.w, h: p.h });
    if (trail.length > 5) trail.pop();
    const img = m.e.el;
    view.fx.drawOver((g) => trail.slice(1).forEach((r, i) => FxLayer.ghost(g, img, r, m.mTo, 0.28 - i * 0.065)));
  } });
  at(tl, H - 10, () => {
    ctx.cue('stomp');
    ctx.cue('capture-n');
    if (!v) return;
    hide(v);
    const foot = toScreen(view, v.tex);
    const now = ctx.now();
    view.fx.shatter(v.e.el, v.rect, v.mirror, 'shards', now, { origin: { x: foot.x, y: v.rect.y + v.rect.h * 0.75 }, speed: v.S * 4.5, gravity: v.S * 9, life: 650 });
    dustPuff(ctx, foot, v.S * 1.4, 26, now);
    for (let i = 0; i < 24; i++) view.fx.emit({ x: foot.x + rand(-0.3, 0.3) * v.S, y: foot.y, vx: rand(-1, 1) * v.S * 2, vy: -v.S * rand(1, 3), gravity: v.S * 8, life: rand(400, 650), size: v.S * rand(0.025, 0.05), color: i % 2 ? fx.color : fx.glow }, now);
  });
  shake(tl, ctx, H, 320, m.S * 0.14);
  const foot = v?.tex ?? m.b;
  tl.add({ start: H, duration: 160, update: (t) => {
    if (t >= 1) return;
    view.fx.draw((g) => FxLayer.glow(g, toScreen(view, foot), m.S * (0.6 + 0.8 * t), '#ffffff', 0.85 * (1 - t)));
  } });
  for (const [i, delay] of [0, 90, 180].entries()) {
    tl.add({ start: H + delay, duration: 520, update: (t) => {
      if (t >= 1) return;
      const r = SQUARE * (0.25 + (1.4 - i * 0.25) * ease.outCubic(t));
      view.fx.draw((g) => FxLayer.boardRing(g, view.layout, foot, r, Math.max(1.5, m.S * (0.09 - i * 0.02) * (1 - 0.6 * t)), i === 1 ? fx.glow : fx.color, (1 - t) * (1 - i * 0.2)));
    } });
  }
  const cracks = crackLines(foot);
  tl.add({ start: H, duration: 700, update: (t) => {
    if (t >= 1) return;
    const grow = Math.min(1, t / 0.18);
    const alpha = t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4;
    view.fx.drawOver((g) => cracks.forEach((c) => FxLayer.boardPolyline(g, view.layout, polyPart(c, grow), Math.max(1, m.S * 0.022), '#2b1a0e', 0.75 * alpha)));
    if (t < 0.45) view.fx.draw((g) => cracks.forEach((c) => FxLayer.boardPolyline(g, view.layout, polyPart(c, grow), Math.max(1, m.S * 0.012), fx.color, (1 - t / 0.45), m.S * 0.12)));
  } });
  tl.add({ start: H, duration: 200, update: (t) => {
    const k = Math.sin(Math.PI * t);
    view.pose(m.e, m.b, { zBias: 1, mirror: m.mTo, rotate: d * 16 * (1 - t), scaleX: 1 + 0.1 * k, scaleY: 1 - 0.16 * k });
  } });
  tl.add({ start: H + 220, duration: 300, update: (t) => {
    const k = Math.sin(Math.PI * t);
    view.pose(m.e, m.b, { zBias: 1, mirror: m.mTo, rotate: -d * 14 * k, lift: 0.04 * m.S * k });
  } });
  hold(tl, H + 700);
  return H + 700;
};

/** Particles drawn inward to a point (a charge gathering). */
function gather(ctx: PlanContext, at: Pt, S: number, colors: string[], n: number, now: number): void {
  for (let i = 0; i < n; i++) {
    const ang = rand(0, Math.PI * 2), r = S * rand(0.5, 1.1), life = rand(220, 340);
    ctx.view.fx.emit({ x: at.x + Math.cos(ang) * r, y: at.y + Math.sin(ang) * r * 0.8, vx: -Math.cos(ang) * r / (life / 1000), vy: -Math.sin(ang) * r * 0.8 / (life / 1000), gravity: 0, life, size: S * rand(0.02, 0.04), color: colors[i % colors.length] }, now);
  }
}

/** A vertical column of light standing on a board point. */
function lightPillar(g: CanvasRenderingContext2D, foot: Pt, w: number, h: number, color: string, alpha: number): void {
  const grad = g.createLinearGradient(foot.x, foot.y, foot.x, foot.y - h);
  grad.addColorStop(0, withAlpha(color, alpha));
  grad.addColorStop(0.6, withAlpha(color, alpha * 0.45));
  grad.addColorStop(1, withAlpha(color, 0));
  g.fillStyle = grad;
  g.beginPath();
  g.ellipse(foot.x, foot.y, w / 2, w / 6, 0, 0, Math.PI);
  g.lineTo(foot.x - w * 0.35, foot.y - h);
  g.lineTo(foot.x + w * 0.35, foot.y - h);
  g.closePath();
  g.fill();
}

/**
 * Bishop: glides into range and levitates; light gathers in its hands while an unseen force lifts
 * the target off the board, writhing; a beam of light strikes it, it bursts into its own pixels inside
 * a pillar of light, and the bishop floats down onto the square.
 */
const bishopFinisher: Finisher = (tl, mv, ctx, m) => {
  const { view } = ctx;
  const v = victimOf(view, mv);
  const fx = fxOf(view, m.e.key);
  const focus = fx.focus ?? { x: view.manifestData.pieces[m.e.key].anchor.x, y: view.manifestData.pieces[m.e.key].anchor.y * 0.5 };
  const a = ctx.dragged ? m.b : m.a;
  const stop = ctx.dragged ? m.b : stopShort(a, m.b, 1.0);
  const tG = ctx.dragged || stop === a ? 120 : Math.min(380, 220 + 40 * m.d);
  const tC = tG + 420; // beam
  const tX = tC + 320; // burst
  const H1 = 0.22 * m.S, H2 = 0.36 * m.S;
  let pos = a, lift = 0;
  const poseB = (rot = 0) => view.pose(m.e, pos, { zBias: 1, lift, mirror: m.mFrom, rotate: rot, shadowScale: 1 - lift / (m.S * 0.8) });
  tl.add({ start: 0, duration: tG, update: (t) => { pos = lerpPt(a, stop, ease.inOutCubic(t)); lift = H1 * smooth(Math.min(1, t / 0.4)); poseB(3 * Math.sin(Math.PI * t)); } });
  tl.add({ start: tG, duration: tX - tG, update: (t) => { lift = lerp(H1, H2, smooth(Math.min(1, t * 1.5))) + Math.sin(t * 20) * 0.01 * m.S; poseB(); } });
  const hands = () => spritePoint(view, m.e.key, view.placementAtTexture(m.e.key, pos, { lift }), focus, m.mFrom);
  at(tl, tG, () => ctx.cue('charge'));
  let lastGather = -1;
  tl.add({ start: tG, duration: tX - tG + 120, update: (t) => {
    if (t >= 1) { m.e.el.style.filter = ''; return; }
    const k = Math.min(1, t * 1.6) * (t > 0.85 ? (1 - t) / 0.15 : 1);
    const h = hands();
    const now = ctx.now();
    if (t < 0.55 && now - lastGather > 45) { lastGather = now; gather(ctx, h, m.S, [fx.color, fx.glow], 4, now); }
    view.fx.draw((g) => { FxLayer.glow(g, h, m.S * (0.18 + 0.35 * k), fx.color, k); FxLayer.glow(g, h, m.S * 0.1, '#ffffff', k); });
    m.e.el.style.filter = `brightness(${(1 + 0.35 * k).toFixed(3)})`;
    // A rune ring turns on the board under the bishop.
    view.fx.draw((g) => {
      FxLayer.boardRing(g, view.layout, pos, SQUARE * 0.42, Math.max(1, m.S * 0.03), fx.color, 0.8 * k);
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2 + t * 4;
        FxLayer.glow(g, toScreen(view, { x: pos.x + Math.cos(ang) * SQUARE * 0.42, y: pos.y + Math.sin(ang) * SQUARE * 0.42 }), m.S * 0.06, fx.glow, k);
      }
    });
  } });
  if (v) {
    let vLift = 0;
    const vCentre = () => ({ x: v.centre.x, y: v.centre.y - vLift });
    tl.add({ start: tG + 160, duration: tX - tG - 160, update: (t) => {
      vLift = 0.42 * v.S * ease.outCubic(t);
      const writhe = Math.sin(t * 38) * 7 * t;
      view.pose(v.e, v.tex, { lift: vLift, rotate: writhe, mirror: v.mirror, shadowScale: 1 - 0.5 * t, filter: `brightness(${(1 + 0.6 * t).toFixed(2)})` });
    } });
    at(tl, tC, () => ctx.cue('beam'));
    tl.add({ start: tC, duration: tX - tC + 60, update: (t) => {
      if (t >= 1) return;
      const p0 = hands(), p1 = vCentre();
      const pulse = 0.75 + 0.25 * Math.sin(t * 40);
      const grow = Math.min(1, t / 0.2);
      const end = lerpPt(p0, p1, grow);
      view.fx.draw((g) => {
        FxLayer.streak(g, p0, end, Math.max(2, m.S * 0.12 * pulse), fx.color, 0.95);
        FxLayer.glow(g, end, v.S * 0.4 * pulse, fx.glow, 0.9);
      });
      if (grow >= 1) view.fx.emit({ x: p1.x, y: p1.y, vx: rand(-1, 1) * v.S * 2, vy: rand(-1.5, 0.5) * v.S * 2, gravity: v.S * 3, life: rand(200, 360), size: v.S * rand(0.02, 0.04), color: fx.glow }, ctx.now());
    } });
    shake(tl, ctx, tC + 60, tX - tC, v.S * 0.05);
    at(tl, tX, () => {
      ctx.cue('capture-b');
      const now = ctx.now();
      const rect = view.placementAtTexture(v.e.key, v.tex, { lift: vLift });
      const c = vCentre();
      for (const q of FxLayer.sample(v.e.el, rect, v.mirror, 140)) {
        const dx = q.x - c.x, dy = q.y - c.y, r = Math.hypot(dx, dy) || 1;
        const sp = v.S * rand(1.5, 3.4);
        view.fx.emit({ x: q.x, y: q.y, vx: (dx / r) * sp, vy: (dy / r) * sp - v.S, gravity: v.S * 2, life: rand(420, 640), size: v.S * rand(0.025, 0.05), color: q.color, blend: 'pixel' }, now);
      }
      for (let i = 0; i < 30; i++) view.fx.emit({ x: c.x, y: c.y, vx: rand(-1, 1) * v.S * 3, vy: rand(-1, 1) * v.S * 3, gravity: 0, life: rand(300, 520), size: v.S * rand(0.03, 0.06), color: i % 2 ? fx.color : fx.glow }, now);
      hide(v);
    });
    shake(tl, ctx, tX, 260, v.S * 0.1);
    tl.add({ start: tX, duration: 520, update: (t) => {
      if (t >= 1) return;
      const foot = toScreen(view, v.tex);
      view.fx.draw((g) => {
        lightPillar(g, foot, v.S * (0.9 - 0.3 * t), v.S * 3.2, fx.color, 0.85 * (1 - t));
        if (t < 0.3) FxLayer.glow(g, vCentre(), v.S * (0.6 + 1.2 * t), '#ffffff', 1 - t / 0.3);
        FxLayer.boardRing(g, view.layout, v.tex, SQUARE * (0.3 + 0.7 * ease.outCubic(t)), Math.max(1.5, v.S * 0.06), fx.color, 1 - t);
      });
    } });
  }
  tl.add({ start: tX + 260, duration: 380, update: (t) => { pos = lerpPt(stop, m.b, ease.inOutCubic(t)); lift = H2 * (1 - smooth(t)); poseB(-3 * Math.sin(Math.PI * t)); } });
  hold(tl, tX + 640);
  return tX + 640;
};

/**
 * Rook, in five beats: it awakens (the ground rumbles, its windows kindle, dust sifts from the
 * battlements while the target trembles); braces back; charges with mounting speed, afterimages and
 * a dust plume; rams the target with a frozen hit-stop and flash, flinging it high and spinning until
 * it crashes down in blocks across a cracked floor; then rolls onto the square and blazes in triumph.
 */
const rookFinisher: Finisher = (tl, mv, ctx, m) => {
  const { view } = ctx;
  const v = victimOf(view, mv);
  const fx = fxOf(view, m.e.key);
  const focus = fx.focus;
  const lean = m.dirSign;
  const quick = ctx.dragged;
  const a = quick ? m.b : m.a;
  const stop = quick ? m.b : stopShort(a, m.b, 0.55);
  const tA = quick ? 0 : 520; // awaken
  const tB = tA + (quick ? 160 : 300); // brace
  const tH = tB + (quick ? 60 : Math.min(520, 260 + 60 * m.d)); // impact
  const freeze = quick ? 40 : 110; // hit-stop
  const tF = quick ? 360 : 640; // victim's flight
  const tLand = tH + freeze + tF;
  let pos = a;
  let glowK = 0;
  if (!quick) at(tl, 0, () => ctx.cue('rumble'));
  // Awaken: grows taller with a deep shudder; dust sifts from the top.
  tl.add({ start: 0, duration: tA, update: (t) => {
    const e = ease.inOutCubic(t);
    const p = view.pose(m.e, a, { zBias: 1, mirror: m.mFrom, scaleY: 1 + 0.06 * e, scaleX: 1 - 0.02 * e, rotate: Math.sin(t * 60) * 0.8 * e });
    glowK = 0.6 * e;
    if (t < 1 && Math.random() < 0.7) view.fx.emit({ x: p.x + p.w * rand(0.3, 0.7), y: p.y + p.h * rand(0.05, 0.2), vx: rand(-6, 6), vy: rand(10, 30), gravity: m.S * 2, life: rand(380, 600), size: m.S * rand(0.03, 0.06), color: DUST, blend: 'over' }, ctx.now());
  } });
  if (tA) tl.add({ start: 0, duration: tA, update: (t) => {
    if (t >= 1) { view.shake(0, 0); return; }
    const amp = m.S * 0.03 * t;
    view.shake(rand(-amp, amp), rand(-amp, amp) * 0.5);
  } });
  // The target senses it coming and trembles until the hit.
  if (v) tl.add({ start: quick ? 0 : 200, duration: tH - (quick ? 0 : 200), update: (t) => {
    if (t >= 1) return;
    const k = 0.4 + 0.6 * t;
    view.pose(v.e, v.tex, { mirror: v.mirror, rotate: Math.sin(t * 90) * 3 * k, scaleY: 1 - 0.03 * k, filter: `brightness(${(1 - 0.15 * k).toFixed(3)})` });
  } });
  // Brace: rears back on its base, kicking dust behind it.
  at(tl, tA, () => ctx.cue('charge'));
  tl.add({ start: tA, duration: tB - tA, update: (t) => {
    const e = ease.outCubic(t);
    view.pose(m.e, a, { zBias: 1, mirror: m.mFrom, rotate: -lean * 9 * e + Math.sin(t * 80) * 1.2, scaleY: lerp(1.06, 0.9, e), scaleX: lerp(0.98, 1.07, e) });
    glowK = 0.6 + 0.4 * e;
    if (t < 1 && t > 0.4) { const g = toScreen(view, a); view.fx.emit({ x: g.x - lean * m.S * 0.3, y: g.y, vx: -lean * rand(30, 80), vy: rand(-30, -8), gravity: 0, life: rand(350, 550), size: m.S * rand(0.09, 0.15), color: DUST, blend: 'over' }, ctx.now()); }
  } });
  // Windows blaze from the awakening until after the impact.
  tl.add({ start: 0, duration: tLand + 200, update: (t) => {
    const T = t * (tLand + 200);
    if (t >= 1) { m.e.el.style.filter = ''; return; }
    const k = T < tH ? glowK : Math.max(0, 1 - (T - tH) / 500);
    m.e.el.style.filter = k > 0.01 ? `brightness(${(1 + 0.3 * k).toFixed(3)})` : '';
    if (!focus || k < 0.01) return;
    const w = spritePoint(view, m.e.key, view.placementAtTexture(m.e.key, pos), focus, m.mFrom);
    const flick = 0.85 + 0.15 * Math.sin(T * 0.05);
    view.fx.draw((g) => { FxLayer.glow(g, w, m.S * (0.12 + 0.22 * k) * flick, fx.color, 0.75 * k); FxLayer.glow(g, w, m.S * 0.07, fx.glow, 0.8 * k); });
  } });
  // Charge: accelerates, leaning in, with afterimages and a dust plume; the ground shakes harder.
  const trail: { x: number; y: number; w: number; h: number }[] = [];
  tl.add({ start: tB, duration: tH - tB, update: (t) => {
    const e = t * t * t;
    pos = lerpPt(a, stop, e);
    const p = view.pose(m.e, pos, { zBias: 1, mirror: m.mFrom, rotate: lerp(-lean * 9, lean * 10, ease.outCubic(t)), scaleX: lerp(1.07, 1.03, t), scaleY: lerp(0.9, 0.97, t) });
    if (t >= 1) { view.shake(0, 0); return; }
    const amp = m.S * 0.05 * t;
    view.shake(rand(-amp, amp), rand(-amp, amp) * 0.5);
    trail.unshift({ x: p.x, y: p.y, w: p.w, h: p.h });
    if (trail.length > 5) trail.pop();
    const img = m.e.el;
    if (t > 0.3) view.fx.drawOver((g) => trail.slice(1).forEach((r, i) => FxLayer.ghost(g, img, r, m.mFrom, 0.22 - i * 0.05)));
    const g0 = toScreen(view, pos);
    for (let i = 0; i < 3; i++) view.fx.emit({ x: g0.x + rand(-0.35, 0.35) * m.S, y: g0.y, vx: -lean * rand(30, 90), vy: rand(-35, -5), gravity: 0, life: rand(380, 620), size: m.S * rand(0.09, 0.16), color: DUST, blend: 'over' }, ctx.now());
  } });
  // Impact: everything freezes for a beat in a white flash.
  at(tl, tH - 10, () => { ctx.cue('capture-r'); ctx.cue('stomp'); });
  const centre = v?.tex ?? m.b;
  tl.add({ start: tH, duration: freeze + 160, update: (t) => {
    if (t >= 1) return;
    view.fx.draw((g) => { FxLayer.glow(g, toScreen(view, centre), m.S * (0.8 + 1.2 * t), '#ffffff', 0.9 * (1 - t)); });
    if (t < 0.5 && !quick) view.fx.draw((g) => FxLayer.frameWash(g, view.layout, '#ffffff', 0.35 * (1 - t * 2)));
  } });
  shake(tl, ctx, tH + freeze, 380, m.S * 0.16);
  // Recoil after the freeze.
  tl.add({ start: tH + freeze, duration: 220, update: (t) => { const k = Math.sin(Math.PI * t); view.pose(m.e, lerpPt(stop, a, 0.06 * k), { zBias: 1, mirror: m.mFrom, rotate: lean * 10 * (1 - t), scaleX: 1 + 0.09 * k, scaleY: 1 - 0.12 * k }); } });
  tl.add({ start: tH + freeze, duration: 560, update: (t) => {
    if (t >= 1) return;
    const e1 = ease.outCubic(t);
    view.fx.draw((g) => {
      FxLayer.boardSquare(g, view.layout, centre, SQUARE * (0.3 + 1.0 * e1), Math.max(1.5, m.S * 0.08 * (1 - 0.5 * t)), fx.color, 1 - t);
      if (t > 0.15) FxLayer.boardSquare(g, view.layout, centre, SQUARE * (0.25 + 0.65 * ease.outCubic((t - 0.15) / 0.85)), Math.max(1, m.S * 0.045), fx.glow, 0.8 * (1 - t));
    });
  } });
  if (v) {
    // Flung high along the line of the charge, tumbling, then it crashes down in blocks.
    const len = distSquares(a, m.b);
    const dirT = len > 0.01 ? { x: (m.b.x - a.x) / (len * SQUARE), y: (m.b.y - a.y) / (len * SQUARE) } : { x: 0, y: -1 };
    const land = { x: v.tex.x + dirT.x * SQUARE * 0.8, y: v.tex.y + dirT.y * SQUARE * 0.8 };
    let rect: Placement = v.rect;
    tl.add({ start: tH, duration: freeze, update: () => { rect = view.pose(v.e, v.tex, { mirror: v.mirror, zBias: 1, filter: 'brightness(2.4)', scaleX: 1.05, scaleY: 0.92 }); } });
    tl.add({ start: tH + freeze, duration: tF, update: (t) => {
      const u = ease.outCubic(Math.min(1, t * 1.05));
      const arc = 4 * t * (1 - t);
      rect = view.pose(v.e, lerpPt(v.tex, land, u), { lift: arc * (quick ? 0.6 : 1.15) * v.S, rotate: lean * (quick ? 90 : 300) * ease.outCubic(t), mirror: v.mirror, zBias: 2, shadowScale: 1 - 0.5 * arc, filter: t < 0.15 ? 'brightness(1.8)' : '' });
    } });
    at(tl, tLand, () => {
      hide(v);
      ctx.cue('crash');
      const now = ctx.now();
      view.fx.shatter(v.e.el, { x: rect.x, y: rect.y, w: rect.w, h: rect.h }, v.mirror, 'blocks', now, { origin: { x: rect.x + rect.w / 2, y: rect.y + rect.h }, dir: { x: lean * v.S * 1.4, y: -v.S * 0.8 }, speed: v.S * 1.8, gravity: v.S * 11, life: 700 });
      dustPuff(ctx, toScreen(view, land), v.S * 1.5, 28, now);
    });
    shake(tl, ctx, tLand, 300, v.S * 0.1);
  }
  // Rolls onto the square, then a triumphant blaze and stamp.
  const tMove = Math.max(tH + freeze + 240, tLand - 200);
  const moveDur = quick ? 0 : 380;
  runMotion(tl, ctx, { ...m }, stop, m.b, tMove, { dur: moveDur, sound: false });
  const tWin = tMove + moveDur + 40;
  if (!quick) {
    at(tl, tWin, () => ctx.cue('move-r'));
    tl.add({ start: tWin, duration: 420, update: (t) => {
      const k = Math.sin(Math.PI * t);
      view.pose(m.e, m.b, { zBias: 1, mirror: m.mFrom, scaleY: 1 + 0.07 * k, scaleX: 1 - 0.03 * k, filter: t < 1 ? `brightness(${(1 + 0.35 * k).toFixed(3)})` : '' });
      if (t >= 1) return;
      view.fx.draw((g) => FxLayer.boardSquare(g, view.layout, m.b, SQUARE * (0.45 + 0.5 * ease.outCubic(t)), Math.max(1, m.S * 0.05), fx.glow, 0.8 * (1 - t)));
      if (focus) { const w = spritePoint(view, m.e.key, view.placementAtTexture(m.e.key, m.b), focus, m.mFrom); view.fx.draw((g) => FxLayer.glow(g, w, m.S * 0.3 * k, fx.color, 0.8 * k)); }
    } });
  }
  const end = quick ? tLand + 200 : tWin + 460;
  hold(tl, end);
  return end;
};

/** Queen (the Phase 2 milestone): sweep with a crystal trail, staff pulse, ring burst, the target dissolves, then land. */
const queenFinisher: Finisher = (tl, mv, ctx, m) => {
  const { view } = ctx;
  const queen = m.e;
  const victim = view.entry(mv.captureSquare!);
  const fx = fxOf(view, queen.key);
  const crystal = fx.crystal ?? { x: view.manifestData.pieces[queen.key].anchor.x, y: 20 };
  const a = m.a, b = m.b;
  const d = m.d;
  const stop = lerpPt(a, b, Math.max(0, d - 0.62) / d);
  const crystalAt = (p: Placement): Pt => ({ x: p.x + crystal.x * p.s, y: p.y + crystal.y * p.s });

  const tSweep = ctx.dragged ? 0 : Math.min(480, 260 + 40 * d);
  const tPulse = Math.max(0, tSweep - 60);
  const tRing = tSweep + 120;
  const tDissolve = tSweep + 160;
  const tLand = tSweep + 400;
  let queenPos = ctx.dragged ? b : a;
  let lastCrystal: Pt | null = null;

  tl.add({
    start: 0, duration: tSweep, update: (t) => {
      queenPos = ctx.dragged ? b : lerpPt(a, stop, ease.inOutCubic(t));
      const p = view.pose(queen, queenPos, { zBias: 1, lift: Math.sin(Math.PI * t) * 6 });
      const c = crystalAt(p);
      if (t < 1 && lastCrystal) {
        const now = ctx.now();
        for (let i = 0; i < 3; i++) {
          const f = i / 3;
          view.fx.emit({
            x: lerp(lastCrystal.x, c.x, f) + rand(-1.5, 1.5), y: lerp(lastCrystal.y, c.y, f) + rand(-1.5, 1.5),
            vx: rand(-10, 10), vy: rand(10, 35), gravity: 30,
            life: rand(320, 480), size: p.squareWidth * rand(0.035, 0.065), color: i % 2 ? fx.glow : fx.color,
          }, now);
        }
      }
      lastCrystal = c;
    },
  });
  at(tl, tPulse, () => ctx.cue('capture-q'));
  tl.add({
    start: tPulse, duration: 260, update: (t) => {
      const p = view.placementAtTexture(queen.key, queenPos);
      const c = crystalAt(p);
      const k = Math.sin(Math.PI * t);
      view.fx.draw((g) => FxLayer.glow(g, c, p.squareWidth * (0.2 + 0.55 * k), fx.color, 0.95 * k));
      queen.el.style.filter = `brightness(${1 + 0.35 * k})`;
    },
  });
  const centre = view.texCentre(mv.captureSquare!);
  shake(tl, ctx, tRing, 260, m.S * 0.08);
  tl.add({
    start: tRing, duration: 420, update: (t) => {
      const r1 = SQUARE * (0.18 + 0.6 * ease.outCubic(t));
      const r2 = SQUARE * (0.1 + 0.42 * ease.outCubic(Math.max(0, (t - 0.18) / 0.82)));
      const flashAt = view.placementAtTexture(queen.key, centre);
      const sw = flashAt.squareWidth;
      const alpha = t < 0.15 ? t / 0.15 : 1 - (t - 0.15) / 0.85;
      const info = view.manifestData.pieces[queen.key];
      const fc = { x: flashAt.x + info.anchor.x * flashAt.s, y: flashAt.y + info.anchor.y * flashAt.s };
      view.fx.draw((g) => {
        if (t < 0.5) FxLayer.glow(g, fc, sw * (0.5 + 0.6 * t), fx.color, 0.55 * (1 - t * 2));
        FxLayer.boardRing(g, view.layout, centre, r1, Math.max(1.5, sw * 0.07 * (1 - t * 0.6)), fx.color, alpha);
        if (t > 0.18) FxLayer.boardRing(g, view.layout, centre, r2, Math.max(1, sw * 0.04), fx.glow, alpha * 0.9);
        for (let i = 0; i < 8; i++) {
          const ang = (i / 8) * Math.PI * 2 + t * 1.6;
          FxLayer.glow(g, toScreen(view, { x: centre.x + Math.cos(ang) * r1, y: centre.y + Math.sin(ang) * r1 }), sw * 0.09, fx.glow, alpha);
        }
      });
    },
  });
  if (victim) {
    let burst = false;
    tl.add({
      start: tDissolve, duration: 320, update: (t) => {
        const e = ease.outCubic(t);
        const p = view.pose(victim, centre, {
          lift: e * 0.4 * view.placement(victim.key, mv.captureSquare!).squareWidth,
          scale: 1 + 0.08 * e, rotate: Math.sin(t * Math.PI * 4) * 12 * e, opacity: 1 - ease.inOutCubic(t), filter: `brightness(${1 + 1.4 * e}) saturate(${1 - 0.5 * e})`,
          mirror: view.isMirroredSquare(mv.captureSquare!),
        });
        if (!burst && t < 1) {
          burst = true;
          const now = ctx.now();
          for (let i = 0; i < 46; i++) {
            view.fx.emit({
              x: p.x + p.w * rand(0.2, 0.8), y: p.y + p.h * rand(0.08, 0.88),
              vx: rand(-0.8, 0.8) * p.squareWidth, vy: -p.squareWidth * rand(0.8, 2.4), gravity: p.squareWidth * 1.2,
              life: rand(420, 680), size: p.squareWidth * rand(0.03, 0.08), color: [fx.color, fx.glow, '#ffd27a'][i % 3],
            }, now);
          }
        }
      },
    });
  }
  tl.add({
    start: tLand, duration: ctx.dragged ? 0 : 200, update: (t) => {
      view.pose(queen, ctx.dragged ? b : lerpPt(stop, b, ease.outCubic(t)), { zBias: 1 });
      if (t >= 1) queen.el.style.filter = '';
    },
  });
  return tLand + 200;
};

/**
 * King: rises to full height as his crown blazes; a great golden crown seal descends on the target
 * and crushes it flat, gold cracks and crown shockwaves spread across the floor, gold dust rises,
 * and the king strides in.
 */
const kingFinisher: Finisher = (tl, mv, ctx, m) => {
  const { view } = ctx;
  const v = victimOf(view, mv);
  const fx = fxOf(view, m.e.key);
  const focus = fx.focus;
  const a = ctx.dragged ? m.b : m.a;
  const L = 0.15 * m.S;
  const tS = 620; // the seal lands
  at(tl, 0, () => ctx.cue('charge'));
  tl.add({ start: 0, duration: tS + 300, update: (t) => {
    const e = ease.outCubic(Math.min(1, t * 3));
    view.pose(m.e, a, { zBias: 1, lift: L * e, scaleY: 1 + 0.07 * e, scaleX: 1 + 0.03 * e, shadowScale: 1 - 0.2 * e, rotate: Math.sin(t * 6) * 1.5 * e });
  } });
  if (focus) tl.add({ start: 80, duration: tS, update: (t) => {
    if (t >= 1) return;
    const k = Math.min(1, t * 2) * (t > 0.8 ? (1 - t) / 0.2 : 1);
    const c = spritePoint(view, m.e.key, view.placementAtTexture(m.e.key, a), focus, false, L);
    view.fx.draw((g) => { FxLayer.glow(g, c, m.S * (0.2 + 0.4 * k), fx.color, k); FxLayer.glow(g, c, m.S * 0.12, fx.glow, k); });
  } });
  const centre = v?.tex ?? m.b;
  const S = v?.S ?? m.S;
  // The seal: a crown of light hovering high above the target, descending.
  const sealAt = (t: number): Pt => { const f = toScreen(view, centre); return { x: f.x, y: f.y - S * lerp(2.2, 0.3, t * t) }; };
  tl.add({ start: 200, duration: tS - 200, update: (t) => {
    if (t >= 1) return;
    const c = sealAt(t);
    view.fx.draw((g) => {
      FxLayer.glow(g, c, S * (0.5 + 0.2 * Math.sin(t * 20)), fx.color, 0.9 * Math.min(1, t * 3));
      // Crown silhouette in the air.
      const w = S * 0.45, hgt = S * 0.32;
      g.beginPath();
      g.moveTo(c.x - w, c.y + hgt * 0.5); g.lineTo(c.x + w, c.y + hgt * 0.5); g.lineTo(c.x + w, c.y - hgt * 0.5);
      g.lineTo(c.x + w * 0.5, c.y); g.lineTo(c.x, c.y - hgt * 0.75); g.lineTo(c.x - w * 0.5, c.y); g.lineTo(c.x - w, c.y - hgt * 0.5); g.closePath();
      g.fillStyle = withAlpha(fx.color, 0.85 * Math.min(1, t * 3)); g.fill();
      g.lineWidth = Math.max(1.5, S * 0.03); g.strokeStyle = 'rgba(255,255,255,0.9)'; g.stroke();
    });
    // The board darkens under the coming seal.
    view.fx.drawOver((g) => FxLayer.boardCrown(g, view.layout, centre, SQUARE * lerp(0.8, 0.45, t), Math.max(1, S * 0.02), '#1a0f05', 0.35 * t));
  } });
  if (v) tl.add({ start: tS - 120, duration: 420, update: (t) => {
    // Pressed flat as the seal comes down.
    const e = ease.inOutCubic(Math.min(1, t * 1.3));
    view.pose(v.e, v.tex, { scaleY: 1 - 0.78 * e, scaleX: 1 + 0.3 * e, mirror: v.mirror, opacity: t > 0.75 ? 1 - (t - 0.75) / 0.25 : 1, filter: `brightness(${(1 + 1.2 * e).toFixed(2)}) sepia(${(0.8 * e).toFixed(2)})` });
  } });
  at(tl, tS, () => {
    ctx.cue('capture-k'); ctx.cue('stomp');
    const now = ctx.now();
    const foot = toScreen(view, centre);
    for (let i = 0; i < 40; i++) view.fx.emit({ x: foot.x + rand(-0.4, 0.4) * S, y: foot.y + rand(-0.1, 0.1) * S, vx: rand(-0.6, 0.6) * S, vy: -S * rand(0.6, 2.2), gravity: -S * 0.3, life: rand(500, 800), size: S * rand(0.025, 0.05), color: i % 3 ? fx.color : '#fff3c4' }, now);
    dustPuff(ctx, foot, S * 1.2, 16, now);
  });
  shake(tl, ctx, tS, 340, S * 0.14);
  const cracks = crackLines(centre);
  tl.add({ start: tS, duration: 760, update: (t) => {
    if (t >= 1) return;
    const grow = Math.min(1, t / 0.2), alpha = t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4;
    view.fx.drawOver((g) => cracks.forEach((c) => FxLayer.boardPolyline(g, view.layout, polyPart(c, grow), Math.max(1, S * 0.022), '#2b1a0e', 0.7 * alpha)));
    view.fx.draw((g) => {
      cracks.forEach((c) => FxLayer.boardPolyline(g, view.layout, polyPart(c, grow), Math.max(1, S * 0.014), fx.color, alpha, S * 0.15));
      for (let i = 0; i < 2; i++) {
        const tt = Math.max(0, t - i * 0.15);
        FxLayer.boardCrown(g, view.layout, centre, SQUARE * (0.35 + 1.0 * ease.outCubic(tt)), Math.max(1.5, S * (0.06 - i * 0.02)), i ? fx.glow : fx.color, (1 - tt) * (1 - i * 0.3));
      }
      if (t < 0.25) FxLayer.glow(g, toScreen(view, centre), S * (0.8 + 1.6 * t), '#fff3c4', 1 - t / 0.25);
      lightPillar(g, toScreen(view, centre), S * 0.8, S * 2.4, fx.color, 0.6 * (1 - t));
    });
  } });
  at(tl, tS + 300, () => { if (v) hide(v); });
  // The king strides in and plants himself.
  const step = tS + 380, stepDur = ctx.dragged ? 200 : 380;
  tl.add({ start: step, duration: stepDur, update: (t) => {
    const set = t > 0.7 ? ease.inOutCubic((t - 0.7) / 0.3) : 0;
    const land = t > 0.85 ? Math.sin(Math.PI * (t - 0.85) / 0.15) : 0;
    view.pose(m.e, lerpPt(a, m.b, ease.inOutCubic(Math.min(1, t / 0.75))), { zBias: 1, lift: L * (1 - set), scaleY: 1 + 0.07 * (1 - set) - 0.08 * land, scaleX: 1 + 0.03 * (1 - set) + 0.05 * land, shadowScale: 1 - 0.2 * (1 - set) });
  } });
  const end = step + stepDur;
  shake(tl, ctx, end - 30, 160, m.S * 0.04);
  tl.add({ start: end - 40, duration: 280, update: (t) => {
    if (t >= 1) return;
    view.fx.draw((g) => FxLayer.boardRing(g, view.layout, m.b, SQUARE * (0.3 + 0.3 * ease.outCubic(t)), Math.max(1, m.S * 0.04), DUST, 0.6 * (1 - t)));
  } });
  hold(tl, Math.max(end + 260, tS + 800));
  return Math.max(end + 260, tS + 800);
};

const FINISHERS: Record<PieceSymbol, Finisher> = { p: pawnFinisher, n: knightFinisher, b: bishopFinisher, r: rookFinisher, q: queenFinisher, k: kingFinisher };

/**
 * Reduced motion: no travel. The capturing piece appears on its square, the target fades, and a
 * still emblem of the piece's finisher shows for 400 ms.
 */
function captureEmblem(tl: Timeline, mv: CommittedMove, ctx: PlanContext, m: Mover): number {
  const { view } = ctx;
  const v = victimOf(view, mv);
  const fx = fxOf(view, m.e.key);
  const centre = v?.tex ?? m.b;
  at(tl, 0, () => { view.pose(m.e, m.b, { zBias: 1, mirror: m.mTo }); ctx.cue(`capture-${mv.piece}`); });
  if (v) tl.add({ start: 0, duration: 150, update: (t) => { v.e.el.style.opacity = String(1 - t); v.e.shadow.style.opacity = String(1 - t); } });
  const S = m.S;
  tl.add({ start: 0, duration: 400, update: (t) => {
    if (t >= 1) return;
    view.fx.draw((g) => {
      switch (mv.piece) {
        case 'p': {
          const r = v?.rect ?? view.placementAtTexture(m.e.key, m.b);
          FxLayer.streak(g, { x: r.x + r.w * 0.2, y: r.y + r.h * 0.25 }, { x: r.x + r.w * 0.8, y: r.y + r.h * 0.75 }, Math.max(1.5, S * 0.05), fx.color, 0.9);
          break;
        }
        case 'n': case 'q':
          FxLayer.boardRing(g, view.layout, centre, SQUARE * 0.55, Math.max(1.5, S * 0.06), fx.color, 0.9);
          FxLayer.boardRing(g, view.layout, centre, SQUARE * 0.4, Math.max(1, S * 0.035), fx.glow, 0.8);
          break;
        case 'b':
          FxLayer.glow(g, v?.centre ?? toScreen(view, centre), S * 0.45, fx.color, 0.9);
          break;
        case 'r':
          FxLayer.boardSquare(g, view.layout, centre, SQUARE * 0.6, Math.max(1.5, S * 0.06), fx.color, 0.9);
          FxLayer.boardSquare(g, view.layout, centre, SQUARE * 0.42, Math.max(1, S * 0.035), fx.glow, 0.8);
          break;
        case 'k':
          FxLayer.boardCrown(g, view.layout, centre, SQUARE * 0.45, Math.max(1.5, S * 0.05), fx.color, 0.9);
          break;
      }
    });
  } });
  return 400;
}

/* ------------------------------------------------------------------------------------------ */
/* Promotion, check, checkmate                                                                 */
/* ------------------------------------------------------------------------------------------ */

/** A crystal flash in the side's colour; the pawn sprite is swapped for the new piece mid-flash. */
function promotionFlash(tl: Timeline, mv: CommittedMove, ctx: PlanContext, m: Mover, start: number): number {
  const { view } = ctx;
  const side = SIDE_FLASH[mv.color];
  const newKey = spriteKey(mv.color, mv.promotion!);
  let swapped = false;
  const swap = () => {
    if (swapped) return;
    swapped = true;
    m.e.key = newKey;
    m.e.el.src = spriteUrl(newKey, view.density);
    m.e.el.dataset.piece = newKey;
  };
  at(tl, start, () => ctx.cue('promotion'));
  const dur = 300;
  tl.add({ start, duration: dur, update: (t) => {
    if (ctx.reducedMotion || t >= 0.5) swap();
    const p = view.pose(m.e, m.b, { zBias: 1, filter: t < 1 ? `brightness(${(1 + 0.8 * Math.sin(Math.PI * t)).toFixed(3)})` : '' });
    if (t >= 1) return;
    const k = ctx.reducedMotion ? 0.8 : Math.sin(Math.PI * t);
    const c = bodyCentre(view, m.e.key, p);
    view.fx.draw((g) => {
      FxLayer.glow(g, c, m.S * (0.35 + 0.5 * k), side.color, k);
      FxLayer.boardRing(g, view.layout, m.b, SQUARE * (0.35 + (ctx.reducedMotion ? 0.1 : 0.2 * t)), Math.max(1.5, m.S * 0.05), side.glow, k);
    });
  } });
  return start + dur;
}

/** Square of `color`'s king in a FEN. */
export function kingSquareInFen(fen: string, color: Color): Square | null {
  const rows = fen.split(' ')[0].split('/');
  const target = color === 'w' ? 'K' : 'k';
  for (let r = 0; r < 8; r++) {
    let f = 0;
    for (const ch of rows[r]) {
      if (/\d/.test(ch)) f += Number(ch);
      else { if (ch === target) return `${'abcdefgh'[f]}${8 - r}` as Square; f++; }
    }
  }
  return null;
}

/** Check: a red ring pulses under the king. Checkmate: the king glows red and the frame washes red. */
function checkEffects(tl: Timeline, mv: CommittedMove, ctx: PlanContext, start: number): { end: number; label?: string } {
  const { view } = ctx;
  const mate = mv.san.endsWith('#');
  const check = mate || mv.san.endsWith('+');
  if (!check) {
    if (mv.result) { at(tl, start, () => ctx.cue('game-end')); return { end: start, label: 'game-end' }; }
    return { end: start };
  }
  const sq = kingSquareInFen(mv.afterFen, mv.color === 'w' ? 'b' : 'w');
  if (!sq) return { end: start };
  const centre = view.texCentre(sq);
  const king = view.entry(sq);
  const S = king ? view.placement(king.key, sq).squareWidth : 40;
  if (!mate) {
    at(tl, start, () => ctx.cue('check'));
    const dur = ctx.reducedMotion ? 400 : 500;
    tl.add({ start, duration: dur, update: (t) => {
      if (t >= 1) return;
      const ph = ctx.reducedMotion ? 0.5 : (t * 2) % 1;
      view.fx.draw((g) => FxLayer.boardRing(g, view.layout, centre, SQUARE * (0.35 + 0.25 * ph), Math.max(1.5, S * 0.06), CHECK_RED, ctx.reducedMotion ? 0.9 : 1 - ph));
    } });
    return { end: start + dur, label: 'check' };
  }
  at(tl, start, () => ctx.cue('game-end'));
  const dur = 600;
  tl.add({ start, duration: dur, update: (t) => {
    const k = ctx.reducedMotion ? 1 : Math.min(1, t / 0.3);
    if (king) {
      const p = view.placement(king.key, sq);
      king.el.style.filter = t < 1 ? `drop-shadow(0 0 ${(6 * k).toFixed(1)}px ${CHECK_RED}) brightness(${(1 - 0.15 * k).toFixed(3)})` : '';
      if (t < 1) view.fx.draw((g) => FxLayer.glow(g, bodyCentre(view, king.key, p), S * 0.6, CHECK_RED, 0.45 * k));
    }
    if (t < 1) view.fx.drawOver((g) => FxLayer.frameWash(g, view.layout, '#8a0d0d', 0.35 * k));
    if (t < 1) view.fx.draw((g) => FxLayer.boardRing(g, view.layout, centre, SQUARE * 0.5, Math.max(1.5, S * 0.06), CHECK_RED, 0.9 * k));
  } });
  return { end: start + dur, label: 'checkmate' };
}

export { withAlpha };

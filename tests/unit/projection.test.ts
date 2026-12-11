import { describe, expect, it } from 'vitest';
import {
  ALL_SQUARES, DEFAULT_CAMERA, SQUARE, applyH, computeLayout, screenToSquare, squareCentre, squareOnScreen,
} from '../../src/board/projection';

const cam = { ...DEFAULT_CAMERA, maxAnchorHeightRatio: 1.87 };

describe('projection and hit-testing', () => {
  for (const [w, h] of [[360, 330], [390, 360], [1140, 850]] as const) {
    for (const o of ['w', 'b'] as const) {
      it(`every square centre maps back to itself at ${w}x${h}, orientation ${o}`, () => {
        const l = computeLayout(w, h, cam);
        for (const sq of ALL_SQUARES) {
          const { centre } = squareOnScreen(l, sq, o);
          expect(screenToSquare(l, centre.x, centre.y, o)).toBe(sq);
        }
      });
    }
  }

  it('points 45% of a square from the centre still resolve to that square', () => {
    const l = computeLayout(360, 330, cam);
    for (const sq of ALL_SQUARES) {
      const c = squareCentre(sq, 'w');
      for (const [dx, dy] of [[-0.45, 0], [0.45, 0], [0, -0.45], [0, 0.45]]) {
        const p = applyH(l.H, c.x + dx * SQUARE, c.y + dy * SQUARE);
        expect(screenToSquare(l, p.x, p.y, 'w')).toBe(sq);
      }
    }
  });

  it('far-rank squares are at least 24 x 24 CSS px at 360 px wide (WCAG 2.2 target size)', () => {
    const l = computeLayout(356, 100000, cam);
    const fitted = computeLayout(356, l.contentHeightForWidth, cam);
    for (const sq of ['a8', 'd8', 'h8'] as const) {
      const c = squareCentre(sq, 'w');
      const top = applyH(fitted.H, c.x, c.y - SQUARE / 2), bottom = applyH(fitted.H, c.x, c.y + SQUARE / 2);
      expect(bottom.y - top.y).toBeGreaterThanOrEqual(24);
      expect(squareOnScreen(fitted, sq, 'w').squareWidth).toBeGreaterThanOrEqual(24);
    }
  });

  it('flipping maps a1 to where h8 was', () => {
    const l = computeLayout(800, 700, cam);
    const a = squareOnScreen(l, 'a1', 'b').centre, b = squareOnScreen(l, 'h8', 'w').centre;
    expect(a.x).toBeCloseTo(b.x, 6);
    expect(a.y).toBeCloseTo(b.y, 6);
  });

  it('outside the playing area resolves to no square', () => {
    const l = computeLayout(800, 700, cam);
    const p = applyH(l.H, 20, 20);
    expect(screenToSquare(l, p.x, p.y, 'w')).toBeNull();
  });
});

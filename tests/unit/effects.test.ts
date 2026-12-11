import { describe, expect, it } from 'vitest';
import { fragmentPolygons } from '../../src/anim/fxLayer';
import { kingSquareInFen, motionFor } from '../../src/anim/plans';

const area = (poly: { x: number; y: number }[]) =>
  Math.abs(poly.reduce((s, p, i) => { const q = poly[(i + 1) % poly.length]; return s + p.x * q.y - q.x * p.y; }, 0)) / 2;

describe('sprite fragments', () => {
  for (const mode of ['chips', 'shards', 'blocks'] as const) {
    it(`${mode} cover the whole sprite exactly once`, () => {
      const polys = fragmentPolygons(mode);
      expect(polys.length).toBeGreaterThan(10);
      expect(polys.reduce((s, p) => s + area(p), 0)).toBeCloseTo(1, 6);
      for (const p of polys) for (const v of p) { expect(v.x).toBeGreaterThanOrEqual(0); expect(v.x).toBeLessThanOrEqual(1); }
    });
  }
});

describe('kingSquareInFen', () => {
  it('finds both kings', () => {
    expect(kingSquareInFen('6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1', 'b')).toBe('g8');
    expect(kingSquareInFen('6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1', 'w')).toBe('e1');
  });
});

describe('movement styles', () => {
  const a = { x: 100, y: 900 }, b = { x: 324, y: 676 };
  for (const piece of ['p', 'n', 'b', 'r', 'q', 'k'] as const) {
    it(`${piece}: starts on the from square, ends at rest on the to square`, () => {
      const m = motionFor(piece, a, b, { mFrom: false, mTo: true, dirSign: 1, S: 50 });
      expect(m.dur).toBeGreaterThan(200);
      expect(m.dur).toBeLessThanOrEqual(piece === 'n' ? 800 : 700);
      const s = m.at(0), e = m.at(1);
      expect(s.tex).toEqual(a);
      expect(e.tex.x).toBeCloseTo(b.x, 6); expect(e.tex.y).toBeCloseTo(b.y, 6);
      expect(e.pose.lift ?? 0).toBeCloseTo(0, 6);
      expect(e.pose.rotate ?? 0).toBeCloseTo(0, 6);
      expect(e.pose.scaleX ?? 1).toBeCloseTo(1, 6);
      expect(e.pose.scaleY ?? 1).toBeCloseTo(1, 6);
    });
  }
  it('a knight leaps (lift near 0.9 square at mid-flight) and ends facing its travel direction', () => {
    const m = motionFor('n', a, b, { mFrom: false, mTo: true, dirSign: -1, S: 50 });
    expect(m.at(0.54).pose.lift).toBeGreaterThan(45);
    expect(m.at(0.03).pose.mirror).toBe(false);
    expect(m.at(0.5).pose.mirror).toBe(true);
    expect(m.at(1).pose.mirror).toBe(true);
  });
});

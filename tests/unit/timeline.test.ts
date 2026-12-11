import { describe, expect, it } from 'vitest';
import { Timeline, type Clock } from '../../src/anim/timeline';

function fakeClock() {
  let t = 0;
  let next: ((n: number) => void) | null = null;
  const clock: Clock = { now: () => t, request: (cb) => { next = cb; return 1; }, cancel: () => { next = null; } };
  return { clock, advance(ms: number) { t += ms; const cb = next; next = null; cb?.(t); } };
}

describe('Timeline lifecycle', () => {
  it('runs tracks in time and finishes', async () => {
    const c = fakeClock();
    const seen: number[] = [];
    const tl = new Timeline(c.clock).add({ start: 100, duration: 100, update: (t) => seen.push(t) });
    const p = tl.play();
    c.advance(50); c.advance(100); c.advance(100);
    expect(await p).toBe('finished');
    expect(seen).toEqual([0.5, 1]);
  });

  it('skip applies every unfinished track at progress 1, in end-time order', async () => {
    const c = fakeClock();
    const log: string[] = [];
    const tl = new Timeline(c.clock)
      .add({ start: 0, duration: 400, update: (t) => log.push(`late:${t}`) })
      .add({ start: 0, duration: 100, update: (t) => log.push(`early:${t}`) });
    const p = tl.play();
    log.length = 0;
    tl.skip();
    expect(await p).toBe('skipped');
    expect(log).toEqual(['early:1', 'late:1']);
    c.advance(1000); // no frames after skip
    expect(log).toHaveLength(2);
  });

  it('cancel stops without any further update', async () => {
    const c = fakeClock();
    let calls = 0;
    const tl = new Timeline(c.clock).add({ start: 0, duration: 100, update: () => { calls++; } });
    const p = tl.play();
    const before = calls;
    tl.cancel();
    c.advance(200);
    expect(await p).toBe('cancelled');
    expect(calls).toBe(before);
    tl.skip(); // no effect once ended
    expect(calls).toBe(before);
  });

  it('timeScale stretches every track; zero makes the plan instant', async () => {
    const c = fakeClock();
    const slow = new Timeline(c.clock, 2).add({ start: 50, duration: 100, update: () => {} });
    expect(slow.duration).toBe(300);
    const instant = new Timeline(c.clock, 0).add({ start: 50, duration: 100, update: () => {} });
    expect(await instant.play()).toBe('finished');
  });
});

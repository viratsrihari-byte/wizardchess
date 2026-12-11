import { expect, test, type Page } from '@playwright/test';
import { BLACK_QUEEN_CAPTURE, WHITE_QUEEN_CAPTURE } from '../fixtures/games';
import { expectBoardMatchesEngine, fen, history, hook, openGame, tapSquare, waitSettled, menuClick } from './helpers';

type Case = typeof WHITE_QUEEN_CAPTURE;

async function startCapture(page: Page, c: Case, timeScale: number): Promise<void> {
  await hook(page, (h) => h.setTimeScale(1));
  await page.evaluate(([f, k]) => {
    const h = (window as unknown as { __wizardChess: { loadFen(f: string): void; setTimeScale(k: number): void } }).__wizardChess;
    h.loadFen(f as string); h.setTimeScale(k as number);
  }, [c.fen, timeScale] as const);
  await tapSquare(page, c.from);
  await tapSquare(page, c.to);
}

/** The finisher is visual only: after it, the engine, the sprites and the effects canvas must agree. */
async function expectCleanResult(page: Page, c: Case): Promise<void> {
  await waitSettled(page);
  expect(await history(page)).toEqual([c.san]);
  await expectBoardMatchesEngine(page);
  expect(await hook(page, (h) => h.fxEmpty())).toBe(true);
  await expect(page.locator(`.bv-piece[data-square="${c.to}"]`)).toHaveAttribute('data-piece', c === WHITE_QUEEN_CAPTURE ? 'w-queen' : 'b-queen');
}

test.beforeEach(async ({ page }) => { await openGame(page); });

for (const c of [WHITE_QUEEN_CAPTURE, BLACK_QUEEN_CAPTURE]) {
  const side = c === WHITE_QUEEN_CAPTURE ? 'white' : 'black';

  test(`${side} queen finisher plays fully and leaves a clean board`, async ({ page }) => {
    await startCapture(page, c, 1);
    expect(await hook(page, (h) => h.animating())).toBe(true);
    // Mid-finisher, the effects canvas is drawing something.
    await page.waitForTimeout(450);
    expect(await hook(page, (h) => h.fxEmpty())).toBe(false);
    await expectCleanResult(page, c);
  });

  test(`${side} queen finisher: skip mid-way`, async ({ page }) => {
    await startCapture(page, c, 4);
    await page.waitForTimeout(700);
    expect(await hook(page, (h) => h.animating())).toBe(true);
    await tapSquare(page, 'a4');
    expect(await hook(page, (h) => h.animating())).toBe(false);
    await expectCleanResult(page, c);
    await expect(page.locator('.hl-selected')).toHaveCount(0); // the skipping tap selected nothing
  });

  test(`${side} queen finisher: New Game mid-way`, async ({ page }) => {
    await startCapture(page, c, 4);
    await page.waitForTimeout(900);
    expect(await hook(page, (h) => h.animating())).toBe(true);
    await menuClick(page, '.btn-new');
    await page.locator('.dialog-confirm .btn-confirm').click();
    await page.waitForTimeout(4500); // longer than the slowed finisher: nothing stale may reappear
    expect(await history(page)).toEqual([]);
    expect(await fen(page)).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    await expectBoardMatchesEngine(page);
    expect(await hook(page, (h) => h.fxEmpty())).toBe(true);
  });

  test(`${side} queen finisher: Flip mid-way`, async ({ page }) => {
    await startCapture(page, c, 4);
    await page.waitForTimeout(800);
    await menuClick(page, '.btn-flip');
    await expectCleanResult(page, c);
    expect(await hook(page, (h) => h.orientation())).toBe('b');
  });
}

test('reduced motion: queen capture shows the still ring and lands at once', async ({ page }) => {
  await menuClick(page, '.btn-motion');
  await expect(page.locator('.btn-motion')).toHaveAttribute('aria-pressed', 'true');
  await startCapture(page, WHITE_QUEEN_CAPTURE, 1);
  await page.waitForTimeout(150);
  expect(await hook(page, (h) => h.fxEmpty())).toBe(false); // the emblem ring is showing
  await expectCleanResult(page, WHITE_QUEEN_CAPTURE);
});

test('50 runs of rapid taps during the queen finisher never break the board', async ({ page }) => {
  test.setTimeout(240_000);
  for (let run = 0; run < 50; run++) {
    const c = run % 2 ? BLACK_QUEEN_CAPTURE : WHITE_QUEEN_CAPTURE;
    await startCapture(page, c, 1);
    await tapSquare(page, c.to); // double tap on the target
    const extra = run % 5;       // 0 to 4 more taps at random squares during or after the finisher
    for (let i = 0; i < extra; i++) await tapSquare(page, ['e2', 'd7', 'a1', 'h8', c.from][i]);
    await waitSettled(page);
    expect(await history(page), `run ${run}`).toEqual([c.san]);
    await expectBoardMatchesEngine(page);
    expect(await hook(page, (h) => h.fxEmpty())).toBe(true);
  }
});

import { expect, test } from '@playwright/test';
import { Chess } from 'chess.js';
import { PROMOTION_FEN, SAMPLE_A, SAMPLE_A_FINAL_FEN } from '../fixtures/games';
import { expectBoardMatchesEngine, fen, history, hook, isTouch, openGame, playSan, tapSquare, waitSettled, menuClick } from './helpers';

test.beforeEach(async ({ page }) => { await openGame(page); });

test('sample game A plays through the UI to checkmate', async ({ page }) => {
  for (const [i, san] of SAMPLE_A.entries()) {
    await playSan(page, san);
    expect(await history(page)).toHaveLength(i + 1);
  }
  expect(await history(page)).toEqual(SAMPLE_A);
  expect(await fen(page)).toBe(SAMPLE_A_FINAL_FEN);
  expect(await hook(page, (h) => h.result())).toEqual({ winner: 'w', reason: 'checkmate' });
  await expect(page.locator('.dialog-result')).toBeVisible();
  await expect(page.locator('.dialog-result .dialog-title')).toHaveText('White wins');
  await expect(page.locator('.dialog-result')).toBeInViewport({ ratio: 1 });
  await page.locator('.btn-result-close').click();
  await expect(page.locator('.bv-piece[data-square="a6"][data-piece="b-king"]')).toHaveCount(1); // mated king stays
  await expectBoardMatchesEngine(page);
});

for (const piece of ['q', 'r', 'b', 'n'] as const) {
  test(`promotion chooser: capture-promote to ${piece}`, async ({ page }) => {
    await hook(page, (h) => h.loadFen('1n5k/P7/8/8/8/8/8/K7 w - - 0 1'));
    await tapSquare(page, 'a7');
    await tapSquare(page, 'b8');
    await expect(page.locator('.dialog-promotion')).toBeInViewport({ ratio: 1 });
    expect(await history(page)).toEqual([]); // nothing is played until a piece is chosen
    await page.locator(`.promo-${piece}`).click();
    await waitSettled(page);
    const names = { q: 'queen', r: 'rook', b: 'bishop', n: 'knight' };
    expect(await history(page)).toEqual([`axb8=${piece.toUpperCase()}${piece === 'q' || piece === 'r' ? '+' : ''}`]);
    await expect(page.locator(`.bv-piece[data-square="b8"][data-piece="w-${names[piece]}"]`)).toHaveCount(1);
    await expectBoardMatchesEngine(page);
  });
}

test('cancelling the promotion chooser changes nothing', async ({ page }) => {
  await hook(page, (h) => h.loadFen('1n5k/P7/8/8/8/8/8/K7 w - - 0 1'));
  const before = await fen(page);
  await tapSquare(page, 'a7');
  await tapSquare(page, 'b8');
  await page.locator('.dialog-promotion .btn-cancel').click();
  expect(await fen(page)).toBe(before);
  expect(await history(page)).toEqual([]);
  await expectBoardMatchesEngine(page);
  expect(PROMOTION_FEN).toBe('1n5k/P7/8/8/8/8/8/K7 w - - 0 1');
});

test('illegal moves leave the position and move history unchanged', async ({ page }) => {
  await playSan(page, 'e4');
  await playSan(page, 'e5');
  const before = await fen(page);
  const beforeHistory = await history(page);
  await tapSquare(page, 'd2'); await tapSquare(page, 'd5');  // pawn cannot jump three
  await tapSquare(page, 'g1'); await tapSquare(page, 'g3');  // knight cannot go straight
  await tapSquare(page, 'e8'); await tapSquare(page, 'e7');  // not Black's turn
  await tapSquare(page, 'e1'); await tapSquare(page, 'e3');  // king cannot jump
  // Drag a pawn backwards and drop it.
  const from = await hook(page, (h) => h.squareToClient('f2'));
  const to = await hook(page, (h) => h.squareToClient('f1'));
  if (!(await isTouch(page))) {
    await page.mouse.move(from.x, from.y); await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 }); await page.mouse.up();
  }
  await waitSettled(page);
  expect(await fen(page)).toBe(before);
  expect(await history(page)).toEqual(beforeHistory);
  await expectBoardMatchesEngine(page);
});

test('drag and drop plays a move', async ({ page }) => {
  test.skip(await isTouch(page), 'mouse drag on desktop only');
  const a = await hook(page, (h) => h.squareToClient('g1'));
  const b = await hook(page, (h) => h.squareToClient('f3'));
  await page.mouse.move(a.x, a.y); await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 10 }); await page.mouse.up();
  await waitSettled(page);
  expect(await history(page)).toEqual(['Nf3']);
  await expectBoardMatchesEngine(page);
});

test('rapid taps: a double tap plays once, taps during the move skip it', async ({ page }) => {
  await tapSquare(page, 'e2');
  await tapSquare(page, 'e4');
  expect(await hook(page, (h) => h.animating())).toBe(true);
  await tapSquare(page, 'e4'); // second tap of a double tap: skips the slide, plays nothing
  expect(await hook(page, (h) => h.animating())).toBe(false);
  for (let i = 0; i < 6; i++) await tapSquare(page, 'e4'); // White's pawn on Black's turn: never selects
  await waitSettled(page);
  expect(await history(page)).toEqual(['e4']);
  await expect(page.locator('.hl-selected')).toHaveCount(0);
  await expectBoardMatchesEngine(page);
});

test('New Game during a move restores the start position', async ({ page }) => {
  await playSan(page, 'e4');
  await playSan(page, 'd5');
  await tapSquare(page, 'e4');
  await tapSquare(page, 'd5'); // capture starts animating
  expect(await hook(page, (h) => h.animating())).toBe(true);
  await menuClick(page, '.btn-new');
  await page.locator('.dialog-confirm .btn-confirm').click();
  await waitSettled(page);
  expect(await fen(page)).toBe(new Chess().fen());
  expect(await history(page)).toEqual([]);
  await page.waitForTimeout(600); // any stale animation callback would have fired by now
  await expectBoardMatchesEngine(page);
});

test('Flip during a move keeps the final board correct', async ({ page }) => {
  await tapSquare(page, 'g1');
  await tapSquare(page, 'f3');
  expect(await hook(page, (h) => h.animating())).toBe(true);
  await menuClick(page, '.btn-flip');
  await waitSettled(page);
  expect(await hook(page, (h) => (h as unknown as { orientation(): string }).orientation())).toBe('b');
  expect(await history(page)).toEqual(['Nf3']);
  await expectBoardMatchesEngine(page);
  await playSan(page, 'e5'); // input still resolves correctly when flipped
  expect(await history(page)).toEqual(['Nf3', 'e5']);
});

test('every white piece square is selectable by tapping its centre, and a tap anywhere on a figure selects that piece', async ({ page }) => {
  for (const sq of ['a1', 'b1', 'c1', 'd1', 'e1', 'f1', 'g1', 'h1', 'a2', 'b2', 'c2', 'd2', 'e2', 'f2', 'g2', 'h2']) {
    await tapSquare(page, sq);
    await expect(page.locator('.hl-selected')).toHaveAttribute('data-square', sq);
    await tapSquare(page, sq); // deselect
  }
  // Each figure stands inside its own square, so its head (the king's crown) belongs to that square too.
  for (const sq of ['e1', 'd1', 'a1', 'g1', 'e2']) {
    const box = await page.locator(`.bv-piece[data-square="${sq}"]`).boundingBox();
    const x = box!.x + box!.width / 2, y = box!.y + box!.height * 0.15;
    if (await isTouch(page)) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y);
    await expect(page.locator('.hl-selected')).toHaveAttribute('data-square', sq);
    await tapSquare(page, sq); // deselect
  }
});

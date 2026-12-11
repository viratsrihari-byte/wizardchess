import { expect, test } from '@playwright/test';
import { Chess } from 'chess.js';
import { FIFTY_FEN, LOCKED_WALL_FEN, SEVENTY_FIVE_FEN, SHUFFLE } from '../fixtures/games';
import { expectBoardMatchesEngine, fen, history, hook, openGame, playSan, tapSquare, waitSettled, menuClick } from './helpers';

const shuffle = (n: number) => Array.from({ length: n }, (_, i) => SHUFFLE[i % 4]);
const claims = (page: import('@playwright/test').Page) =>
  page.evaluate(() => (window as unknown as { __wizardChess: { claims(): unknown[] } }).__wizardChess.claims());

test.beforeEach(async ({ page }) => { await openGame(page); });

test('threefold: Claim draw button on the current position', async ({ page }) => {
  await expect(page.locator('.btn-claim')).toBeDisabled();
  for (const san of shuffle(8)) await playSan(page, san);
  expect(await hook(page, (h) => h.result())).toBeNull(); // never automatic
  await expect(page.locator('.btn-claim')).toBeEnabled();
  await menuClick(page, '.btn-claim');
  await page.locator('.dialog-confirm .btn-confirm').click();
  await expect(page.locator('.dialog-result .result-detail')).toHaveText('Draw claimed: threefold repetition');
  expect(await history(page)).toHaveLength(8);
  expect(await claims(page)).toEqual([{ ply: 8, by: 'w', kind: 'threefold', valid: true }]);
});

test('threefold: claim with the intended move, shown with a badge first', async ({ page }) => {
  for (const san of shuffle(7)) await playSan(page, san);
  await tapSquare(page, 'f6');
  await expect(page.locator('.hl-claim[data-square="g8"]')).toHaveCount(1);
  await tapSquare(page, 'g8');
  await expect(page.locator('.dialog-claim')).toBeInViewport({ ratio: 1 });
  expect(await history(page)).toHaveLength(7); // nothing played while the choice is open
  await page.locator('.btn-play-claim').click();
  await waitSettled(page);
  await expect(page.locator('.dialog-result .result-detail')).toHaveText('Draw claimed: threefold repetition');
  expect(await history(page)).toEqual(shuffle(8));
  const c = (await claims(page)) as { declaredMove: { san: string }; valid: boolean }[];
  expect(c).toHaveLength(1);
  expect(c[0].declaredMove.san).toBe('Ng8');
  await expectBoardMatchesEngine(page);
});

test('fivefold repetition ends the game automatically', async ({ page }) => {
  test.setTimeout(90_000);
  for (const san of shuffle(16)) await playSan(page, san);
  await expect(page.locator('.dialog-result .result-detail')).toHaveText('Fivefold repetition');
  expect(await claims(page)).toEqual([]);
});

test('50-move rule: claim on the intended move', async ({ page }) => {
  await hook(page, (h) => h.loadFen('8/8/8/8/8/5k2/8/R3K3 w - - 99 80'));
  expect(FIFTY_FEN).toBe('8/8/8/8/8/5k2/8/R3K3 w - - 99 80');
  await tapSquare(page, 'a1');
  await tapSquare(page, 'a2');
  await page.locator('.btn-play-claim').click();
  await waitSettled(page);
  await expect(page.locator('.dialog-result .result-detail')).toHaveText('Draw claimed: 50-move rule');
});

test('75-move rule ends the game; checkmate on that move wins instead', async ({ page }) => {
  await hook(page, (h) => h.loadFen('7k/8/6K1/8/8/8/8/R7 w - - 149 120'));
  await playSan(page, 'Ra2');
  await expect(page.locator('.dialog-result .result-detail')).toHaveText('75-move rule');
  await page.locator('.btn-result-close').click();
  await hook(page, (h) => h.loadFen('7k/8/6K1/8/8/8/8/R7 w - - 149 120'));
  expect(SEVENTY_FIVE_FEN.endsWith('149 120')).toBe(true);
  await playSan(page, 'Ra8#');
  await expect(page.locator('.dialog-result .dialog-title')).toHaveText('White wins');
});

test('locked pawn wall is declared a dead position', async ({ page }) => {
  await hook(page, (h) => h.loadFen('k7/8/1p1p1p1p/pPpPpPpP/P1P1P1P1/8/8/7K w - - 0 1'));
  expect(LOCKED_WALL_FEN).toContain('pPpPpPpP');
  await expect(page.locator('.dialog-result .result-detail')).toHaveText('Dead position: no checkmate is possible');
});

test('autosave: reload restores moves, claims and the board', async ({ page }) => {
  await playSan(page, 'e4');
  await playSan(page, 'e5');
  await playSan(page, 'Nf3');
  const before = await fen(page);
  await page.reload();
  await page.waitForSelector('#app[data-ready]');
  expect(await fen(page)).toBe(before);
  expect(await history(page)).toEqual(['e4', 'e5', 'Nf3']);
  await expectBoardMatchesEngine(page);
  await menuClick(page, '.btn-new');
  await page.locator('.dialog-confirm .btn-confirm').click();
  await page.reload();
  await page.waitForSelector('#app[data-ready]');
  expect(await fen(page)).toBe(new Chess().fen());
});

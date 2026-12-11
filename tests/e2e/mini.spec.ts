import { expect, test, type Page } from '@playwright/test';
import { Chess } from 'chess.js';
import { fen, history, hook, openGame, playSan, menuClick, waitSettled } from './helpers';

const NAMES = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' } as const;

/** The 2D board must show exactly the pieces of `fenStr`, square by square. */
async function expectMiniShows(page: Page, fenStr: string): Promise<void> {
  const expected = new Chess(fenStr).board().flat().filter(Boolean).map((p) => `${p!.square}:${p!.color}-${NAMES[p!.type]}`).sort();
  const drawn = (await page.$$eval('.mini-grid .mini-sq', (els) => els.flatMap((e) => {
    const p = e.querySelector<HTMLElement>('.mini-piece');
    return p ? [`${(e as HTMLElement).dataset.square}:${p.dataset.piece}`] : [];
  }))).sort();
  expect(drawn).toEqual(expected);
}

test.beforeEach(async ({ page }) => { await openGame(page); await hook(page, (h) => h.setTimeScale(0)); });

test('2D board follows the game, steps back through moves, and returns to the live game', async ({ page }) => {
  await expectMiniShows(page, await fen(page));
  const sans = ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Bxc6', 'dxc6'];
  const fens: string[] = [await fen(page)];
  for (const san of sans) { await playSan(page, san); fens.push(await fen(page)); }
  await expectMiniShows(page, fens[8]);
  await expect(page.locator('.mini-caption')).toHaveText('4… dxc6');
  await expect(page.locator('.mini-sq.mini-last')).toHaveCount(2);
  // Captured pieces: White took a knight, Black took a bishop.
  await expect(page.locator('.mini-captured .mini-piece')).toHaveCount(2);

  await page.locator('.mini-prev').click();
  await page.locator('.mini-prev').click();
  await expectMiniShows(page, fens[6]);
  await expect(page.locator('.mini-caption')).toHaveText('3… a6');
  await expect(page.locator('.mini')).toHaveClass(/reviewing/);
  // Reviewing never changes the game.
  expect(await history(page)).toEqual(sans);
  expect(await fen(page)).toBe(fens[8]);

  await page.locator('.mini-first').click();
  await expectMiniShows(page, fens[0]);
  await expect(page.locator('.mini-caption')).toHaveText('Start');
  await page.locator('.mini-next').click();
  await expectMiniShows(page, fens[1]);

  // A new move takes the diagram back to the live game.
  await playSan(page, 'O-O');
  await expectMiniShows(page, await fen(page));
  await expect(page.locator('.mini')).not.toHaveClass(/reviewing/);
  await expect(page.locator('.mini-live')).toHaveText('Live');

  await page.locator('.mini-prev').click();
  await page.locator('.mini-live').click();
  await expectMiniShows(page, await fen(page));
});

test('2D board turns with Flip and resets on New Game', async ({ page }) => {
  await playSan(page, 'e4');
  await expect(page.locator('.mini-grid .mini-sq').first()).toHaveAttribute('data-square', 'a8');
  await menuClick(page, '.btn-flip');
  await expect(page.locator('.mini-grid .mini-sq').first()).toHaveAttribute('data-square', 'h1');
  await expectMiniShows(page, await fen(page));
  await menuClick(page, '.btn-flip');
  await menuClick(page, '.btn-new');
  await page.locator('.dialog-confirm .btn-confirm').click();
  await expectMiniShows(page, 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  await expect(page.locator('.mini-caption')).toHaveText('Start');
});

test('controls live in a gear menu that opens and closes', async ({ page }) => {
  await openGame(page);
  const menu = page.locator('#game-menu');
  await expect(menu).toBeHidden();
  await page.locator('.btn-menu').click();
  await expect(menu).toBeVisible();
  await expect(page.locator('.btn-menu')).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await page.locator('.btn-menu').click();
  await page.locator('.title').click();
  await expect(menu).toBeHidden();
  await menuClick(page, '.btn-flip');
  await expect(menu).toBeHidden();
  expect(await hook(page, (h) => h.orientation())).toBe('b');
});

test('moves can be played on the 2D board and show on the 3D board', async ({ page }) => {
  await openGame(page);
  const mini = (sq: string) => page.locator(`.mini-grid .mini-sq[data-square="${sq}"]`);
  await mini('e2').click();
  await expect(mini('e2')).toHaveClass(/mini-selected/);
  await expect(mini('e4')).toHaveClass(/mini-target/);
  await expect(page.locator('.hl-selected')).toHaveAttribute('data-square', 'e2'); // the 3D board shows it too
  await mini('e4').click();
  await waitSettled(page);
  expect(await history(page)).toEqual(['e4']);
  await expect(page.locator('.bv-piece[data-square="e4"]')).toHaveAttribute('data-piece', 'w-pawn');
  await expect(page.locator('.bv-piece[data-square="e2"]')).toHaveCount(0);
  // Black answers on the 2D board; a tap on an empty square or the other side's piece only deselects.
  await mini('e1').click();
  await expect(page.locator('.mini-selected')).toHaveCount(0);
  await mini('g8').click();
  await mini('f6').click();
  await waitSettled(page);
  expect(await history(page)).toEqual(['e4', 'Nf6']);
  await expect(page.locator('.bv-piece[data-square="f6"]')).toHaveAttribute('data-piece', 'b-knight');
  // While reviewing an earlier move, a tap returns to the live game and plays nothing.
  await page.locator('.mini-prev').click();
  await mini('d2').click();
  await expect(page.locator('.mini')).not.toHaveClass(/reviewing/);
  await expect(page.locator('.mini-selected')).toHaveCount(0);
  expect(await history(page)).toEqual(['e4', 'Nf6']);
});

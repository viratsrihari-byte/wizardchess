import { expect, test, type Page } from '@playwright/test';
import { expectBoardMatchesEngine, fen, history, hook, openGame, playSan, tapSquare, waitSettled, menuClick } from './helpers';

type W = { __wizardChess: Record<string, (...a: unknown[]) => unknown> };
const call = (page: Page, name: string, ...args: unknown[]) =>
  page.evaluate(([n, a]) => (window as unknown as W).__wizardChess[n as string](...(a as unknown[])), [name, args] as const);

interface Case { piece: string; side: 'white' | 'black'; fen: string; from: string; to: string; san: string; sprite: string }

/** One capture per piece type and colour; enough material is left that the game goes on. */
const CAPTURES: Case[] = [
  { piece: 'p', side: 'white', fen: '4k3/8/8/3n4/4P3/8/8/R3K3 w - - 0 1', from: 'e4', to: 'd5', san: 'exd5', sprite: 'w-pawn' },
  { piece: 'p', side: 'black', fen: 'r3k3/8/8/8/3p4/4N3/8/4K3 b - - 0 1', from: 'd4', to: 'e3', san: 'dxe3', sprite: 'b-pawn' },
  { piece: 'n', side: 'white', fen: '4k3/8/8/4b3/8/5N2/8/R3K3 w - - 0 1', from: 'f3', to: 'e5', san: 'Nxe5', sprite: 'w-knight' },
  { piece: 'n', side: 'black', fen: 'r3k3/8/2n5/8/1B6/8/8/4K3 b - - 0 1', from: 'c6', to: 'b4', san: 'Nxb4', sprite: 'b-knight' },
  { piece: 'b', side: 'white', fen: '4k3/8/8/6r1/8/8/8/R1B1K3 w - - 0 1', from: 'c1', to: 'g5', san: 'Bxg5', sprite: 'w-bishop' },
  { piece: 'b', side: 'black', fen: 'r1b1k3/8/8/5N2/8/8/8/4K3 b - - 0 1', from: 'c8', to: 'f5', san: 'Bxf5', sprite: 'b-bishop' },
  { piece: 'r', side: 'white', fen: '4k3/8/8/n7/8/8/8/R3K3 w - - 0 1', from: 'a1', to: 'a5', san: 'Rxa5', sprite: 'w-rook' },
  { piece: 'r', side: 'black', fen: 'r3k3/8/8/8/8/N7/8/4K2R b - - 0 1', from: 'a8', to: 'a3', san: 'Rxa3', sprite: 'b-rook' },
  { piece: 'k', side: 'white', fen: '4k3/8/8/8/8/8/3p4/R3K3 w - - 0 1', from: 'e1', to: 'd2', san: 'Kxd2', sprite: 'w-king' },
  { piece: 'k', side: 'black', fen: 'r3k3/4P3/8/8/8/8/8/4K3 b - - 0 1', from: 'e8', to: 'e7', san: 'Kxe7', sprite: 'b-king' },
];

async function start(page: Page, c: { fen: string; from: string; to: string }, timeScale = 1): Promise<void> {
  await call(page, 'setTimeScale', 1);
  await call(page, 'loadFen', c.fen);
  await call(page, 'setTimeScale', timeScale);
  await tapSquare(page, c.from);
  await tapSquare(page, c.to);
}

async function expectClean(page: Page, sans: string[]): Promise<void> {
  await waitSettled(page);
  expect(await history(page)).toEqual(sans);
  await expectBoardMatchesEngine(page);
  expect(await hook(page, (h) => h.fxEmpty())).toBe(true);
}

test.beforeEach(async ({ page }) => { await openGame(page); });

for (const c of CAPTURES) {
  test(`${c.side} ${c.piece} finisher draws effects and ends matching the engine`, async ({ page }) => {
    await start(page, c);
    expect(await hook(page, (h) => h.animating())).toBe(true);
    expect(await call(page, 'lastPlan')).toBe(`capture-${c.piece}`);
    await page.waitForFunction(() => !(window as unknown as W).__wizardChess.fxEmpty(), null, { timeout: 2000 });
    await expectClean(page, [c.san]);
    await expect(page.locator(`.bv-piece[data-square="${c.to}"]`)).toHaveAttribute('data-piece', c.sprite);
  });
}

for (const c of CAPTURES.filter((x) => x.side === 'white' && x.piece !== 'q')) {
  test(`${c.piece} finisher: skip, New Game and Flip mid-way leave a clean board`, async ({ page }) => {
    await start(page, c, 4);
    await page.waitForTimeout(500);
    expect(await hook(page, (h) => h.animating())).toBe(true);
    await tapSquare(page, 'h4');
    expect(await hook(page, (h) => h.animating())).toBe(false);
    await expectClean(page, [c.san]);
    await expect(page.locator('.hl-selected')).toHaveCount(0);

    await start(page, c, 4);
    await page.waitForTimeout(600);
    await menuClick(page, '.btn-flip');
    await expectClean(page, [c.san]);
    await menuClick(page, '.btn-flip');

    await start(page, c, 4);
    await page.waitForTimeout(700);
    await menuClick(page, '.btn-new');
    await page.locator('.dialog-confirm .btn-confirm').click();
    await page.waitForTimeout(8000); // longer than the slowed finisher: nothing stale may reappear
    await expectClean(page, []);
    expect(await fen(page)).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  });
}

test('each piece has its own movement style', async ({ page }) => {
  const plans: string[] = [];
  for (const san of ['e4', 'Nf6', 'Bc4', 'e5', 'Qh5', 'Rg8', 'Kf1']) {
    await playSan(page, san);
    plans.push(await call(page, 'lastPlan') as string);
  }
  expect(plans).toEqual(['move-p', 'move-n', 'move-b', 'move-p', 'move-q', 'move-r', 'move-k']);
  await expectBoardMatchesEngine(page);
});

test('knights face the way they travel, also after a flip and a reload', async ({ page }) => {
  expect(await call(page, 'knightMirrored', 'g1')).toBe(false); // unmoved: the art's own facing
  await playSan(page, 'Nf3'); // g -> f: toward the a-file, i.e. screen left for White
  expect(await call(page, 'knightMirrored', 'f3')).toBe(true);
  await expect(page.locator('.bv-piece[data-square="f3"]')).toHaveAttribute('style', /scale\(-1/);
  await playSan(page, 'Nc6'); // b -> c: toward the h-file
  expect(await call(page, 'knightMirrored', 'c6')).toBe(false);
  await menuClick(page, '.btn-flip');
  expect(await call(page, 'knightMirrored', 'f3')).toBe(false); // screen directions swap on a flip
  expect(await call(page, 'knightMirrored', 'c6')).toBe(true);
  await menuClick(page, '.btn-flip');
  await page.reload();
  await page.waitForSelector('#app[data-ready]');
  expect(await call(page, 'knightMirrored', 'f3')).toBe(true); // rebuilt from the saved moves
  await playSan(page, 'Nd4'); // f -> d: still toward the a-file
  expect(await call(page, 'knightMirrored', 'd4')).toBe(true);
  await playSan(page, 'Nxd4');
  expect(await call(page, 'knightMirrored', 'd4')).toBe(false); // c -> d
});

test('castling moves king and rook together', async ({ page }) => {
  await start(page, { fen: 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', from: 'e1', to: 'g1' });
  expect(await call(page, 'lastPlan')).toBe('castle');
  await page.waitForTimeout(250);
  // Mid-way both sprites have left their squares' resting poses.
  await expectClean(page, ['O-O']);
  expect(await call(page, 'sfxLog')).toContain('castle');
});

test('promotion flashes and swaps the sprite; capture-promotion runs the pawn finisher first', async ({ page }) => {
  await start(page, { fen: '4k3/P7/8/8/8/8/8/4K3 w - - 0 1', from: 'a7', to: 'a8' });
  await page.locator('.promo-q').click();
  await waitSettled(page);
  expect(await call(page, 'lastPlan')).toBe('move-p+promotion+check');
  await expect(page.locator('.bv-piece[data-square="a8"]')).toHaveAttribute('data-piece', 'w-queen');
  await expectBoardMatchesEngine(page);

  await start(page, { fen: '1r2k3/P6p/8/8/8/8/8/4K3 w - - 0 1', from: 'a7', to: 'b8' });
  await page.locator('.promo-n').click();
  expect(await call(page, 'lastPlan')).toBe('capture-p+promotion');
  await expectClean(page, ['axb8=N']);
  await expect(page.locator('.bv-piece[data-square="b8"]')).toHaveAttribute('data-piece', 'w-knight');
  expect(await call(page, 'sfxLog')).toContain('promotion');
});

test('en passant: the finisher strikes the pawn on its real square', async ({ page }) => {
  await start(page, { fen: '4k3/8/8/3Pp3/8/8/8/4K3 w - e6 0 1', from: 'd5', to: 'e6' }, 2);
  expect(await call(page, 'lastPlan')).toBe('capture-p');
  // The captured pawn on e5 disappears during the finisher while nothing stands on e6 yet.
  await page.waitForFunction(() => {
    const el = document.querySelector<HTMLElement>('.bv-piece[data-square="e5"]');
    return !!el && el.style.opacity === '0';
  }, null, { timeout: 3000 });
  await expectClean(page, ['dxe6']);
  await expect(page.locator('.bv-piece[data-square="e5"]')).toHaveCount(0);
});

test('check pulses a red ring; checkmate glows, then shows the result', async ({ page }) => {
  await start(page, { fen: '4k3/8/8/8/8/8/8/R3K3 w - - 0 1', from: 'a1', to: 'a8' });
  expect(await call(page, 'lastPlan')).toBe('move-r+check');
  await expectClean(page, ['Ra8+']);
  expect(await call(page, 'sfxLog')).toContain('check');

  await start(page, { fen: '6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1', from: 'a1', to: 'a8' });
  expect(await call(page, 'lastPlan')).toBe('move-r+checkmate');
  await expect(page.locator('.dialog-result')).toHaveCount(0); // not before the mate effect
  await page.waitForFunction(() => {
    const k = document.querySelector<HTMLElement>('.bv-piece[data-square="g8"]');
    return !!k && k.style.filter.includes('drop-shadow');
  }, null, { timeout: 2000 });
  await waitSettled(page);
  await expect(page.locator('.dialog-result')).toBeVisible();
  await expect(page.locator('.bv-piece[data-square="g8"]')).toHaveAttribute('data-piece', 'b-king'); // the king stays
  expect(await hook(page, (h) => h.fxEmpty())).toBe(true);
});

test('reduced motion: every finisher becomes a still emblem', async ({ page }) => {
  await menuClick(page, '.btn-motion');
  for (const c of CAPTURES.filter((x) => x.side === 'white')) {
    await start(page, c);
    expect(await call(page, 'lastPlan')).toBe(`capture-${c.piece}-reduced`);
    await page.waitForTimeout(120);
    expect(await hook(page, (h) => h.fxEmpty())).toBe(false);
    await expectClean(page, [c.san]);
  }
});

test('Speed and Sound settings toggle and persist', async ({ page }) => {
  await expect(page.locator('.btn-speed')).toHaveText('Speed: normal');
  await expect(page.locator('.btn-sound')).toHaveText('Sound: on');
  await menuClick(page, '.btn-speed');
  await menuClick(page, '.btn-sound');
  await expect(page.locator('.btn-speed')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.btn-sound')).toHaveText('Sound: off');
  await page.reload();
  await page.waitForSelector('#app[data-ready]');
  await expect(page.locator('.btn-speed')).toHaveText('Speed: fast');
  await expect(page.locator('.btn-sound')).toHaveText('Sound: off');
  // Fast speed: a knight capture (about 1.36 s at normal speed) takes about 0.82 s.
  const c = CAPTURES.find((x) => x.piece === 'n')!;
  await start(page, c);
  const t0 = Date.now();
  await waitSettled(page);
  expect(Date.now() - t0).toBeLessThan(1150);
  await menuClick(page, '.btn-speed');
  await menuClick(page, '.btn-sound');
});

test('sound cues follow the moves', async ({ page }) => {
  await playSan(page, 'e4');
  const log = await call(page, 'sfxLog') as string[];
  expect(log).toContain('select');
  expect(log).toContain('move-p');
});

test('selection: only the selected piece animates, and reduced motion stills it', async ({ page }) => {
  await call(page, 'loadFen', '4k3/8/8/3n4/4P3/8/8/R3K3 w - - 0 1');
  const name = (sq: string) => page.locator(`.bv-piece[data-square="${sq}"]`).evaluate((e) => getComputedStyle(e).animationName);
  expect(await name('e4')).toBe('none');
  await tapSquare(page, 'e4');
  await expect(page.locator('.bv-piece[data-square="e4"]')).toHaveClass(/alive-selected/);
  expect(await name('e4')).toBe('sel-pawn, sel-hover');
  expect(await name('d5')).toBe('none'); // no other piece moves
  await tapSquare(page, 'a1');
  expect(await name('a1')).toBe('sel-rook, sel-hover');
  expect(await name('e4')).toBe('none');
  await menuClick(page, '.btn-motion');
  expect(await name('a1')).toBe('none');
  await menuClick(page, '.btn-motion');
});

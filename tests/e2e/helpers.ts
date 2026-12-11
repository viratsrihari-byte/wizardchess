import { expect, type Page } from '@playwright/test';
import { Chess } from 'chess.js';

type Hooks = {
  fen(): string; history(): string[]; result(): { winner: string | null; reason: string } | null;
  animating(): boolean; fxEmpty(): boolean; setTimeScale(k: number): void; orientation(): string; squareToClient(sq: string): { x: number; y: number }; loadFen(fen: string): void;
};

export async function openGame(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForSelector('#app[data-ready]');
}

export const hook = <T>(page: Page, fn: (h: Hooks) => T) =>
  page.evaluate((src) => {
    const h = (window as unknown as { __wizardChess: Hooks }).__wizardChess;
    return new Function('h', `return (${src})(h)`)(h);
  }, fn.toString()) as Promise<Awaited<T>>;

export const fen = (page: Page) => hook(page, (h) => h.fen());
export const history = (page: Page) => hook(page, (h) => h.history());

/** A real pointer press at a square's centre: touch tap on touch devices, mouse click otherwise. */
export async function tapSquare(page: Page, sq: string): Promise<void> {
  // The board is at the top of the page; on phones a settings click can scroll it partly away.
  await page.evaluate(() => window.scrollTo(0, 0));
  const p = await page.evaluate((s) => (window as unknown as { __wizardChess: Hooks }).__wizardChess.squareToClient(s), sq);
  if (await isTouch(page)) await page.touchscreen.tap(p.x, p.y);
  else await page.mouse.click(p.x, p.y);
}

export const isTouch = (page: Page) => page.evaluate(() => navigator.maxTouchPoints > 0);

export async function waitSettled(page: Page): Promise<void> {
  await page.waitForFunction(() => !(window as unknown as { __wizardChess: Hooks }).__wizardChess.animating());
}

/** Plays one SAN move by tapping its from and to squares (and the promotion chooser if needed). */
export async function playSan(page: Page, san: string): Promise<void> {
  const probe = new Chess(await fen(page));
  const m = probe.move(san);
  await tapSquare(page, m.from);
  await tapSquare(page, m.to);
  if (m.promotion) await page.locator(`.promo-${m.promotion}`).click();
  // A move that would allow a draw claim asks first; this helper just plays it.
  if (await page.locator('.dialog-claim').count()) await page.locator('.btn-play-only').click();
  await waitSettled(page);
}

/** The pieces drawn on screen must equal the engine's position, square by square. */
export async function expectBoardMatchesEngine(page: Page): Promise<void> {
  const engine = new Chess(await fen(page));
  const expected = engine.board().flat().filter(Boolean)
    .map((p) => `${p!.square}:${p!.color}-${({ k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' } as const)[p!.type]}`).sort();
  const drawn = (await page.$$eval('.bv-piece', (els) => els.map((e) => `${(e as HTMLElement).dataset.square}:${(e as HTMLElement).dataset.piece}`))).sort();
  expect(drawn).toEqual(expected);
  const visible = await page.$$eval('.bv-piece', (els) => els.every((e) => getComputedStyle(e).opacity === '1'));
  expect(visible).toBe(true);
}

/** Controls live in the gear menu: open it if needed, then click the item. */
export async function menuClick(page: Page, sel: string): Promise<void> {
  if (await page.locator('#game-menu').isHidden()) await page.locator('.btn-menu').click();
  await page.locator(`#game-menu ${sel}`).click();
  // Settings keep the menu open; close it so it does not cover the board.
  if (await page.locator('#game-menu').isVisible()) await page.keyboard.press('Escape');
}

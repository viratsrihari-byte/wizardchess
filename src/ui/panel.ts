import type { Color } from 'chess.js';
import type { ClaimKind, CommittedMove, GameResult, PromotionPiece } from '../engine/types';
import { spriteKey, spriteUrl } from '../board/sprites';
import { MiniBoard } from './miniBoard';

const SIDE: Record<Color, string> = { w: 'White', b: 'Black' };
const CLAIM_TEXT: Record<ClaimKind, string> = {
  threefold: 'this position has now appeared three times',
  'fifty-move': '50 moves by each side without a capture or pawn move',
};
const CLAIM_AFTER_MOVE: Record<ClaimKind, string> = {
  threefold: 'This move repeats the position for the third time.',
  'fifty-move': 'This move completes 50 moves each without a capture or pawn move.',
};
const REASON: Record<GameResult['reason'], string> = {
  checkmate: 'by checkmate',
  stalemate: 'Stalemate',
  'insufficient-material': 'Insufficient material',
  resignation: 'by resignation',
  'draw-agreement': 'Draw agreed',
  'threefold-claim': 'Draw claimed: threefold repetition',
  'fifty-move-claim': 'Draw claimed: 50-move rule',
  'fivefold-repetition': 'Fivefold repetition',
  'seventy-five-move': '75-move rule',
  'dead-position': 'Dead position: no checkmate is possible',
};

export function describeResult(r: GameResult): { title: string; detail: string } {
  if (r.winner) {
    const loser = r.winner === 'w' ? 'b' : 'w';
    return {
      title: `${SIDE[r.winner]} wins`,
      detail: r.reason === 'resignation' ? `${SIDE[loser]} resigned` : `${SIDE[r.winner]} wins ${REASON[r.reason]}`,
    };
  }
  return { title: 'Draw', detail: REASON[r.reason] };
}

export interface PanelHandlers {
  newGame(): void;
  flip(): void;
  resign(color: Color): void;
  offerDraw(): void;
  claimDraw(): void;
  acceptDraw(): void;
  declineDraw(): void;
  toggleMotion(): boolean; // returns true when reduced motion is now on
  toggleSpeed(): boolean; // returns true when fast animations are now on
  toggleSound(): boolean; // returns true when sound is now on
}

/** Status line, move list, controls and the modal dialogs. */
export class Panel {
  private status = el('div', 'status');
  private turnDot = el('span', 'turn-dot');
  private turnText = el('span', 'turn-text');
  private checkBadge = el('span', 'check-badge');
  private offerBar = el('div', 'offer-bar');
  readonly mini = new MiniBoard();
  private menu = el('div', 'menu');
  private menuBtn = button('', 'btn-menu', () => (this.menu.hidden ? this.openMenu() : this.closeMenu()));

  openMenu(): void {
    this.menu.hidden = false;
    this.menuBtn.setAttribute('aria-expanded', 'true');
    // Keep the popover inside the screen: right-align it under the gear, then nudge it in from either edge.
    const wrap = this.menuBtn.parentElement!.getBoundingClientRect();
    const width = this.menu.offsetWidth;
    const vw = document.documentElement.clientWidth;
    const left = Math.min(Math.max(wrap.right - width, 8), vw - width - 8);
    this.menu.style.left = `${Math.round(left - wrap.left)}px`;
  }

  closeMenu(): void {
    this.menu.hidden = true;
    this.menuBtn.setAttribute('aria-expanded', 'false');
  }
  private dialogHost = el('div', 'dialog-host');
  private claimable: ClaimKind | null = null;
  private turn: Color = 'w';
  setMotionLabel: (reduced: boolean) => void = () => {};
  setSpeedLabel: (fast: boolean) => void = () => {};
  setSoundLabel: (on: boolean) => void = () => {};

  constructor(statusHost: HTMLElement, panelHost: HTMLElement, overlayHost: HTMLElement, private h: PanelHandlers) {
    this.checkBadge.textContent = 'Check';
    this.status.append(this.turnDot, this.turnText, this.checkBadge);
    this.status.setAttribute('role', 'status');
    this.status.setAttribute('aria-live', 'polite');
    statusHost.append(this.status, this.offerBar);

    const controls = el('div', 'controls');
    const act = (fn: () => void) => () => { this.closeMenu(); fn(); };
    controls.append(
      button('New game', 'btn-new', act(() => this.confirm('Start a new game?', [['New game', () => h.newGame()]]))),
      button('Flip board', 'btn-flip', act(() => h.flip())),
      button('Offer draw', 'btn-draw', act(() => h.offerDraw())),
      button('Claim draw', 'btn-claim', act(() => {
        const k = this.claimable;
        if (!k) return;
        this.confirm(`${SIDE[this.turn]} claims a draw: ${CLAIM_TEXT[k]}`, [['Claim draw', () => h.claimDraw()]]);
      })),
      button('Resign', 'btn-resign', act(() => this.confirm('Who resigns?', [['White resigns', () => h.resign('w')], ['Black resigns', () => h.resign('b')]]))),
    );
    const motion = button('', 'btn-motion', () => setMotionLabel(h.toggleMotion()));
    const setMotionLabel = (reduced: boolean) => {
      motion.textContent = reduced ? 'Motion: reduced' : 'Motion: full';
      motion.setAttribute('aria-pressed', String(reduced));
    };
    this.setMotionLabel = setMotionLabel;
    const speed = button('', 'btn-speed', () => this.setSpeedLabel(h.toggleSpeed()));
    this.setSpeedLabel = (fast) => { speed.textContent = fast ? 'Speed: fast' : 'Speed: normal'; speed.setAttribute('aria-pressed', String(fast)); };
    const sound = button('', 'btn-sound', () => this.setSoundLabel(h.toggleSound()));
    this.setSoundLabel = (on) => { sound.textContent = on ? 'Sound: on' : 'Sound: off'; sound.setAttribute('aria-pressed', String(on)); };
    const settings = el('div', 'settings');
    settings.append(motion, speed, sound);
    // Everything except the 2D board lives in one menu behind a gear button in the top bar.
    const settingsTitle = el('div', 'menu-label');
    settingsTitle.textContent = 'Settings';
    const gameTitle = el('div', 'menu-label');
    gameTitle.textContent = 'Game';
    this.menu.id = 'game-menu';
    this.menu.hidden = true;
    this.menu.append(gameTitle, controls, settingsTitle, settings);
    this.menuBtn.innerHTML = '<span class="menu-icon" aria-hidden="true">\u2699\uFE0E</span><span class="menu-text">Menu</span>';
    this.menuBtn.setAttribute('aria-haspopup', 'true');
    this.menuBtn.setAttribute('aria-controls', 'game-menu');
    this.menuBtn.setAttribute('aria-expanded', 'false');
    this.menuBtn.title = 'Game options and settings';
    const wrap = el('div', 'menu-wrap');
    wrap.append(this.menuBtn, this.menu);
    (statusHost.parentElement ?? statusHost).append(wrap);
    // A press anywhere else closes the menu (and still does what it would have done).
    document.addEventListener('pointerdown', (e) => { if (!this.menu.hidden && !wrap.contains(e.target as Node)) this.closeMenu(); }, true);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !this.menu.hidden) { this.closeMenu(); this.menuBtn.focus(); } });
    panelHost.append(this.mini.root);
    overlayHost.append(this.dialogHost);
  }

  update(s: { turn: Color; inCheck: boolean; result: GameResult | null; moves: readonly CommittedMove[]; offerBy: Color | null; claimable?: ClaimKind | null; startFen: string }): void {
    this.claimable = s.result ? null : s.claimable ?? null;
    this.turn = s.turn;
    const claimBtn = document.querySelector('.btn-claim') as HTMLButtonElement | null;
    if (claimBtn) {
      claimBtn.disabled = !this.claimable;
      claimBtn.title = this.claimable ? `${SIDE[s.turn]} may claim: ${CLAIM_TEXT[this.claimable]}` : 'No draw can be claimed now';
    }
    this.turnDot.dataset.color = s.turn;
    if (s.result) {
      const d = describeResult(s.result);
      this.turnText.textContent = `${d.title}. ${d.detail}.`;
      this.turnDot.dataset.color = s.result.winner ?? 'draw';
    } else {
      this.turnText.textContent = `${SIDE[s.turn]} to move`;
    }
    this.checkBadge.hidden = !(s.inCheck && (!s.result || s.result.reason !== 'checkmate'));
    this.status.dataset.turn = s.turn;

    this.offerBar.replaceChildren();
    if (s.offerBy && !s.result) {
      const other = s.offerBy === 'w' ? 'b' : 'w';
      const t = el('span', 'offer-text');
      t.textContent = `${SIDE[s.offerBy]} offers a draw. ${SIDE[other]}:`;
      this.offerBar.append(t, button('Accept', 'btn-accept', () => this.h.acceptDraw()), button('Decline', 'btn-decline', () => this.h.declineDraw()));
    }
    this.offerBar.hidden = !s.offerBy || !!s.result;

    this.mini.update(s.startFen, s.moves);
    // A dot on the menu button when a draw can be claimed (the claim is inside the menu).
    this.menuBtn.classList.toggle('has-claim', !!this.claimable);
    (document.querySelector('.btn-draw') as HTMLButtonElement).disabled = !!s.result || !!s.offerBy;
    (document.querySelector('.btn-resign') as HTMLButtonElement).disabled = !!s.result;
  }

  /** Promotion chooser. Resolves with the piece, or null when cancelled. */
  choosePromotion(color: Color, density: 'hi' | 'lo'): Promise<PromotionPiece | null> {
    return new Promise((resolve) => {
      const d = this.dialog('promotion', 'Promote pawn to');
      const row = el('div', 'promo-row');
      const names: Record<PromotionPiece, string> = { q: 'Queen', r: 'Rook', b: 'Bishop', n: 'Knight' };
      for (const p of ['q', 'r', 'b', 'n'] as PromotionPiece[]) {
        const b = button('', `promo-choice promo-${p}`, () => { this.closeDialog(); resolve(p); });
        b.setAttribute('aria-label', names[p]);
        b.dataset.piece = p;
        const img = document.createElement('img');
        img.src = spriteUrl(spriteKey(color, p), density);
        img.alt = '';
        const cap = el('span', 'promo-label');
        cap.textContent = names[p];
        b.append(img, cap);
        row.append(b);
      }
      d.append(row, button('Cancel', 'btn-cancel', () => { this.closeDialog(); resolve(null); }));
    });
  }

  /** Asked when the chosen move would let the mover claim a draw (FIDE 9.2.1.1 / 9.3.1). */
  chooseClaim(color: Color, kind: ClaimKind, san: string): Promise<'play' | 'claim' | null> {
    return new Promise((resolve) => {
      const d = this.dialog('claim', `${SIDE[color]}: ${san}`);
      const p = el('p', 'result-detail');
      p.textContent = `${CLAIM_AFTER_MOVE[kind]} You may play it and claim a draw, or just play it.`;
      d.append(p,
        button('Play and claim draw', 'btn-play-claim', () => { this.closeDialog(); resolve('claim'); }),
        button('Just play', 'btn-play-only', () => { this.closeDialog(); resolve('play'); }),
        button('Cancel', 'btn-cancel', () => { this.closeDialog(); resolve(null); }));
    });
  }

  showResult(r: GameResult): void {
    const { title, detail } = describeResult(r);
    const d = this.dialog('result', title);
    const p = el('p', 'result-detail');
    p.textContent = detail;
    d.append(p, button('New game', 'btn-result-new', () => { this.closeDialog(); this.h.newGame(); }),
      button('View board', 'btn-result-close', () => this.closeDialog()));
  }

  private confirm(question: string, actions: [string, () => void][]): void {
    const d = this.dialog('confirm', question);
    const row = el('div', 'confirm-row');
    for (const [label, fn] of actions) row.append(button(label, 'btn-confirm', () => { this.closeDialog(); fn(); }));
    row.append(button('Cancel', 'btn-cancel', () => this.closeDialog()));
    d.append(row);
  }

  get dialogOpen(): boolean { return this.dialogHost.childElementCount > 0; }

  closeDialog(): void { this.dialogHost.replaceChildren(); }

  private dialog(kind: string, title: string): HTMLElement {
    this.closeDialog();
    const backdrop = el('div', 'backdrop');
    const box = el('div', `dialog dialog-${kind}`);
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    const h = el('h2', 'dialog-title');
    h.textContent = title;
    box.append(h);
    backdrop.append(box);
    this.dialogHost.append(backdrop);
    return box;
  }
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  return e;
}

function button(label: string, cls: string, onClick: () => void): HTMLButtonElement {
  const b = el('button', `btn ${cls}`);
  b.type = 'button';
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}

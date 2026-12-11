import type { Color, PieceSymbol } from 'chess.js';
import type { CommittedMove } from '../engine/types';

/**
 * A flat 2D diagram of the game, beside the 3D board. It shows the current position with the last
 * move marked and the captured pieces, and lets the players step back through the game's moves to
 * see what changed. Viewing an earlier move never changes the game: it only redraws this diagram.
 */
const GLYPH: Record<PieceSymbol, string> = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
const NAME: Record<PieceSymbol, string> = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
const VALUE: Record<PieceSymbol, number> = { q: 9, r: 5, b: 3, n: 3, p: 1, k: 0 };
const TEXT = '︎'; // text presentation, never emoji
const FILES = 'abcdefgh';

interface Cell { color: Color; type: PieceSymbol }

export function parseBoard(fen: string): (Cell | null)[][] {
  const rows = fen.split(' ')[0].split('/');
  return rows.map((row) => {
    const out: (Cell | null)[] = [];
    for (const ch of row) {
      if (/\d/.test(ch)) for (let i = 0; i < Number(ch); i++) out.push(null);
      else out.push({ color: ch === ch.toUpperCase() ? 'w' : 'b', type: ch.toLowerCase() as PieceSymbol });
    }
    return out;
  });
}

export class MiniBoard {
  readonly root = document.createElement('section');
  private grid = document.createElement('div');
  private caption = document.createElement('div');
  private capturedW = document.createElement('div');
  private capturedB = document.createElement('div');
  private liveBtn = document.createElement('button');
  private navBtns: HTMLButtonElement[] = [];
  private startFen = '';
  private moves: readonly CommittedMove[] = [];
  /** Ply shown: 0 = start position, moves.length = the live position. null = follow the game. */
  private viewPly: number | null = null;
  private orientation: Color = 'w';
  private shownKey = '';
  /** Selection and move targets mirrored from the 3D board. */
  private marks: { selected: string | null; quiet: string[]; capture: string[] } = { selected: null, quiet: [], capture: [] };
  /** Called when a square of the live diagram is tapped (moves can be played on the 2D board). */
  onSquare: (sq: string) => void = () => {};

  constructor() {
    this.root.className = 'mini';
    this.root.setAttribute('aria-label', '2D board');
    const head = document.createElement('div');
    head.className = 'mini-head';
    const title = document.createElement('h2');
    title.className = 'move-heading';
    title.textContent = '2D board';
    this.liveBtn.className = 'mini-live';
    this.liveBtn.type = 'button';
    this.liveBtn.addEventListener('click', () => this.show(null));
    head.append(title, this.liveBtn);

    this.grid.className = 'mini-grid';
    this.grid.setAttribute('role', 'group');
    this.grid.addEventListener('click', (e) => {
      const cell = (e.target as HTMLElement).closest<HTMLElement>('.mini-sq');
      if (!cell?.dataset.square) return;
      // While reviewing an earlier move, a tap returns to the live game instead of playing.
      if (this.viewPly !== null) { this.show(null); return; }
      this.onSquare(cell.dataset.square);
    });
    this.capturedW.className = 'mini-captured';
    this.capturedB.className = 'mini-captured';

    const nav = document.createElement('div');
    nav.className = 'mini-nav';
    const mk = (label: string, cls: string, title: string, fn: () => void) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = `mini-btn ${cls}`; b.textContent = label; b.title = title; b.setAttribute('aria-label', title);
      b.addEventListener('click', fn);
      this.navBtns.push(b);
      return b;
    };
    this.caption.className = 'mini-caption';
    nav.append(
      mk('⏮︎', 'mini-first', 'Start position', () => this.show(0)),
      mk('◀︎', 'mini-prev', 'Previous move', () => this.show(Math.max(0, this.ply - 1))),
      this.caption,
      mk('▶︎', 'mini-next', 'Next move', () => this.show(Math.min(this.moves.length, this.ply + 1))),
      mk('⏭︎', 'mini-last', 'Latest move', () => this.show(null)),
    );
    this.root.append(head, this.capturedB, this.grid, this.capturedW, nav);
  }

  private get ply(): number { return this.viewPly ?? this.moves.length; }

  update(startFen: string, moves: readonly CommittedMove[]): void {
    // A new game or a new move takes the diagram back to the live game. (The game's move list
    // may be the same array, grown in place, so compare a copy of what was shown.)
    const key = `${startFen}|${moves[0]?.gameId ?? ''}|${moves.length}`;
    if (key !== this.shownKey) this.viewPly = null;
    this.shownKey = key;
    this.startFen = startFen;
    this.moves = moves;
    this.render();
  }

  setOrientation(o: Color): void { this.orientation = o; this.render(); }

  /** Shows the selected piece and its legal targets (same as the 3D board). */
  setMarks(selected: string | null, quiet: string[], capture: string[]): void {
    const key = (m: typeof this.marks) => `${m.selected}|${m.quiet.join()}|${m.capture.join()}`;
    const next = { selected, quiet, capture };
    if (key(next) === key(this.marks)) return;
    this.marks = next;
    this.render();
  }

  /** Shows the position after `ply` moves, or the live game for null. */
  show(ply: number | null): void {
    this.viewPly = ply === null || ply >= this.moves.length ? null : ply;
    this.render();
  }

  private render(): void {
    const ply = this.ply;
    const fen = ply === 0 ? this.startFen : this.moves[ply - 1]?.afterFen ?? this.startFen;
    if (!fen) return;
    const board = parseBoard(fen);
    const last = ply > 0 ? this.moves[ply - 1] : null;
    const checkSq = last && /[+#]$/.test(last.san) ? kingSquare(board, last.color === 'w' ? 'b' : 'w') : null;
    const cells: string[] = [];
    for (let i = 0; i < 8; i++) {
      for (let j = 0; j < 8; j++) {
        const r = this.orientation === 'w' ? i : 7 - i;
        const f = this.orientation === 'w' ? j : 7 - j;
        const sq = `${FILES[f]}${8 - r}`;
        const p = board[r][f];
        const cls = ['mini-sq', (r + f) % 2 ? 'dark' : 'light'];
        if (last && (sq === last.from || sq === last.to)) cls.push('mini-last');
        if (sq === checkSq) cls.push('mini-check');
        if (this.viewPly === null) {
          if (sq === this.marks.selected) cls.push('mini-selected');
          if (this.marks.quiet.includes(sq)) cls.push('mini-target');
          if (this.marks.capture.includes(sq)) cls.push('mini-capture');
        }
        const coord = (j === 0 ? `<span class="mini-rank">${8 - r}</span>` : '') + (i === 7 ? `<span class="mini-file">${FILES[f]}</span>` : '');
        const piece = p ? `<span class="mini-piece ${p.color === 'w' ? 'white' : 'black'}" data-piece="${p.color}-${NAME[p.type]}">${GLYPH[p.type]}${TEXT}</span>` : '';
        cells.push(`<div class="${cls.join(' ')}" data-square="${sq}" role="button" aria-label="${sq}${p ? ` ${p.color === 'w' ? 'white' : 'black'} ${NAME[p.type]}` : ''}">${coord}${piece}</div>`);
      }
    }
    this.grid.innerHTML = cells.join('');
    this.grid.setAttribute('aria-label', `Position after ${ply === 0 ? 'no moves' : moveLabel(ply, last!)}`);

    // Captured pieces up to the shown move, with the material balance.
    const taken: Record<Color, PieceSymbol[]> = { w: [], b: [] }; // pieces each side has taken
    for (const m of this.moves.slice(0, ply)) if (m.captured) taken[m.color].push(m.captured);
    const score = (c: Color) => taken[c].reduce((s, t) => s + VALUE[t], 0);
    const row = (c: Color, el: HTMLElement) => {
      const lostColor = c === 'w' ? 'black' : 'white';
      const list = [...taken[c]].sort((x, y) => VALUE[y] - VALUE[x]).map((t) => `<span class="mini-piece ${lostColor}">${GLYPH[t]}${TEXT}</span>`).join('');
      const diff = score(c) - score(c === 'w' ? 'b' : 'w');
      el.innerHTML = `${list}${diff > 0 ? `<span class="mini-adv">+${diff}</span>` : ''}`;
      el.setAttribute('aria-label', `${c === 'w' ? 'White' : 'Black'} has taken ${taken[c].length} pieces`);
    };
    row(this.orientation === 'w' ? 'b' : 'w', this.capturedB); // top row: the side at the top
    row(this.orientation, this.capturedW);

    this.caption.textContent = ply === 0 ? 'Start' : moveLabel(ply, last!);
    const live = this.viewPly === null;
    this.root.classList.toggle('reviewing', !live);
    this.liveBtn.textContent = live ? 'Live' : 'Back to game';
    this.liveBtn.disabled = live;
    const [first, prev, next, lastBtn] = this.navBtns;
    first.disabled = prev.disabled = ply === 0;
    next.disabled = lastBtn.disabled = ply >= this.moves.length;
  }
}

function moveLabel(ply: number, m: CommittedMove): string {
  const n = Math.ceil(ply / 2);
  return m.color === 'w' ? `${n}. ${m.san}` : `${n}… ${m.san}`;
}

function kingSquare(board: (Cell | null)[][], color: Color): string | null {
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    const p = board[r][f];
    if (p && p.type === 'k' && p.color === color) return `${FILES[f]}${8 - r}`;
  }
  return null;
}

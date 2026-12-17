import { SIZE, type Cell, type Direction, type GameState, type MoveResult, type Shark, type Tile } from './engine';

/** How long a tile takes to slide. CSS reads it through --slide. */
const SLIDE_MS = 115;

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

interface TileView {
  root: HTMLElement;
  face: HTMLElement;
}

/**
 * Draws tiles and animates them. Each tile keeps one element for its whole
 * life, so moves are real slides. A new move never waits for the previous
 * animation: pending merges are settled at once and tiles carry on from
 * wherever they are on screen.
 */
export class Board {
  private views = new Map<number, TileView>();
  private settle: (() => void) | null = null;
  private timer = 0;
  private readonly board: HTMLElement;
  private readonly layer: HTMLElement;

  constructor(board: HTMLElement, layer: HTMLElement) {
    this.board = board;
    this.layer = layer;
    this.board.style.setProperty('--slide', `${SLIDE_MS}ms`);
    const cells = this.board.querySelector('.cells')!;
    for (let i = 0; i < SIZE * SIZE; i++) cells.append(document.createElement('i'));
  }

  private rock: HTMLElement | null = null;
  private shark: HTMLElement | null = null;

  /** Animates one move. */
  play(result: MoveResult): void {
    this.settleNow();
    const { bitten } = result.events;

    for (const tile of result.state.tiles) {
      const view = this.views.get(tile.id);
      if (view) this.place(view, tile);
    }
    for (const merge of result.merges) {
      const absorbed = this.views.get(merge.absorbedId);
      if (!absorbed) continue;
      this.place(absorbed, merge);
      absorbed.root.classList.add('absorbed');
      absorbed.root.setAttribute('aria-hidden', 'true');
    }
    // The bitten tile still slides to the shark's square before it disappears.
    const prey = bitten && this.views.get(bitten.id);
    if (prey) {
      this.place(prey, bitten);
      prey.root.setAttribute('aria-hidden', 'true');
    }
    this.add(result.spawned, SLIDE_MS * 0.7);

    this.settle = () => {
      if (prey) this.chomp(bitten.id, prey);
      this.dress(result.state);
      const positions = new Map(result.state.tiles.map((tile) => [tile.id, tile]));
      for (const [id, view] of this.views) {
        const tile = positions.get(id);
        if (tile) this.describe(view, tile);
      }
      for (const merge of result.merges) {
        this.remove(merge.absorbedId);
        const survivor = this.views.get(merge.survivorId);
        if (!survivor) continue;
        this.paint(survivor, { value: merge.value });
        this.pop(survivor);
      }
    };
    if (reducedMotion.matches) this.settleNow();
    else this.timer = window.setTimeout(() => this.settleNow(), SLIDE_MS);
  }

  /** Shows a board that did not come from a move: first load, undo, new game. Call `dress` after it. */
  show(tiles: Tile[], fresh: boolean): void {
    this.settleNow();
    const keep = new Set(fresh ? [] : tiles.map((tile) => tile.id));
    for (const id of [...this.views.keys()]) if (!keep.has(id)) this.remove(id);

    for (const tile of tiles) {
      const view = this.views.get(tile.id);
      if (!view) {
        this.add(tile, 0);
        continue;
      }
      this.place(view, tile);
      this.paint(view, tile);
      this.describe(view, tile);
    }
  }

  /** Shows the day's rock and shark, if any, and the shark's countdown. */
  dress(state: GameState): void {
    this.showRock(state.rock ?? null);
    this.showShark(state.shark ?? null);
  }

  /** The square the shark will bite: a short bounce to draw the eye. */
  pointAtShark(): void {
    if (!this.shark || reducedMotion.matches) return;
    this.shark.firstElementChild!.animate([{ scale: 1 }, { scale: 1.35 }, { scale: 1 }], { duration: 320, easing: 'ease-out' });
  }

  private showRock(rock: Cell | null): void {
    if (rock && !this.rock) {
      this.rock = document.createElement('div');
      this.rock.className = 'rock';
      this.rock.setAttribute('role', 'img');
      this.rock.setAttribute('aria-label', `Rock, row ${rock.row + 1}, column ${rock.col + 1}`);
      this.place({ root: this.rock, face: this.rock }, rock);
      this.layer.append(this.rock);
    } else if (!rock && this.rock) {
      const gone = this.rock;
      this.rock = null;
      if (reducedMotion.matches) return gone.remove();
      gone.animate([{ scale: 1, opacity: 1 }, { scale: 1.2, opacity: 0, rotate: '8deg' }], { duration: 320, easing: 'ease-in' }).onfinish = () =>
        gone.remove();
    }
  }

  private showShark(shark: Shark | null): void {
    if (!shark) {
      this.shark?.remove();
      this.shark = null;
      return;
    }
    if (!this.shark) {
      this.shark = document.createElement('div');
      this.shark.className = 'shark';
      this.shark.innerHTML = '<span><b>🦈</b><i></i></span>';
      this.layer.append(this.shark);
    }
    this.place({ root: this.shark, face: this.shark }, shark);
    this.shark.dataset.soon = String(shark.in <= 2);
    this.shark.querySelector('i')!.textContent = String(shark.in);
    this.shark.setAttribute('aria-label', `Shark, row ${shark.row + 1}, column ${shark.col + 1}, bites in ${shark.in}`);
    this.shark.setAttribute('role', 'img');
  }

  /** The shark eats a tile. */
  private chomp(id: number, view: TileView): void {
    this.views.delete(id);
    if (reducedMotion.matches) return view.root.remove();
    view.face.animate([{ scale: 1, opacity: 1 }, { scale: 1.15, opacity: 1, offset: 0.3 }, { scale: 0, opacity: 0 }], {
      duration: 300,
      easing: 'ease-in',
      fill: 'forwards',
    }).onfinish = () => view.root.remove();
  }

  /** Small push against the wall when a move is not possible. */
  nudge(direction: Direction): void {
    if (reducedMotion.matches) return;
    const push = { left: '-5px 0', right: '5px 0', up: '0 -5px', down: '0 5px' }[direction];
    this.layer.animate([{ translate: '0 0' }, { translate: push }, { translate: '0 0' }], {
      duration: 150,
      easing: 'ease-out',
    });
  }

  private settleNow(): void {
    clearTimeout(this.timer);
    const settle = this.settle;
    this.settle = null;
    settle?.();
  }

  private add(tile: Tile, delay: number): void {
    const root = document.createElement('div');
    const face = document.createElement('div');
    root.className = 'tile';
    root.setAttribute('role', 'img');
    face.className = 'face';
    root.append(face);
    const view = { root, face };
    this.place(view, tile);
    this.paint(view, tile);
    this.describe(view, tile);
    this.layer.append(root);
    this.views.set(tile.id, view);

    if (reducedMotion.matches) return;
    face.animate([{ scale: 0, opacity: 0 }, { scale: 1, opacity: 1 }], {
      duration: 170,
      delay,
      easing: 'cubic-bezier(.2, .9, .3, 1.25)',
      fill: 'backwards',
    });
  }

  private remove(id: number): void {
    this.views.get(id)?.root.remove();
    this.views.delete(id);
  }

  private place(view: TileView, { row, col }: { row: number; col: number }): void {
    const shift = (n: number) => `calc(${n} * (100% + var(--gap)))`;
    view.root.style.transform = `translate(${shift(col)}, ${shift(row)})`;
  }

  private paint({ face }: TileView, { value, golden }: { value: number; golden?: boolean }): void {
    face.textContent = String(value);
    face.dataset.value = value > 8192 ? 'max' : String(value);
    face.dataset.digits = String(String(value).length);
    face.classList.toggle('golden', !!golden);
  }

  /** What a screen reader says for this tile. */
  private describe({ root }: TileView, { value, row, col, golden }: Tile): void {
    root.setAttribute('aria-label', `${golden ? 'Golden ' : ''}${value}, row ${row + 1}, column ${col + 1}`);
  }

  private pop({ face }: TileView): void {
    if (reducedMotion.matches) return;
    face.animate([{ scale: 1 }, { scale: 1.13, offset: 0.4 }, { scale: 1 }], {
      duration: 190,
      easing: 'ease-out',
    });
  }
}

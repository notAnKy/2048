import { Board } from './board';
import { move, newGame, statusOf, type Direction, type GameState } from './engine';
import { listen } from './input';
import { playMerge, playOver, playSlide, playWin, setSound, unlockSound } from './sound';
import { load, loadGame, save, saveGame } from './storage';

const UNDO_LIMIT = 20;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const ui = {
  scores: $('scores'),
  score: $('score'),
  best: $('best'),
  undo: $<HTMLButtonElement>('undo'),
  newGame: $<HTMLButtonElement>('new-game'),
  sound: $<HTMLButtonElement>('sound'),
  theme: $<HTMLButtonElement>('theme'),
  result: $('result'),
  resultTitle: $('result-title'),
  resultText: $('result-text'),
  resultPrimary: $<HTMLButtonElement>('result-primary'),
  resultSecondary: $<HTMLButtonElement>('result-secondary'),
  announcer: $('announcer'),
};

const board = new Board($('board'), $('tiles'));
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const format = new Intl.NumberFormat('en').format;
const randomSeed = () => crypto.getRandomValues(new Int32Array(1))[0]!;

const saved = loadGame();
let state: GameState = saved?.state ?? newGame(randomSeed());
let history: GameState[] = saved?.history ?? [];
let best = Math.max(Number(load('best')) || 0, state.score);

/* ---------- Saving ---------- */

let saveTimer = 0;

function saveNow(): void {
  clearTimeout(saveTimer);
  saveTimer = 0;
  saveGame({ state, history });
  save('best', String(best));
}

/** Waits for a pause in play so saving never costs a frame mid-move. */
function saveSoon(): void {
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(saveNow, 250);
}

// Only write what is still waiting, so an idle second tab never overwrites this one.
function savePending(): void {
  if (saveTimer) saveNow();
}
addEventListener('pagehide', savePending);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) savePending();
});

/* ---------- Game ---------- */

const remember = (previous: GameState) => {
  history = [...history, previous].slice(-UNDO_LIMIT);
};

function play(direction: Direction): void {
  unlockSound();
  if (statusOf(state) !== 'playing') return;

  const result = move(state, direction);
  if (!result) {
    board.nudge(direction);
    return;
  }
  remember(state);
  state = result.state;
  best = Math.max(best, state.score);

  board.play(result);
  if (result.merges.length) playMerge(Math.max(...result.merges.map((merge) => merge.value)));
  else playSlide();
  if (result.gained) floatPoints(result.gained);
  ui.announcer.textContent = result.gained
    ? `Plus ${result.gained}. Score ${state.score}.`
    : `Moved ${direction}.`;
  update();
  saveSoon();
  showStatus(550);
}

function undo(): void {
  const previous = history.at(-1);
  if (!previous) return;
  const otherGame = previous.seed !== state.seed;
  history = history.slice(0, -1);
  state = previous;
  board.show(state.tiles, otherGame);
  ui.announcer.textContent = `Undone. Score ${state.score}.`;
  update();
  saveSoon();
  showStatus(0);
}

/** The old game goes into the undo history, so a mistaken tap loses nothing. */
function startNewGame(): void {
  if (state.moves) remember(state);
  state = newGame(randomSeed());
  board.show(state.tiles, true);
  ui.announcer.textContent = 'New game.';
  update();
  saveSoon();
  showStatus(0);
}

function keepPlaying(): void {
  state = { ...state, keepPlaying: true };
  saveSoon();
  showStatus(0);
}

/* ---------- Screen ---------- */

function update(): void {
  ui.score.textContent = format(state.score);
  ui.best.textContent = format(best);
  ui.scores.classList.toggle('long', best >= 100_000);
  ui.undo.disabled = history.length === 0;
}

let resultTimer = 0;

/** Shows or hides the win / game over screen, after the last move has landed. */
function showStatus(delay: number): void {
  clearTimeout(resultTimer);
  const status = statusOf(state);
  if (status === 'playing') {
    if (ui.result.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    ui.result.hidden = true;
  } else {
    resultTimer = window.setTimeout(() => showResult(status), delay);
  }
}

function showResult(status: 'won' | 'over'): void {
  const won = status === 'won';
  const points = format(state.score);
  ui.resultTitle.textContent = won ? 'You made 2048!' : 'No moves left';
  if (won) ui.resultText.textContent = `${points} points so far. How high can you go?`;
  else if (state.score === best) ui.resultText.textContent = `${points} points, your best yet.`;
  else ui.resultText.textContent = `You scored ${points} points.`;

  ui.resultPrimary.textContent = won ? 'Keep going' : 'New game';
  ui.resultPrimary.onclick = won ? keepPlaying : startNewGame;
  ui.resultSecondary.textContent = won ? 'New game' : 'Undo last move';
  ui.resultSecondary.onclick = won ? startNewGame : undo;
  ui.resultSecondary.hidden = !won && history.length === 0;
  ui.result.hidden = false;
  ui.resultPrimary.focus({ preventScroll: true });

  if (won) {
    playWin();
    celebrate();
  } else {
    playOver();
  }
}

function floatPoints(points: number): void {
  if (reducedMotion.matches) return;
  document.querySelector('.points')?.remove(); // in fast play, only show the latest
  const label = document.createElement('span');
  label.className = 'points';
  label.textContent = `+${format(points)}`;
  label.setAttribute('aria-hidden', 'true');
  ui.score.parentElement!.append(label);
  label.animate(
    [
      { opacity: 0, translate: '0 10px' },
      { opacity: 1, translate: '0 0', offset: 0.25 },
      { opacity: 0, translate: '0 -14px' },
    ],
    { duration: 700, easing: 'ease-out', fill: 'both' },
  ).onfinish = () => label.remove();
}

/** One burst of little tiles for reaching 2048. */
function celebrate(): void {
  if (reducedMotion.matches) return;
  const colors = ['#fdebcf', '#f7bd56', '#f19c3b', '#ea7c31', '#c23a3c', '#7b862f'];
  const count = 36;
  for (let i = 0; i < count; i++) {
    const piece = document.createElement('i');
    piece.className = 'piece';
    piece.style.background = colors[i % colors.length]!;
    ui.result.append(piece);
    const angle = (i / count) * Math.PI * 2;
    const reach = 130 + Math.random() * 190;
    const x = Math.cos(angle) * reach;
    const y = Math.sin(angle) * reach;
    const spin = Math.random() * 500 - 250;
    piece.animate(
      [
        { transform: 'translate(0, 0) scale(0)', opacity: 1 },
        { transform: `translate(${x}px, ${y}px) rotate(${spin}deg) scale(1)`, opacity: 1, offset: 0.55 },
        { transform: `translate(${x * 1.1}px, ${y + 150}px) rotate(${spin * 1.6}deg) scale(.7)`, opacity: 0 },
      ],
      { duration: 1300 + Math.random() * 500, easing: 'cubic-bezier(.15, .7, .4, 1)', fill: 'both' },
    ).onfinish = () => piece.remove();
  }
}

/* ---------- Settings ---------- */

function applyTheme(dark: boolean): void {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  ui.theme.setAttribute('aria-pressed', String(dark));
  const page = getComputedStyle(document.documentElement).getPropertyValue('--page').trim();
  document.querySelector('meta[name="theme-color"]')!.setAttribute('content', page);
}

function applySound(on: boolean): void {
  setSound(on);
  ui.sound.setAttribute('aria-pressed', String(on));
}

ui.theme.onclick = () => {
  const dark = document.documentElement.dataset.theme !== 'dark';
  applyTheme(dark);
  save('theme', dark ? 'dark' : 'light');
};
ui.sound.onclick = () => {
  const on = ui.sound.getAttribute('aria-pressed') !== 'true';
  applySound(on);
  unlockSound();
  playSlide(); // a quick taste of the sound when it is turned on
  save('sound', on ? 'on' : 'off');
};
ui.undo.onclick = undo;
ui.newGame.onclick = startNewGame;
addEventListener('pointerup', unlockSound);

/* ---------- Start ---------- */

applyTheme(document.documentElement.dataset.theme === 'dark');
applySound(load('sound') === 'on');
listen(play, undo);
board.show(state.tiles, true);
update();
if (!saved) saveSoon();
showStatus(0);

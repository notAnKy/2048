import { inject } from '@vercel/analytics';
import { injectSpeedInsights } from '@vercel/speed-insights';
import { ApiError, startRanked, submitScore, type Boards } from './api';
import { Board } from './board';
import { celebrate, floatPoints } from './effects';
import { move, newGame, statusOf, type Direction, type GameState } from './engine';
import { listen } from './input';
import { showMoveLetters } from './layout';
import { openLeaders } from './leaders';
import { syncName } from './profile';
import { playMerge, playOver, playSlide, playWin, setSound, unlockSound } from './sound';
import {
  load,
  loadClassic,
  loadRanked,
  playerKey,
  save,
  saveClassic,
  saveRanked,
  type ClassicGame,
  type RankedGame,
} from './storage';

type Mode = 'classic' | 'ranked';

const UNDO_LIMIT = 20;
const DAY_MS = 86_400_000;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const ui = {
  scores: $('scores'),
  score: $('score'),
  best: $('best'),
  classic: $<HTMLButtonElement>('mode-classic'),
  ranked: $<HTMLButtonElement>('mode-ranked'),
  leaders: $<HTMLButtonElement>('open-leaders'),
  undo: $<HTMLButtonElement>('undo'),
  newGame: $<HTMLButtonElement>('new-game'),
  sound: $<HTMLButtonElement>('sound'),
  theme: $<HTMLButtonElement>('theme'),
  result: $('result'),
  resultTitle: $('result-title'),
  resultText: $('result-text'),
  resultPrimary: $<HTMLButtonElement>('result-primary'),
  resultSecondary: $<HTMLButtonElement>('result-secondary'),
  save: $<HTMLFormElement>('save'),
  nickname: $<HTMLInputElement>('nickname'),
  saveButton: $<HTMLButtonElement>('save-button'),
  saveNote: $('save-note'),
  saveError: $('save-error'),
  announcer: $('announcer'),
};

const board = new Board($('board'), $('tiles'));
const format = new Intl.NumberFormat('en').format;
const randomSeed = () => crypto.getRandomValues(new Int32Array(1))[0]!;

/** New visitors start in Ranked. After that the game remembers the mode they last picked. */
let mode: Mode = load('mode') === 'classic' ? 'classic' : 'ranked';
let classic: ClassicGame = loadClassic() ?? { state: newGame(randomSeed()), history: [] };
/** Null until the server has dealt a first ranked game. */
let ranked: RankedGame | null = loadRanked();

const best: Record<Mode, number> = {
  classic: Math.max(Number(load('best')) || 0, classic.state.score),
  ranked: Math.max(Number(load('ranked-best')) || 0, ranked?.state.score ?? 0),
};

const currentState = (): GameState | null => (mode === 'classic' ? classic.state : (ranked?.state ?? null));

/* ---------- Saving on this device ---------- */

let saveTimer = 0;

function saveNow(): void {
  clearTimeout(saveTimer);
  saveTimer = 0;
  if (mode === 'classic') saveClassic(classic);
  else if (ranked) saveRanked(ranked);
  save(mode === 'classic' ? 'best' : 'ranked-best', String(best[mode]));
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

function setState(next: GameState): void {
  if (mode === 'classic') classic.state = next;
  else if (ranked) ranked.state = next;
  best[mode] = Math.max(best[mode], next.score);
}

const remember = (previous: GameState) => {
  classic.history = [...classic.history, previous].slice(-UNDO_LIMIT);
};

function play(direction: Direction): void {
  unlockSound();
  const state = currentState();
  if (!state || !ui.result.hidden || statusOf(state) !== 'playing') return;

  const result = move(state, direction);
  if (!result) {
    board.nudge(direction);
    return;
  }
  if (mode === 'classic') remember(state);
  else timeMove();
  setState(result.state);

  board.play(result);
  if (result.merges.length) playMerge(Math.max(...result.merges.map((merge) => merge.value)));
  else playSlide();
  if (result.gained) floatPoints(ui.score, `+${format(result.gained)}`);
  ui.announcer.textContent = result.gained
    ? `Plus ${result.gained}. Score ${result.state.score}.`
    : `Moved ${direction}.`;
  update();
  saveSoon();
  showStatus(550);
}

let lastMoveAt = performance.now();

function timeMove(): void {
  const now = performance.now();
  ranked?.gaps.push(Math.floor(now - lastMoveAt));
  lastMoveAt = now;
}

function undo(): void {
  const previous = classic.history.at(-1);
  if (mode !== 'classic' || !previous) return;
  const otherGame = previous.seed !== classic.state.seed;
  classic = { state: previous, history: classic.history.slice(0, -1) };
  board.show(previous.tiles, otherGame);
  ui.announcer.textContent = `Undone. Score ${previous.score}.`;
  update();
  saveSoon();
  showStatus(0);
}

/** The old game goes into the undo history, so a mistaken tap loses nothing. */
function newClassicGame(): void {
  if (classic.state.moves) remember(classic.state);
  classic.state = newGame(randomSeed());
  ui.announcer.textContent = 'New game.';
  saveSoon();
  showGame();
}

let deals = 0;

/** Asks the server for a new game. The old one is kept until that has worked. */
async function newRankedGame(): Promise<void> {
  const deal = ++deals;
  if (!ranked) {
    board.show([], true);
    update();
  }
  showResult({ title: 'Starting…' });
  try {
    const sayHello = load('name') !== null && Date.now() - Number(load('seen')) > DAY_MS;
    const { seed, token } = await startRanked(playerKey(), sayHello);
    if (sayHello) save('seen', String(Date.now()));
    if (deal !== deals) return;
    ranked = { state: newGame(seed), token, gaps: [], placement: null };
    lastMoveAt = performance.now();
    saveRanked(ranked);
    if (mode !== 'ranked') return;
    ui.announcer.textContent = 'New ranked game.';
    showGame();
  } catch (error) {
    if (deal !== deals || mode !== 'ranked') return;
    showResult({
      title: 'No game yet',
      text: (error as Error).message,
      primary: ['Try again', () => void newRankedGame()],
      secondary: ranked ? ['Back to my game', showGame] : ['Play Classic', () => setMode('classic')],
    });
  }
}

function askForNewGame(): void {
  if (mode === 'classic') return newClassicGame();
  if (!ranked || !ranked.state.moves || ranked.placement) return void newRankedGame();
  showResult({
    title: 'Start over?',
    text: 'You will lose this ranked game and its score.',
    primary: ['Keep this game', showGame],
    secondary: ['Start over', () => void newRankedGame()],
  });
}

function keepPlaying(): void {
  const state = currentState();
  if (!state) return;
  setState({ ...state, keepPlaying: true });
  saveSoon();
  showStatus(0);
}

function setMode(next: Mode): void {
  if (next === mode) return;
  savePending();
  deals++; // forget any ranked game still on its way
  mode = next;
  save('mode', mode);
  showMode();
}

/* ---------- Screen ---------- */

function showMode(): void {
  document.documentElement.dataset.mode = mode;
  ui.classic.setAttribute('aria-pressed', String(mode === 'classic'));
  ui.ranked.setAttribute('aria-pressed', String(mode === 'ranked'));
  if (mode === 'ranked' && !ranked) void newRankedGame();
  else showGame();
}

/** Draws the current game from scratch. */
function showGame(): void {
  const state = currentState();
  if (!state) return;
  board.show(state.tiles, true);
  update();
  showStatus(0);
}

function update(): void {
  ui.score.textContent = format(currentState()?.score ?? 0);
  ui.best.textContent = format(best[mode]);
  ui.scores.classList.toggle('long', best[mode] >= 100_000);
  ui.undo.disabled = classic.history.length === 0;
}

type Choice = [label: string, action: () => void];

interface Result {
  title: string;
  text?: string;
  /** Shows the nickname form. */
  form?: boolean;
  primary?: Choice;
  secondary?: Choice;
}

let resultTimer = 0;

function setChoice(button: HTMLButtonElement, choice: Choice | undefined): void {
  button.hidden = !choice;
  button.textContent = choice?.[0] ?? '';
  button.onclick = choice?.[1] ?? null;
}

function showResult({ title, text = '', form = false, primary, secondary }: Result): void {
  clearTimeout(resultTimer);
  ui.resultTitle.textContent = title;
  ui.resultText.textContent = text;
  ui.save.hidden = !form;
  ui.saveError.textContent = '';
  setChoice(ui.resultPrimary, primary);
  setChoice(ui.resultSecondary, secondary);
  ui.result.hidden = false;
  // With a form, focus stays off the field: keys still being mashed would end up in it.
  (primary ? ui.resultPrimary : ui.result).focus({ preventScroll: true });
}

function hideResult(): void {
  if (ui.result.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
  ui.result.hidden = true;
}

/** Shows the win or game over screen if there is one, after the last move has landed. */
function showStatus(delay: number): void {
  clearTimeout(resultTimer);
  const state = currentState();
  if (!state) return;
  const status = statusOf(state);
  if (status === 'playing') return hideResult();
  resultTimer = window.setTimeout(status === 'won' ? showWin : showOver, delay);
}

function showWin(): void {
  showResult({
    title: 'You made 2048!',
    text: `${format(currentState()!.score)} points so far. How high can you go?`,
    primary: ['Keep going', keepPlaying],
    secondary: mode === 'classic' ? ['New game', newClassicGame] : undefined,
  });
  playWin();
  celebrate(ui.result);
}

function scoreLine(): string {
  const { score } = currentState()!;
  const points = `${format(score)} points`;
  return score === best[mode] ? `${points}, your best yet.` : `You scored ${points}.`;
}

function showOver(): void {
  if (mode === 'classic') {
    showResult({
      title: 'No moves left',
      text: scoreLine(),
      primary: ['New game', newClassicGame],
      secondary: classic.history.length ? ['Undo last move', undo] : undefined,
    });
  } else if (ranked!.placement) {
    return showPlacement(); // already saved and already heard
  } else {
    showSaveForm();
  }
  playOver();
}

function showSaveForm(): void {
  const name = load('name');
  ui.nickname.value ||= name ?? '';
  ui.saveNote.hidden = name !== null; // only worth explaining once
  showResult({
    title: 'No moves left',
    text: scoreLine(),
    form: true,
    secondary: ['New game', () => void newRankedGame()],
  });
}

function showPlacement(boards?: Boards): void {
  const { name, month, all } = ranked!.placement!;
  const { score } = ranked!.state;
  const best = month ?? all;
  const period = month ? 'this month' : 'of all time';
  const overall = month ? ` Number ${format(all.rank)} of all time.` : '';
  const improved = best.best <= score;
  showResult({
    title: improved ? `Number ${format(best.rank)} ${period}` : 'Score saved',
    text: improved
      ? `${format(score)} points saved for ${name}.${overall}`
      : `Your best ${period} is still ${format(best.best)}, at number ${format(best.rank)}.`,
    primary: ['See leaderboard', () => openLeaders(boards)],
    secondary: ['New game', () => void newRankedGame()],
  });
}

async function submit(name: string, rename = false): Promise<void> {
  const game = ranked;
  if (!game || ui.saveButton.disabled) return;
  ui.saveButton.disabled = true;
  ui.saveButton.textContent = 'Saving…';
  ui.saveError.textContent = '';
  if (ui.save.hidden) showResult({ title: 'Saving…' }); // coming from the question about the name
  try {
    const { placement, boards } = await submitScore({
      token: game.token,
      moves: game.state.moves,
      gaps: game.gaps,
      name,
      player: playerKey(),
      rename,
    });
    game.placement = placement;
    save('name', placement.name);
    if (game !== ranked) return;
    saveRanked(game);
    if (mode === 'ranked') showPlacement(boards);
  } catch (error) {
    if (game !== ranked || mode !== 'ranked') return;
    if (error instanceof ApiError && error.from) return askToRename(error.from, name);
    // This tab may have been open since before the name was changed elsewhere.
    if (error instanceof ApiError && name === load('name')) {
      const current = await syncName();
      if (current && current !== name && game === ranked && mode === 'ranked') {
        ui.saveButton.disabled = false;
        return submit(current);
      }
    }
    if (ui.save.hidden) showSaveForm();
    ui.saveError.textContent = (error as Error).message;
  } finally {
    ui.saveButton.disabled = false;
    ui.saveButton.textContent = 'Save score';
  }
}

/** One browser is one player, so a different name means a new name for the same player. */
function askToRename(from: string, to: string): void {
  showResult({
    title: 'Change your name?',
    text: `${from} becomes ${to}, and your scores come with you. You can change it once a week.`,
    primary: [`Stay ${from}`, () => void submit(from)],
    secondary: ['Change name', () => void submit(to, true)],
  });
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
ui.classic.onclick = () => setMode('classic');
ui.ranked.onclick = () => setMode('ranked');
ui.leaders.onclick = () => openLeaders();
ui.undo.onclick = undo;
ui.newGame.onclick = askForNewGame;
ui.save.onsubmit = (event) => {
  event.preventDefault();
  void submit(ui.nickname.value.trim());
};
addEventListener('name-changed', () => {
  ui.nickname.value = load('name') ?? '';
});
addEventListener('pointerup', unlockSound);

/* ---------- Start ---------- */

applyTheme(document.documentElement.dataset.theme === 'dark');
applySound(load('sound') === 'on');
listen(play, undo);
showMoveLetters($('move-letters'));
if (!load('game')) saveClassic(classic);
showMode();
void syncName();

// Anonymous visit counts and loading speed, shown in the Vercel dashboard. No cookies.
if (import.meta.env.PROD) {
  inject({ mode: 'production' });
  injectSpeedInsights();
}

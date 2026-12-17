import { inject } from '@vercel/analytics';
import { injectSpeedInsights } from '@vercel/speed-insights';
import { ApiError, startGame, submitScore, type Boards } from './api';
import { Board } from './board';
import { nextChallenge, todayUTC } from './daily';
import { celebrate, floatPoints } from './effects';
import { isBlocked, move, newGame, statusOf, type Direction, type GameState } from './engine';
import { listen } from './input';
import { showMoveLetters } from './layout';
import { describeTwist, STAR_GOALS, starLine } from './twists';
import { openLeaders } from './leaders';
import { syncName } from './profile';
import { playMerge, playOver, playSlide, playWin, setSound, unlockSound } from './sound';
import {
  load,
  loadClassic,
  loadOnline,
  playerKey,
  save,
  saveClassic,
  saveOnline,
  type ClassicGame,
  type Online,
  type Placement,
  type RankedGame,
} from './storage';

type Mode = 'classic' | Online;
const MODES: Mode[] = ['classic', 'ranked', 'daily'];
const BEST_KEY: Record<Mode, string> = { classic: 'best', ranked: 'ranked-best', daily: 'daily-best' };

const UNDO_LIMIT = 20;
const DAY_MS = 86_400_000;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const ui = {
  scores: $('scores'),
  score: $('score'),
  best: $('best'),
  classic: $<HTMLButtonElement>('mode-classic'),
  ranked: $<HTMLButtonElement>('mode-ranked'),
  daily: $<HTMLButtonElement>('mode-daily'),
  dailyDate: $('daily-date'),
  dailyTwist: $('daily-twist'),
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
let mode: Mode = MODES.find((known) => known === load('mode')) ?? 'ranked';
let classic: ClassicGame = loadClassic() ?? { state: newGame(randomSeed()), history: [] };
/** Games dealt by the server, null until there is one. */
const online: Record<Online, RankedGame | null> = { ranked: loadOnline('ranked'), daily: loadOnline('daily') };
/** Today's challenge, when it was already played on another device of this player. */
let dailyDone: Placement | null = null;

const best = Object.fromEntries(
  MODES.map((kind) => [kind, Math.max(Number(load(BEST_KEY[kind])) || 0, currentOf(kind)?.score ?? 0)]),
) as Record<Mode, number>;

function currentOf(kind: Mode): GameState | null {
  return kind === 'classic' ? classic.state : (online[kind]?.state ?? null);
}

/** The Ranked or Daily game on screen, if that is the mode. */
const onlineGame = (): RankedGame | null => (mode === 'classic' ? null : online[mode]);
const currentState = () => currentOf(mode);

/* ---------- Saving on this device ---------- */

let saveTimer = 0;

function saveNow(): void {
  clearTimeout(saveTimer);
  saveTimer = 0;
  const game = onlineGame();
  if (mode === 'classic') saveClassic(classic);
  else if (game) saveOnline(mode, game);
  save(BEST_KEY[mode], String(best[mode]));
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
  const game = onlineGame();
  if (mode === 'classic') classic.state = next;
  else if (game) game.state = next;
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
    if (isBlocked(state, direction)) remindOfTwist();
    return;
  }
  if (mode === 'classic') remember(state);
  else timeMove();
  setState(result.state);

  board.play(result);
  sayTwistEvents(result);
  if (result.merges.length) playMerge(Math.max(...result.merges.map((merge) => merge.value)));
  else playSlide();
  const { events } = result;
  const why = events.rockBroken ? ' Rock broken!' : events.dodged ? ' Dodged!' : result.merges.some((m) => m.golden) ? ' Golden!' : '';
  if (result.gained) floatPoints(ui.score, `+${format(result.gained)}${why}`);
  else if (events.bitten) floatPoints(ui.score, 'Chomp!');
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
  onlineGame()?.gaps.push(Math.floor(now - lastMoveAt));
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

/** Asks the server for a game. A Ranked player keeps the old game until that has worked. */
async function newOnlineGame(kind: Online): Promise<void> {
  const deal = ++deals;
  if (!online[kind]) {
    board.show([], true);
    update();
  }
  showResult({ title: 'Starting…' });
  try {
    const sayHello = load('name') !== null && Date.now() - Number(load('seen')) > DAY_MS;
    const dealt = await startGame(playerKey(), sayHello, kind === 'daily');
    if (sayHello) save('seen', String(Date.now()));
    if (deal !== deals) return;
    if (dealt.done) {
      dailyDone = dealt.done;
      if (mode === 'daily') showDailyDone();
      return;
    }
    const known = online[kind];
    // The same daily game, if this browser's clock disagreed about the day.
    if (!(kind === 'daily' && known?.day === dealt.day && known?.token === dealt.token)) {
      online[kind] = {
        state: newGame(dealt.seed!, dealt.twist),
        token: dealt.token!,
        gaps: [],
        placement: null,
        day: dealt.day,
        ...(dealt.twist ? { twist: dealt.twist } : {}),
      };
      lastMoveAt = performance.now();
      saveOnline(kind, online[kind]);
    }
    if (mode !== kind) return;
    ui.announcer.textContent = kind === 'daily' ? 'Today’s challenge.' : 'New ranked game.';
    showGame();
  } catch (error) {
    if (deal !== deals || mode !== kind) return;
    showResult({
      title: 'No game yet',
      text: (error as Error).message,
      primary: ['Try again', () => void newOnlineGame(kind)],
      secondary:
        kind === 'ranked' && online.ranked ? ['Back to my game', showGame] : ['Play Classic', () => setMode('classic')],
    });
  }
}

function askForNewGame(): void {
  if (mode === 'classic') return newClassicGame();
  if (mode === 'daily') return; // one try a day
  const game = online.ranked;
  if (!game || !game.state.moves || game.placement) return void newOnlineGame('ranked');
  showResult({
    title: 'Start over?',
    text: 'You will lose this ranked game and its score.',
    primary: ['Keep this game', showGame],
    secondary: ['Start over', () => void newOnlineGame('ranked')],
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
  deals++; // forget any game still on its way
  mode = next;
  save('mode', mode);
  showMode();
}

/* ---------- Screen ---------- */

function showMode(): void {
  document.documentElement.dataset.mode = mode;
  ui.dailyDate.textContent = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(
    new Date(),
  );
  for (const kind of MODES) ui[kind].setAttribute('aria-pressed', String(mode === kind));
  if (mode === 'ranked' && !online.ranked) return void newOnlineGame('ranked');
  if (mode === 'daily') {
    if (online.daily?.day === todayUTC()) return showGame();
    if (dailyDone?.day === todayUTC()) return showDailyDone();
    return void newOnlineGame('daily');
  }
  showGame();
}

/** Draws the current game from scratch. */
function showGame(): void {
  const state = currentState();
  showTwistLine();
  if (!state) return board.dress({ tiles: [] } as unknown as GameState);
  board.show(state.tiles, true);
  board.dress(state);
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
  if (status === 'playing') {
    if (mode === 'daily' && state.twist && !state.moves && !introduced.has(onlineGame()!.token)) return showTwistCard();
    return hideResult();
  }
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
  const state = currentState()!;
  const points = `${format(state.score)} points`;
  const line = state.score === best[mode] ? `${points}, your best yet.` : `You scored ${points}.`;
  return mode === 'daily' ? `${line} ${starLine(state)}` : line;
}

function showOver(): void {
  if (mode === 'classic') {
    showResult({
      title: 'No moves left',
      text: scoreLine(),
      primary: ['New game', newClassicGame],
      secondary: classic.history.length ? ['Undo last move', undo] : undefined,
    });
  } else if (onlineGame()!.placement) {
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
    secondary: mode === 'ranked' ? ['New game', () => void newOnlineGame('ranked')] : undefined,
  });
}

function showPlacement(boards?: Boards): void {
  const game = onlineGame()!;
  const { name, month, all, today } = game.placement!;
  const { score } = game.state;

  if (today) {
    showResult({
      title: `Number ${format(today.rank)} today`,
      text: `${format(score)} points saved for ${name}. ${starLine(game.state)} ${nextChallenge()}`,
      primary: ['See leaderboard', () => openLeaders(boards, 'today')],
      secondary: ['Play Ranked', () => setMode('ranked')],
    });
    return;
  }
  const best = month ?? all!;
  const period = month ? 'this month' : 'of all time';
  const overall = month ? ` Number ${format(all!.rank)} of all time.` : '';
  const improved = best.best <= score;
  showResult({
    title: improved ? `Number ${format(best.rank)} ${period}` : 'Score saved',
    text: improved
      ? `${format(score)} points saved for ${name}.${overall}`
      : `Your best ${period} is still ${format(best.best)}, at number ${format(best.rank)}.`,
    primary: ['See leaderboard', () => openLeaders(boards, 'month')],
    secondary: ['New game', () => void newOnlineGame('ranked')],
  });
}

/** Today's challenge was already played, on another device of this player. */
function showDailyDone(): void {
  const { name, today } = dailyDone!;
  board.show([], true);
  board.dress({ tiles: [] } as unknown as GameState);
  update();
  showResult({
    title: 'You played today',
    text: `${name} scored ${format(today!.best)}, number ${format(today!.rank)} today. ${nextChallenge()}`,
    primary: ['See leaderboard', () => openLeaders(undefined, 'today')],
    secondary: ['Play Ranked', () => setMode('ranked')],
  });
}

async function submit(name: string, rename = false): Promise<void> {
  const kind = mode;
  const game = onlineGame();
  if (kind === 'classic' || !game || ui.saveButton.disabled) return;
  const stillHere = () => game === online[kind] && mode === kind;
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
    saveOnline(kind, game);
    if (stillHere()) showPlacement(boards);
  } catch (error) {
    if (!stillHere()) return;
    if (error instanceof ApiError && error.from) return askToRename(error.from, name);
    // This tab may have been open since before the name was changed elsewhere.
    if (error instanceof ApiError && name === load('name')) {
      const current = await syncName();
      if (current && current !== name && stillHere()) {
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

/* ---------- Daily twists ---------- */

/** Games whose twist card was already shown on this visit. */
const introduced = new Set<string>();

/** Before the first move of the day: what is special today, in one sentence. */
function showTwistCard(): void {
  const game = onlineGame()!;
  const info = describeTwist(game.state.twist!);
  showResult({
    title: `${info.icon} ${info.title}`,
    text: `${info.rule} ${STAR_GOALS}`,
    primary: ['Let’s go', () => {
      introduced.add(game.token);
      hideResult();
      board.pointAtShark();
    }],
  });
}

/** The reminder under the board. */
function showTwistLine(): void {
  const twist = mode === 'daily' ? online.daily?.state.twist : undefined;
  ui.dailyTwist.textContent = twist ? describeTwist(twist).reminder : '';
}

/** Draws attention to the reminder, for example when the missing arrow is pressed. */
function remindOfTwist(): void {
  ui.announcer.textContent = ui.dailyTwist.textContent;
  ui.dailyTwist.classList.remove('twist-flash');
  void ui.dailyTwist.offsetWidth; // restart the animation
  ui.dailyTwist.classList.add('twist-flash');
  floatPoints(ui.score, ui.dailyTwist.textContent ?? '');
}

/** Tells screen readers what the twist did. */
function sayTwistEvents({ events }: ReturnType<typeof move> & object): void {
  if (events.bitten) ui.announcer.textContent = `The shark ate your ${events.bitten.value}.`;
  if (events.dodged) ui.announcer.textContent = 'The shark bit an empty square. Plus 50.';
  if (events.rockBroken) ui.announcer.textContent = 'The rock broke. Plus 100.';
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
ui.daily.onclick = () => setMode('daily');
// The leaderboard opens on the tab for the mode being played. Classic has no board, so it shows Ranked.
ui.leaders.onclick = () => openLeaders(undefined, mode === 'daily' ? 'today' : 'month');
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

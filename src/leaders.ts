import { fetchBoards, type Boards, type LeaderRow } from './api';
import { nextChallenge } from './daily';
import { openProfile, syncName } from './profile';
import { load } from './storage';

export type Period = 'today' | 'month' | 'all';
const PERIODS: Period[] = ['today', 'month', 'all'];

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const dialog = $<HTMLDialogElement>('leaders');
const list = $('leaders-list');
const note = $('leaders-note');
const message = $('leaders-message');
const retry = message.querySelector('button')!;
const tabs: Record<Period, HTMLElement> = { today: $('leaders-today'), month: $('leaders-month'), all: $('leaders-all') };
const format = new Intl.NumberFormat('en').format;

let period: Period = 'month';
let boards: Boards | null = null;
let request = 0;

const inUTC = (options: Intl.DateTimeFormatOptions, date = new Date()) =>
  new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' }).format(date);

/** "1 January": when the server starts the next monthly race. */
function nextRace(): string {
  const now = new Date();
  return inUTC({ day: 'numeric', month: 'long' }, new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)));
}

/** Says exactly which games a tab shows, so Daily and Ranked are never mixed up. */
function describe(tab: Period): string {
  if (tab === 'today') return `Today’s Daily Challenge, ${inUTC({ day: 'numeric', month: 'long' })}. ${nextChallenge()}`;
  if (tab === 'month') return `Ranked games in ${inUTC({ month: 'long' })}. Starts fresh on ${nextRace()}.`;
  return 'Ranked games, best ever.';
}

function say(text: string | null, canRetry = false): void {
  message.hidden = text === null;
  message.querySelector('p')!.textContent = text;
  retry.hidden = !canRetry;
}

function drawRow(row: LeaderRow, index: number, me: string | undefined): HTMLElement {
  const item = document.createElement('li');
  const part = (className: string, text: string) => {
    const span = document.createElement('span');
    span.className = className;
    span.textContent = text; // nicknames are typed by strangers: never as HTML
    item.append(span);
    return span;
  };
  part('place', String(index + 1));
  const chip = part('chip', String(row.tile));
  chip.dataset.value = row.tile > 8192 ? 'max' : String(row.tile);
  chip.title = 'Biggest tile';
  part('name', row.name);
  part('points-total', format(row.score));
  if (row.name.toLowerCase() === me) item.className = 'mine';
  return item;
}

function draw(): void {
  for (const key of PERIODS) tabs[key].setAttribute('aria-pressed', String(key === period));
  note.textContent = describe(period);
  if (!boards) return;

  const name = load('name');
  const me = name?.toLowerCase();
  $('leaders-me').textContent = name ? `You play as ${name}.` : 'Played on another device?';
  const rows = boards[period] ?? [];
  list.replaceChildren(...rows.map((row, index) => drawRow(row, index, me)));
  if (rows.length) say(null);
  else if (period === 'today') say('Nobody has played today’s challenge yet. Be the first!');
  else if (period === 'month') say('No Ranked scores yet this month. Finish a Ranked game to take first place.');
  else say('No Ranked scores yet. Finish a Ranked game to take first place.');
  list.querySelector('.mine')?.scrollIntoView({ block: 'center' });
}

async function refresh(): Promise<void> {
  const current = ++request;
  boards = null;
  list.replaceChildren();
  say('Loading scores…');
  draw();
  try {
    const latest = await fetchBoards();
    if (current !== request) return;
    boards = latest;
    draw();
  } catch (error) {
    if (current === request) say((error as Error).message, true);
  }
}

/** Opens the leaderboard, on a tab if given. Pass boards to show what the server just sent. */
export function openLeaders(latest?: Boards, tab?: Period): void {
  if (tab) period = tab;
  if (!dialog.open) {
    dialog.showModal();
    void syncName();
  }
  if (!latest) return void refresh();
  request++;
  boards = latest;
  draw();
}

for (const key of PERIODS) {
  tabs[key].onclick = () => {
    period = key;
    draw();
  };
}
addEventListener('name-changed', draw);
retry.onclick = () => void refresh();
$('open-profile').onclick = () => openProfile((latest) => (latest ? openLeaders(latest) : void refresh()));
$('close-leaders').onclick = () => dialog.close();
dialog.onclick = (event) => {
  if (event.target === dialog) dialog.close(); // a click on the backdrop
};

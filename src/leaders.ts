import { fetchLeaders, type LeaderRow } from './api';
import { load } from './storage';

const dialog = document.getElementById('leaders') as HTMLDialogElement;
const list = document.getElementById('leaders-list')!;
const message = document.getElementById('leaders-message')!;
const retry = message.querySelector('button')!;
const format = new Intl.NumberFormat('en').format;

let request = 0;

function say(text: string | null, canRetry = false): void {
  message.hidden = text === null;
  message.querySelector('p')!.textContent = text;
  retry.hidden = !canRetry;
}

function show(rows: LeaderRow[]): void {
  const me = load('name')?.toLowerCase();
  list.replaceChildren(
    ...rows.map((row, index) => {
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
    }),
  );
  say(rows.length ? null : 'No scores yet. Finish a ranked game to take first place.');
}

async function refresh(): Promise<void> {
  const current = ++request;
  list.replaceChildren();
  say('Loading scores…');
  try {
    const rows = await fetchLeaders();
    if (current === request) show(rows);
  } catch (error) {
    if (current === request) say((error as Error).message, true);
  }
}

/** Opens the leaderboard. Pass rows to show a list the server just sent. */
export function openLeaders(rows?: LeaderRow[]): void {
  if (!dialog.open) dialog.showModal();
  if (!rows) return void refresh();
  request++;
  show(rows);
  list.querySelector('.mine')?.scrollIntoView({ block: 'center' });
}

retry.onclick = () => void refresh();
document.getElementById('close-leaders')!.onclick = () => dialog.close();
dialog.onclick = (event) => {
  if (event.target === dialog) dialog.close(); // a click on the backdrop
};

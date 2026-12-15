import { changeName, newCode, useCode, whoAmI, type Boards } from './api';
import { load, playerKey, save } from './storage';

/** The "Your name" window: changing the name, and moving to another device. */

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const dialog = $<HTMLDialogElement>('profile');
const status = $('profile-status');
const nameForm = $<HTMLFormElement>('profile-name');
const nameInput = $<HTMLInputElement>('profile-name-input');
const codeSection = $('profile-code');
const codeButton = $<HTMLButtonElement>('profile-code-new');
const codeText = $('profile-code-text');
const joinForm = $<HTMLFormElement>('profile-join');
const joinInput = $<HTMLInputElement>('profile-join-input');
const joinNote = $('profile-join-note');

let onChange: (boards?: Boards) => void = () => {};

function show(name: string | null): void {
  $('profile-intro').textContent = name
    ? `You play as ${name}.`
    : 'You get a name when you save your first ranked score.';
  nameForm.hidden = codeSection.hidden = name === null;
  nameInput.value = name ?? '';
  joinNote.textContent = name ? `You stop being ${name} here, and those scores move to the other name.` : '';
}

/** Runs one request at a time, with the buttons off and any problem shown in words. */
async function run(working: string, action: () => Promise<string>): Promise<void> {
  const buttons = dialog.querySelectorAll<HTMLButtonElement>('button:not([aria-label])');
  buttons.forEach((button) => (button.disabled = true));
  status.textContent = working;
  try {
    status.textContent = await action();
  } catch (error) {
    status.textContent = (error as Error).message;
  } finally {
    buttons.forEach((button) => (button.disabled = false));
  }
}

function setName(name: string): void {
  const changed = name !== load('name');
  save('name', name);
  show(name);
  if (changed) dispatchEvent(new Event('name-changed')); // it is also shown elsewhere on the page
}

/**
 * Asks the server what this player is called, as the name may have been changed
 * on another device or by the site's owner. Gives null when the player is no
 * longer known, and undefined when there is nothing to ask or no answer.
 */
export async function syncName(): Promise<string | null | undefined> {
  if (!load('name') || !load('player')) return undefined;
  try {
    const name = await whoAmI(playerKey());
    if (name) setName(name);
    return name;
  } catch {
    return undefined; // the game works without it
  }
}

nameForm.onsubmit = (event) => {
  event.preventDefault();
  void run('Saving…', async () => {
    const { name, boards } = await changeName(playerKey(), nameInput.value.trim());
    setName(name);
    onChange(boards);
    return `Done. You play as ${name} now.`;
  });
};

codeButton.onclick = () =>
  void run('Making a code…', async () => {
    codeText.textContent = await newCode(playerKey());
    codeText.hidden = false;
    return 'Write this code down or take a photo. It won’t be shown again.';
  });

joinForm.onsubmit = (event) => {
  event.preventDefault();
  void run('Checking the code…', async () => {
    const { name, boards } = await useCode(playerKey(), joinInput.value);
    joinInput.value = '';
    codeText.hidden = true;
    setName(name);
    onChange(boards);
    return `Welcome back, ${name}. That code is used up now, so make a new one when you need it.`;
  });
};

export function openProfile(changed: (boards?: Boards) => void): void {
  onChange = changed;
  status.textContent = '';
  codeText.hidden = true;
  const known = load('name');
  show(known);
  dialog.showModal();
  void syncName().then((name) => {
    if (name === null) show(null); // forgotten after three months away
    if (name !== undefined && name !== known) onChange();
  });
}

$('close-profile').onclick = () => dialog.close();
dialog.onclick = (event) => {
  if (event.target === dialog) dialog.close(); // a click on the backdrop
};

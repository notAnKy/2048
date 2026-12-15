import { load, save } from './storage';

/**
 * Finds out what is printed on the player's W, A, S and D keys, so the help
 * says ZQSD on an AZERTY keyboard. The keys themselves are matched by position
 * and work on every layout.
 */

const MOVE_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD'] as const;

/** Not in TypeScript's DOM types yet; only Chrome, Edge and similar have it. */
interface KeyboardApi {
  getLayoutMap(): Promise<{ get(code: string): string | undefined }>;
}

/** The four letters, such as "WASD" or "ZQSD", or null if they are not all Latin letters. */
export function moveLetters(letterOn: (code: string) => string | undefined): string | null {
  const letters = MOVE_KEYS.map((code) => letterOn(code) ?? '').join('').toUpperCase();
  return /^[A-Z]{4}$/.test(letters) ? letters : null;
}

export function showMoveLetters(label: HTMLElement): void {
  const show = (letters: string | null) => {
    if (!letters) return;
    label.textContent = letters;
    if (letters !== load('keys')) save('keys', letters);
  };
  const remembered = load('keys');
  if (remembered && /^[A-Z]{4}$/.test(remembered)) label.textContent = remembered;

  const { keyboard } = navigator as Navigator & { keyboard?: KeyboardApi };
  if (keyboard) {
    const ask = () =>
      keyboard
        .getLayoutMap()
        .then((map) => show(moveLetters((code) => map.get(code))))
        .catch(() => {}); // the help just stays as it is
    void ask();
    addEventListener('focus', () => void ask()); // the layout may have been switched meanwhile
    return;
  }

  // Firefox and Safari: learn it from the first letter that tells the layouts apart.
  addEventListener('keydown', ({ code, key }) => {
    if (code === 'KeyW' && /^[zw]$/i.test(key)) show(key.toLowerCase() === 'z' ? 'ZQSD' : 'WASD');
    if (code === 'KeyA' && /^[qa]$/i.test(key)) show(key.toLowerCase() === 'q' ? 'ZQSD' : 'WASD');
  });
}

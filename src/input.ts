import type { Direction } from './engine';

// Physical key positions, so WASD is ZQSD on an AZERTY keyboard.
const KEYS: Record<string, Direction> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  KeyW: 'up',
  KeyS: 'down',
  KeyA: 'left',
  KeyD: 'right',
};

/** U sits in the same place on AZERTY and QWERTY. Z also works, except where it moves the tiles. */
const isUndo = ({ code, key }: KeyboardEvent) => code === 'KeyU' || key.toLowerCase() === 'z';

const SWIPE_PX = 22;

/** True while the player is typing or reading something in front of the board. */
const busy = (target: EventTarget | null) =>
  target instanceof HTMLInputElement || document.querySelector('dialog[open]') !== null;

export function listen(onMove: (direction: Direction) => void, onUndo: () => void): void {
  addEventListener('keydown', (event) => {
    // Untrusted events come from scripts, such as a pasted autoplayer, not from a keyboard.
    if (!event.isTrusted || event.altKey || event.shiftKey || busy(event.target)) return;
    const direction = KEYS[event.code];
    if (direction && !event.ctrlKey && !event.metaKey) {
      event.preventDefault(); // keep arrow keys from scrolling the page
      if (!event.repeat) onMove(direction);
    } else if (isUndo(event) && !(event.ctrlKey && event.code === 'KeyU')) {
      event.preventDefault();
      onUndo();
    }
  });

  let start: { id: number; x: number; y: number } | null = null;
  let swiped = false;

  addEventListener('pointerdown', (event) => {
    swiped = false;
    // A second finger means pinch-zoom, not a swipe.
    start = event.isTrusted && event.isPrimary && !busy(event.target) ? { id: event.pointerId, x: event.clientX, y: event.clientY } : null;
  });

  // Reacts as soon as the finger has clearly moved, without waiting for it to lift.
  addEventListener('pointermove', (event) => {
    if (!start || !event.isTrusted || event.pointerId !== start.id) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_PX) return;
    start = null;
    swiped = true;
    if (Math.abs(dx) > Math.abs(dy)) onMove(dx > 0 ? 'right' : 'left');
    else onMove(dy > 0 ? 'down' : 'up');
  });

  const end = () => {
    start = null;
  };
  addEventListener('pointerup', end);
  addEventListener('pointercancel', end);

  // A swipe that starts and ends on the same button must not also press it.
  addEventListener(
    'click',
    (event) => {
      if (swiped && event.detail > 0) event.stopPropagation();
      swiped = false;
    },
    { capture: true },
  );
}

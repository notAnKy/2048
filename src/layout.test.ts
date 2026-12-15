import { describe, expect, it } from 'vitest';
import { moveLetters } from './layout';

const keyboard = (w: string, a: string, s: string, d: string) => {
  const map: Record<string, string> = { KeyW: w, KeyA: a, KeyS: s, KeyD: d };
  return (code: string) => map[code];
};

describe('move letters', () => {
  it('names the keys as they are printed', () => {
    expect(moveLetters(keyboard('w', 'a', 's', 'd'))).toBe('WASD');
    expect(moveLetters(keyboard('z', 'q', 's', 'd'))).toBe('ZQSD');
  });

  it('gives up on keys that are not Latin letters', () => {
    expect(moveLetters(keyboard('ص', 'ش', 'س', 'ي'))).toBeNull();
    expect(moveLetters(keyboard(',', 'a', 'o', 'e'))).toBeNull();
    expect(moveLetters(() => undefined)).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import { networkOf } from './limiter';
import { checkPace } from './pace';

const repeat = (count: number, gap: (i: number) => number) => Array.from({ length: count }, (_, i) => gap(i));
const total = (gaps: number[]) => gaps.reduce((a, b) => a + b, 0);
const check = (gaps: number[], elapsed = total(gaps) + 500) => checkPace(gaps, gaps.length, elapsed);

describe('pace', () => {
  it('accepts people', () => {
    expect(check(repeat(400, (i) => 180 + ((i * 53) % 240)))).toBeNull(); // relaxed
    expect(check(repeat(900, (i) => 70 + ((i * 29) % 50)))).toBeNull(); // very fast fingers
    expect(check(repeat(300, (i) => (i % 2 ? 15 : 190 + (i % 60))))).toBeNull(); // two keys pressed together
    expect(check(repeat(200, (i) => (i === 90 ? 3_600_000 : 150 + ((i * 31) % 80))))).toBeNull(); // lunch break
  });

  it('refuses superhuman speed, even in one stretch of a slow game', () => {
    expect(check(repeat(500, (i) => 10 + (i % 7)))).toMatch(/too fast/);
    expect(check(repeat(500, (i) => (i > 200 && i < 300 ? 20 + (i % 5) : 400 + ((i * 37) % 200))))).toMatch(/too fast/);
  });

  it('refuses the steady beat of a script, also with pauses added', () => {
    expect(check(repeat(400, () => 200))).toMatch(/by hand/);
    expect(check(repeat(400, (i) => (i % 50 === 0 ? 3000 : 250 + (i % 4))))).toMatch(/by hand/);
  });

  it('refuses invented times', () => {
    const slow = repeat(300, (i) => 300 + ((i * 41) % 200));
    expect(check(slow, 30_000)).toBeTruthy(); // claims more time than has passed
    expect(checkPace(slow.slice(1), 300, 1e6)).toBeTruthy();
    expect(checkPace([-5, 1.5], 2, 1e6)).toBeTruthy();
    expect(checkPace(undefined, 2, 1e6)).toBeTruthy();
  });
});

describe('networks', () => {
  it('counts one IPv6 customer as one address', () => {
    expect(networkOf('2001:db8:1:2:aaaa::1')).toBe(networkOf('2001:0db8:1:2:bbbb:1:2:3'));
    expect(networkOf('2001:db8::1')).toBe('2001:db8:0:0');
    expect(networkOf('2001:db8:1:2::1')).not.toBe(networkOf('2001:db8:1:3::1'));
    expect(networkOf('8.8.8.8')).toBe('8.8.8.8');
  });
});

import { starsFor, type GameState, type Twist } from './engine';

/** How each Daily twist is explained to players: one short sentence each. */

export interface TwistInfo {
  icon: string;
  title: string;
  /** Said once, on the card before the first move. */
  rule: string;
  /** Shown under the board while playing. */
  reminder: string;
}

/** 1st, 2nd, 3rd, 4th, 11th, 21st... */
const ordinal = (n: number) => {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${suffix}`;
};

const ARROW_NAMES = { up: 'Up', down: 'Down', left: 'Left', right: 'Right' } as const;

export function describeTwist(twist: Twist): TwistInfo {
  switch (twist.kind) {
    case 'shark':
      return {
        icon: '🦈',
        title: 'The Shark is hungry',
        rule: `Every ${twist.every} moves it bites the square it is on, so keep your big tiles away from it. A bite on an empty square earns +50.`,
        reminder: `🦈 The shark bites every ${twist.every} moves. Dodge it for +50.`,
      };
    case 'rock':
      return {
        icon: '🪨',
        title: 'A rock is in the way',
        rule: 'Nothing can move through it. Join two tiles right next to it to break it for +100.',
        reminder: '🪨 Join two tiles next to the rock to break it for +100.',
      };
    case 'no-arrow': {
      const arrow = ARROW_NAMES[twist.direction];
      return {
        icon: '🚫',
        title: `No ${arrow} today`,
        rule: `The ${arrow} arrow and ${arrow.toLowerCase()} swipe do nothing today. Plan around it!`,
        reminder: `🚫 No ${arrow} today.`,
      };
    }
    case 'golden':
      return {
        icon: '⭐',
        title: 'Golden tiles',
        rule: `Every ${ordinal(twist.every)} new tile is golden. Join it with a match for triple points!`,
        reminder: `⭐ Golden tiles score triple when you join them.`,
      };
  }
}

export const STAR_GOALS = 'Stars: ⭐ for 256, ⭐⭐ for 512, ⭐⭐⭐ for 1024.';

/** "⭐⭐ 2 of 3 stars." or how to get the first one. */
export function starLine(state: GameState): string {
  const stars = starsFor(state);
  if (stars === 0) return 'Make 256 for your first star.';
  return `${'⭐'.repeat(stars)} ${stars} of 3 stars.`;
}

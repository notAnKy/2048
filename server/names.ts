import { DataSet, englishDataset, englishRecommendedTransformers, RegExpMatcher } from 'obscenity';
import { ALLOWED_NAMES, BLOCKED_WORDS, SWEARING_ALLOWED } from './words.js';

/**
 * Decides which nicknames may appear on the leaderboard. This runs on the
 * server only, so it cannot be skipped from the browser. The words themselves
 * are in words.ts.
 */

const SHAPE = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} _-]{1,15}$/u;

/** Blocked words this long are also found inside a longer name. */
const INSIDE_LENGTH = 6;

/** English slurs, matched anywhere in a name, with innocent words excepted. */
const english = new RegExpMatcher({
  ...new DataSet<{ originalWord: string }>()
    .addAll(englishDataset)
    .removePhrasesIf((phrase) => SWEARING_ALLOWED.has(phrase.metadata?.originalWord ?? ''))
    .build(),
  ...englishRecommendedTransformers,
});

/** "haaallo" becomes "halo". A word of one repeated letter keeps three, so "kkk" is not mistaken for "k". */
const squash = (text: string) =>
  /^(\p{L})\1*$/u.test(text) ? text.slice(0, 3) : text.replace(/(\p{L})\1+/gu, '$1');

/** Lower case, no accents or vowel marks, Arabic letter variants made equal. */
const plain = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/[\p{M}ـ]/gu, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLowerCase();

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b' };
const unleet = (text: string) => text.replace(/[0134578]/g, (digit) => LEET[digit]!);

const blocked = new Set(BLOCKED_WORDS.map((word) => squash(plain(word))));
const longBlocked = [...blocked].filter((word) => word.length >= INSIDE_LENGTH);
const allowed = new Set(ALLOWED_NAMES.map(plain));

function isBlocked(reading: string): boolean {
  if (english.hasMatch(reading)) return true;
  return [reading, unleet(reading)].some((version) => {
    const word = squash(version);
    const bare = word.replace(/^\d+|\d+$/g, ''); // "word99"
    return blocked.has(word) || blocked.has(bare) || longBlocked.some((bad) => word.includes(bad));
  });
}

/** True when a name is fit to be shown to everyone. */
export function isClean(name: string): boolean {
  // Latin mixed with lookalike letters, as in "аdmin" with a Cyrillic а.
  if (/\p{Script=Latin}/u.test(name) && /[\p{Script=Cyrillic}\p{Script=Greek}]/u.test(name)) return false;
  // Long runs of digits are phone numbers.
  if ((name.match(/\p{N}/gu) ?? []).length >= 7) return false;

  const words = plain(name)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word && !allowed.has(word));
  const joined = words.join('');
  if (words.some(isBlocked)) return false;
  // Short pieces may be one word pulled apart, as in "n a z i": read them closed up too.
  if (words.some((word) => word.length <= 3) && isBlocked(joined)) return false;
  // Phrases such as "heil hitler" or "kill yourself" are listed without spaces.
  return !longBlocked.some((bad) => squash(joined).includes(bad));
}

/**
 * Two names with the same key are the same player: capitals, accents, spaces
 * and dashes make no difference, so "Mo_Ali" cannot pose as "Mo Ali".
 */
export const nameKey = (name: string) => plain(name).replace(/[^\p{L}\p{N}]/gu, '');

type Checked = { name: string; error?: undefined } | { name?: undefined; error: string };

/** Tidies a nickname and says what is wrong with it, if anything. */
export function checkName(raw: string): Checked {
  const name = raw.normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (!SHAPE.test(name) || nameKey(name).length < 2) {
    return { error: 'Use 2 to 16 letters or numbers for your nickname.' };
  }
  if (!isClean(name)) return { error: 'That nickname isn’t allowed. Please pick another one.' };
  return { name };
}

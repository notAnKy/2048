import naughtyWords from 'naughty-words';
import { englishDataset, englishRecommendedTransformers, RegExpMatcher } from 'obscenity';

/**
 * Decides which nicknames may appear on the leaderboard. This runs on the
 * server only, so it cannot be skipped from the browser.
 *
 * Foreign word lists: LDNOOBW via `naughty-words`, CC BY 4.0.
 */

const SHAPE = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} _-]{1,15}$/u;

/** English is matched anywhere in the name, with known-innocent words excepted. */
const english = new RegExpMatcher({ ...englishDataset.build(), ...englishRecommendedTransformers });

/** Other languages are matched as whole words, plus inside words once long enough to be unmistakable. */
const LANGUAGES = ['ar', 'fr', 'es', 'de', 'it', 'pt', 'nl', 'tr', 'ru', 'fa', 'hi', 'pl'] as const;
const INSIDE_LENGTH = 6;

/** Darija, Arabic in Latin letters, and common words the public lists miss. */
const EXTRA_WORDS = `
  zebi zebbi zebb zeb zob zobi zamel zaml kahba 9ahba qahba kahbe kahpe ka7ba 9a7ba sharmouta charmouta sharmuta charmota
  sharmoota sharmota kosomak kosomk kosommak kosok koss ksomak nikmok nikomok nikmk nikomk nik nikoumouk nique niquer ntm fdp
  tabon taboun tabboune tahan ta7an manyak manyek manyouk ayre teezi tizi 3ars metnak metnaka khawal 5awal
  connard connasse salope salaud encule enculer pute putain batard pede bougnoule bicot negro negre youpin
  puta puto mierda cabron pendejo maricon verga culero hurensohn fotze wichser schwuchtel kanake
  nazi nazis hitler heil holocaust kkk daesh rapist pedo pedophile paedo kys
  قحبة قحاب شرموطة شرموط شراميط عاهرة منيوك منيك نيك زب زبي كسمك كسختك خول معرص زامل طحان لوطي داعش هتلر
`;

/** Words used to pretend to be staff or to lure players away. */
const SCAM_WORDS = `
  admin administrator moderator mod staff support official owner system helpdesk
  http https www dotcom discord telegram whatsapp snapchat onlyfans
  giveaway robux vbucks nitro airdrop bitcoin crypto forex casino betting
`;

const squash = (text: string) => text.replace(/(.)\1+/gu, '$1');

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

const toWords = (text: string) => text.split(/\s+/).filter(Boolean);

/** Real names and everyday words that the lists would wrongly catch. */
const ALLOWED = new Set(
  toWords(`
    ana anita annalena annalise mona randi regina reginald reginaldo bob johnny peter tate conn connor isis musa pippa
    cummings cummerata cumhur dickinson dickson goedicke dell del della lo di la mariano maricarmen mose marie
    arsene arsenie arsenal assomption assmus gerbert gerberge amador amadori bellino fava negron pau pesce pinto
    pisciotta quaglia sacco sala vaca vacca holl knorr liebich cagatay bagasatulu فرج
  `).map(plain),
);
const foreign = LANGUAGES.flatMap((language) => naughtyWords[language] ?? []);
const blocked = new Set(
  [...foreign, ...toWords(EXTRA_WORDS), ...toWords(SCAM_WORDS)]
    .map((word) => squash(plain(word).replace(/[^\p{L}\p{N}]/gu, '')))
    .filter((word) => word.length >= 2),
);
const unmistakable = [...blocked].filter((word) => word.length >= INSIDE_LENGTH);

function hasBlockedWord(readings: string[]): boolean {
  return readings.some((reading) =>
    [reading, unleet(reading)].some((version) => {
      const word = squash(version);
      const bare = word.replace(/^\d+|\d+$/g, ''); // "word99"
      return blocked.has(word) || blocked.has(bare) || unmistakable.some((bad) => word.includes(bad));
    }),
  );
}

/** True when a name is fit to be shown to everyone. */
export function isClean(name: string): boolean {
  // Latin mixed with lookalike letters, as in "аdmin" with a Cyrillic а.
  if (/\p{Script=Latin}/u.test(name) && /[\p{Script=Cyrillic}\p{Script=Greek}]/u.test(name)) return false;
  // Long runs of digits are phone numbers.
  if ((name.match(/\p{N}/gu) ?? []).length >= 7) return false;

  const words = plain(name)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word && !ALLOWED.has(word));
  const readings = [...words];
  // Short pieces may be one word pulled apart, as in "f u c k": read them closed up too.
  if (words.some((word) => word.length <= 3)) readings.push(words.join(''));
  return !readings.some((reading) => english.hasMatch(reading)) && !hasBlockedWord(readings);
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
  if (!SHAPE.test(name) || nameKey(name).length < 2) return { error: 'Use 2 to 16 letters or numbers for your nickname.' };
  if (!isClean(name)) return { error: 'That nickname isn’t allowed. Please pick another one.' };
  return { name };
}

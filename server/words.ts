/**
 * Words that are not allowed in nicknames. Edit the lists freely: one word or
 * phrase without spaces, any order. Capitals, accents, repeated letters and
 * number tricks (h1tler) are handled for you.
 *
 * Rude jokes and everyday swearing are fine on purpose. What is blocked is
 * hate, violence, sexual abuse, the worst personal insults, and scams.
 *
 * English slurs and sexual words also come from the `obscenity` package, minus
 * the ones in SWEARING_ALLOWED.
 */

/** Racism, antisemitism, homophobia, nazism. */
const HATE = `
  nazi nazis neonazi hitler heilhitler siegheil himmler goebbels holocaust gestapo kkk whitepower 1488 kaffir
  bougnoule bicot negre youpin youtre pede gouine salearabe salejuif salenoir
  zamel zamil louti khawal 5awal زامل لوطي خول هتلر نازي
  maricon marica sudaca schwuchtel kanake neger judensau frocio ricchione viado ibne ciapaty
  пидор пидорас жид чурка гитлер
`;

/** Killing, suicide, terrorism. */
const VIOLENCE = `
  kill kills killed killer killing killyou killall killthem killher killhim killyourself kys hangyourself
  murder murderer suicide genocide massacre behead stabber schoolshooter schoolshooting
  terror terrorist terrorism daesh daech alqaeda binladen
  tuer tueur tuerie jetetue meurtre meurtrier assassin assassinat egorger suicidetoi pendstoi terroriste attentat
  n9tlek ne9tlek na9tlek n9atlek nqtlek nqatlek
  قتل اقتل قاتل اقتلك ساقتلك نقتلك ذبح اذبح انتحار انتحر ارهاب ارهابي داعش مجزرة
  asesino asesinar matarte suicidate suicidio terrorista
  morder umbringen selbstmord vergasen uccidere assassino ammazzati moordenaar zelfmoord
  katil oldur intihar zabic morderca samobojstwo убить убийца убью суицид террорист
`;

/** Sexual abuse, pornography, and insults about someone or their mother. */
const SEXUAL = `
  pedo pedos pedophile pedophilia paedo paedophile pedophile pederast rapist raper violeur violer violador
  porno pornhub onlyfans childporn lolicon
  pute salope ntm fdp filsdepute niquetamere encule enculer
  kahba 9ahba qahba ka7ba 9a7ba kahbe kahpe sharmouta charmouta sharmuta charmota sharmoota sharmota
  nikmok nikomok nikmk nikomk nikoumouk kosomak kosomk kosommak ksomak manyouk
  قحبة قحاب شرموطة شرموط شراميط عاهرة كسمك كسختك منيوك نيك
  puta hijodeputa hure hurensohn puttana orospu dziwka шлюха
`;

/** Pretending to be staff, and bait that leads players to other sites. */
const SCAM = `
  admin administrator moderator mod staff support official owner system helpdesk
  http https www dotcom discord telegram whatsapp snapchat
  giveaway robux vbucks nitro airdrop bitcoin crypto forex casino betting
`;

/** Words `obscenity` would block, but that are only swearing or silly. */
export const SWEARING_ALLOWED = new Set([
  'anus', 'arse', 'ass', 'bastard', 'bitch', 'bollocks', 'boob', 'cock', 'dick', 'fuck', 'jerk off', 'piss', 'prick',
  'pussy', 'scat', 'shit', 'tit', 'turd', 'twat', 'wank',
]);

/** Real names and everyday words that would be caught by accident. */
const REAL_NAMES = `
  isis negron cummings cummerata cumhur ana annalise annalena maricarmen therapist
`;

const toList = (text: string) => text.split(/\s+/).filter(Boolean);

export const BLOCKED_WORDS = [HATE, VIOLENCE, SEXUAL, SCAM].flatMap(toList);
export const ALLOWED_NAMES = toList(REAL_NAMES);

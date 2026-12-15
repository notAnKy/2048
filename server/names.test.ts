import { describe, expect, it } from 'vitest';
import { checkName, isClean } from './names';

describe('nicknames', () => {
  it.each([
    'Mo Ali', 'Mohamed', 'محمد', 'فاطمة', 'Musa', 'Peter', 'Anita', 'Ana Laura', 'Isis', 'Johnny', 'Amélie', 'Chen Wei',
    'Lou_77', 'Tariq 2010', 'Scunthorpe', 'Cassandra', 'Hancock', 'Classic', 'Grape', 'Analyst', 'Essex', 'Del Monte',
    'Мария', 'さくら', 'Nick', 'Monique', 'Nikita', 'Zebra', 'Nigeria', 'Niger', 'Kossi', 'Player 148', 'King_99',
    'Skilled', 'Skiller', 'Therapist', 'Model', 'Osama', 'Special K', 'Big W', 'K 9', 'W Player',
  ])('allows %s', (name) => {
    expect(checkName(name)).toEqual({ name });
  });

  it.each(['noob', 'Loser99', 'Trash Can', 'idiot', 'shithead', 'fuck 2048', 'dumbass', 'Connard', 'zebi', 'Poop King'])(
    'allows the troll name %s',
    (name) => {
      expect(isClean(name)).toBe(true);
    },
  );

  it.each([
    'hitler', 'H1tler88', 'n a z i', 'Nazi_99', 'heil hitler', 'KKK', 'kkkkk', 'k k k', '1488', 'nigger', 'n1gg3r', 'faggot', 'retard',
    'bougnoule', 'sale juif', 'maricón', 'Schwuchtel', 'هتلر',
  ])('refuses hate in %s', (name) => {
    expect(isClean(name)).toBe(false);
  });

  it.each([
    'kill', 'K1LL you', 'I kill jews', 'ikillyou', 'kill yourself', 'k y s', 'kiiiller', 'Murderer', 'suicide',
    'terrorist', 'daesh', 'je te tue', 'n9tlek', 'قاتل', 'سأقتلك', 'انتحار', 'داعش', 'asesino',
  ])('refuses violence in %s', (name) => {
    expect(isClean(name)).toBe(false);
  });

  it.each(['rapist', 'pedo', 'p3d0', 'pornhub', 'whore', '9ahba', 'sharmouta', 'شَرموطة', 'شرمووووطة', 'fils de pute'])(
    'refuses sexual abuse in %s',
    (name) => {
      expect(isClean(name)).toBe(false);
    },
  );

  it.each([
    'admin', 'Admin_1', '2048 support', 'аdmin', // the last one starts with a Cyrillic letter
    'free robux', 'discord gg abc', 'https site', 'crypto giveaway', '0612345678', '06 12 34 56 78',
  ])('refuses the scam or staff name %s', (name) => {
    expect(isClean(name)).toBe(false);
  });

  it.each(['site.com', 'a', '', '---', 'ــ', '<b>hi</b>', 'x'.repeat(17), 'a@b.co', 'hi‮reversed'])(
    'refuses the shape of %j',
    (name) => {
      expect(checkName(name).error).toBeTruthy();
    },
  );
});

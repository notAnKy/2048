import { describe, expect, it } from 'vitest';
import { checkName, isClean } from './names';

describe('nicknames', () => {
  it.each([
    'Mo Ali', 'Mohamed', 'محمد', 'فاطمة', 'Musa', 'Peter', 'Anita', 'Ana Laura', 'Isis', 'Johnny', 'Amélie', 'Chen Wei',
    'Lou_77', 'Tariq 2010', 'Scunthorpe', 'Cassandra', 'Hancock', 'Classic', 'Grape', 'Analyst', 'Essex', 'Del Monte',
    'Мария', 'さくら', 'Nick', 'Monique', 'Dominique', 'Nikita', 'Zebra', 'Compute', 'Kossi', 'Player One', 'King_99',
  ])('allows %s', (name) => {
    expect(checkName(name)).toEqual({ name });
  });

  it.each([
    'fuck', 'FuCk You', 'f u c k', 'f_u_c_k', 'fuuuuck', 'fück', 'sh1t', 'b1tch99', 'xXfuckXx', // English and tricks
    'connard', 'enculé', 'p u t e', 'salope_22', 'mierda', 'hurensohn', // French, Spanish, German
    'zebi', '9ahba', 'sharmouta', 'nikmok', 'شرموطة', 'شَرموطة', 'شرمووووطة', 'قحبة', // Arabic and Darija
    'hitler', 'H1tler88',
  ])('refuses the bad word in %s', (name) => {
    expect(isClean(name)).toBe(false);
  });

  it.each([
    'admin', 'Admin_1', '2048 support', 'аdmin', // the last one starts with a Cyrillic letter
    'free robux', 'discord gg abc', 'https site', 'crypto giveaway', '0612345678', '06 12 34 56 78',
  ])('refuses the scam or staff name %s', (name) => {
    expect(isClean(name)).toBe(false);
  });

  it.each(['site.com', 'a', '', '---', '<b>hi</b>', 'x'.repeat(17), 'a@b.co', 'hi\u202Ereversed'])(
    'refuses the shape of %j',
    (name) => {
      expect(checkName(name).error).toBeTruthy();
    },
  );
});

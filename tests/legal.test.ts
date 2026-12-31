import { expect, test } from 'vitest';
import feats from '../src/data/feats.json';
import bestiary from '../src/data/bestiary.json';
import legal from '../src/data/legal.json';
import { spellNamed } from '../src/rules/spells';
import { SUBCLASSES } from '../src/rules/subclasses';

test('every feat comes from a credited book', () => {
  const books = [...Object.keys(legal.orcBooks), ...legal.oglBooks];
  const missing = feats.filter(f => !books.includes(f.sourceBook.replace(/ pg\. .*/, ''))).map(f => `${f.name}: ${f.sourceBook}`);
  expect(missing).toEqual([]);
});

test('every older book has its copyright notice', () => {
  const notice = legal.oglCopyright.join(' ').replaceAll('’', "'");
  for (const book of legal.oglBooks) expect(notice).toContain(`${book}`);
});

test('the listed older spells and orders are in the game', () => {
  for (const name of legal.oglSpells) expect(spellNamed(name), name).toBeTruthy();
  for (const name of legal.oglOrders) expect(SUBCLASSES.Druid?.map(s => s.name)).toContain(name);
});

test('the listed older monsters are in the game', () => {
  for (const name of legal.oglMonsters) expect(bestiary.map(m => m.speciesName)).toContain(name);
});

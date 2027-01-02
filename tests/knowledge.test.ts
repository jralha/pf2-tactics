import { describe, expect, test } from 'vitest';
import { resolveCheck } from '../src/rules/checks';
import { deduce, describeRange } from '../src/rules/knowledge';
import { fixDice, offered, scene } from './support/scene';

describe('what a roll gives away', () => {
  test('the range always holds the real value, whoever rolls', () => {
    for (let base = 10; base <= 30; base += 5) for (let bonus = -4; bonus <= 4; bonus += 2) for (let die = 2; die <= 19; die++) for (let other = 0; other <= 25; other += 5) {
      const [low, high] = deduce(die, other, base + bonus, base, false)!;
      expect(low <= base && base <= high).toBe(true);
      // The same total and degree must come from every value in the range, and from none outside it.
      const degree = resolveCheck(die, other, base + bonus);
      for (let guess = base - 25; guess <= base + 25; guess++) expect(resolveCheck(die, other, guess + bonus) === degree).toBe(guess >= low && guess <= high);
      const own = deduce(die, base + bonus, 10 + other, base, true)!;
      for (let guess = base - 25; guess <= base + 25; guess++) expect(resolveCheck(die, guess + bonus, 10 + other) === resolveCheck(die, base + bonus, 10 + other)).toBe(guess >= own[0] && guess <= own[1]);
    }
  });
  test('a natural 1 or 20 gives nothing away', () => {
    expect(deduce(1, 10, 20, 20, false)).toBeNull();
    expect(deduce(20, 10, 20, 20, false)).toBeNull();
  });
  test('ranges read as a number, a bound or ??', () => {
    expect([[18, 18], [-Infinity, Infinity], [25, Infinity], [-Infinity, 21], [19, 22]].map(r => describeRange(r as [number, number]))).toEqual(['18', '??', '>24', '<22', '19–22']);
  });
});

describe('unknown creatures', () => {
  const duel = () => scene(4, {}, 'Fighter', { Fighter: [4, 4], foe0: [5, 4] }, ['Fighter', 'Investigator', 'Cleric', 'Magus', 'Wizard']);

  test('the log hides the AC of a foe and rolls narrow it down', () => {
    const { e, foes } = duel(), [foe] = foes;
    expect(describeRange(e.estimate(foe, 'ac'))).toBe('??');
    foe.reaction = false;
    fixDice(e, 5);
    e.act('Strike', foe.at);
    const line = e.history.find(l => l.startsWith('d20 5'))!;
    expect(line).not.toContain('vs');
    const [low, high] = e.estimate(foe, 'ac');
    expect(low <= foe.monster!.ac && foe.monster!.ac <= high).toBe(true);
    expect(Number.isFinite(low) || Number.isFinite(high)).toBe(true);
  });
  test('cover and other penalties do not skew the estimate', () => {
    const { e, foes } = duel(), [foe] = foes;
    foe.reaction = false;
    foe.prone = true;
    for (const die of [2, 5, 9, 12, 16]) { fixDice(e, die); e.actions = 3; e.attacks = 0; foe.hp = foe.maxHp; e.act('Strike', foe.at); }
    const [low, high] = e.estimate(foe, 'ac');
    expect(low <= foe.monster!.ac && foe.monster!.ac <= high).toBe(true);
    expect(high - low).toBeLessThan(9);
  });
  test('a foe’s own save hides its modifier', () => {
    const { e, hero, foes } = scene(4, {}, 'Wizard', { Wizard: [2, 4], foe0: [6, 4] });
    fixDice(e, 9);
    e.act('Frostbite', foes[0].at);
    expect(hero.name).toBe('Wizard');
    expect(e.history.find(l => l.startsWith('d20 9'))).toMatch(/^d20 9 vs \d+ · /);
    expect(e.estimate(foes[0], 'fort')).not.toEqual([-Infinity, Infinity]);
  });
  test('an unknown foe shows its HP as a percentage, and heroes show theirs in full', () => {
    const { e, hero, foes: [foe] } = duel(), at = (hp: number) => { foe.hp = hp; return e.hpText(foe); };
    expect(at(foe.maxHp)).toBe('100%');
    expect(at(foe.maxHp - 1)).toMatch(/^\d\d%$/);
    expect(at(0)).toBe('0%');
    Object.assign(foe, { maxHp: 200 });
    expect([at(199), at(100), at(1)]).toEqual(['99%', '50%', '1%']);
    expect(e.hpText(hero)).toBe(`${hero.hp}/${hero.maxHp}`);
    e.identify(foe);
    expect(e.hpText(foe)).toBe('1/200');
  });
  test('the log tells a foe’s exact HP only once it is known', () => {
    const { e, foes: [foe] } = duel(), hits = () => e.history.filter(line => line.startsWith(`${foe.name} −`));
    foe.reaction = false;
    fixDice(e, 19);
    e.act('Strike', foe.at);
    expect(hits()).toHaveLength(1);
    expect(hits()[0]).toMatch(/−\d+ HP · (\d+%|Defeated)$/);
    foe.hp = foe.maxHp;
    e.identify(foe);
    expect(e.history.at(-1)).toContain(`${foe.maxHp} HP`);
    e.attacks = 0;
    e.act('Strike', foe.at);
    expect(hits()[1]).toMatch(/−\d+ HP · \d+\/\d+$/);
  });
  test('every class can Recall Knowledge, and success covers the whole kind', () => {
    for (const name of ['Guardian', 'Investigator', 'Cleric', 'Magus', 'Wizard', 'Fighter', 'Rogue', 'Druid', 'Kineticist', 'Champion', 'Monk', 'Ranger', 'Animist', 'Commander', 'Bard']) {
      const party = [name, ...['Guardian', 'Investigator', 'Cleric', 'Magus', 'Wizard'].filter(n => n !== name)].slice(0, 5);
      const { e, foes } = scene(4, {}, name, { [name]: [2, 4], foe0: [6, 4], foe1: [6, 6], foe2: [8, 6] }, party);
      const twins = foes.filter(f => f.monster!.speciesName === foes[1].monster!.speciesName);
      expect(twins.length).toBe(2);
      fixDice(e, 19);
      expect(e.act('Recall Knowledge', twins[0].at), name).toBe(true);
      expect(twins.every(f => e.knows(f)), name).toBe(true);
      expect(e.knows(foes[0])).toBe(false);
      expect(e.estimate(twins[1], 'ac')).toEqual([twins[1].ac, twins[1].ac]);
    }
  });
  test('a failure ends that hero’s questions about the kind, but not an ally’s', () => {
    const { e, foes } = duel();
    fixDice(e, 2);
    e.act('Recall Knowledge', foes[0].at);
    expect(e.knows(foes[0])).toBe(false);
    expect(offered(e, 'Recall Knowledge')).not.toContain(foes[0].at);
    e.index = e.order.findIndex(u => u.name === 'Wizard');
    e.actions = 3;
    expect(offered(e, 'Recall Knowledge')).toContain(foes[0].at);
  });
});

describe('Devise a Stratagem', () => {
  test('is free and offered once a turn', () => {
    const { e, foes } = scene(1, {}, 'Investigator', { Investigator: [2, 4], foe0: [6, 4] });
    expect(e.options().find(o => o.name === 'Devise a Stratagem')?.cost).toBe(0);
    e.act('Devise a Stratagem', foes[0].at);
    expect(e.actions).toBe(3);
    expect(offered(e, 'Devise a Stratagem')).toEqual([]);
  });
});

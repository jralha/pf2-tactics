import { describe, expect, test } from 'vitest';
import { completeBuild, resolve } from '../src/rules/character';
import { featsFor, findFeat, roomFor, suggestedFeats } from '../src/rules/feats';
import { GATES } from '../src/rules/gates';
import { classSlots, type Learner, offersFor, seat, seated, type Seating } from '../src/rules/slots';
import { SUBCLASSES } from '../src/rules/subclasses';
import { CLASS_NAMES } from '../src/rules/types';
import { chooser, randomBuilds } from './support/play';

const hero = (className: string, level: number, subclass: string, choices = {}, extra = 0): Learner => ({ className, level, subclass, ranks: resolve(className, level, { subclass, choices, feats: [] }).sheet.ranks, extra, choices });
const labels = (who: Learner, feats: string[] = []) => classSlots(who, feats).map(s => `${s.level} ${s.label}`);
const none: Seating = { feats: [], seats: {} };
const names = (who: Learner, now: Seating, key: string) => offersFor(who, now, key).filter(o => !o.why).map(o => o.feat.name);

describe('class feat slots', () => {
  test('there is one for every feat a hero has room for, each with its own key', () => {
    for (const name of CLASS_NAMES) for (const { name: subclass } of SUBCLASSES[name] ?? []) for (let level = 1; level <= 10; level++) for (const extra of [0, 1]) for (const thesis of ['Experimental Spellshaping', 'Spell Blending']) {
      const choices: Record<string, string> = name === 'Wizard' ? { thesis } : {}, slots = classSlots(hero(name, level, subclass, choices, extra), []);
      expect([name, subclass, level, slots.length]).toEqual([name, subclass, level, roomFor(name, level, subclass, choices, extra)]);
      expect(new Set(slots.map(s => s.key)).size).toBe(slots.length);
      expect(slots.map(s => s.level)).toEqual(slots.map(s => s.level).sort((a, b) => a - b));
    }
  });
  test('a Kineticist has one for each impulse, class feat and threshold', () => {
    const fire = hero('Kineticist', 10, 'Fire');
    expect(labels(fire)).toEqual(['1 Fire impulse', '1 Fire impulse', '1 Class feat', '2 Class feat', '4 Class feat', '5 Gate’s threshold', '5 Impulse', '6 Class feat', '8 Class feat', '9 Gate’s threshold', '9 Impulse', '10 Class feat']);
    expect(labels(hero('Kineticist', 1, 'Air and Water'))).toEqual(['1 Air impulse', '1 Water impulse', '1 Class feat']);
    expect(labels(fire, ['Fork the Path (Water)'])[6]).toBe('5 Water impulse');
  });
  test('the suggested feats fill them in order', () => {
    for (const { name } of GATES) {
      const feats = suggestedFeats('Kineticist', 10, name);
      expect([name, seated(hero('Kineticist', 10, name), feats).placed]).toEqual([name, feats]);
    }
  });
});

describe('picking a feat for a slot', () => {
  const fire = hero('Kineticist', 10, 'Fire');
  test('only feats made for the slot are offered', () => {
    for (const name of names(fire, none, 'gate-1')) { const feat = findFeat('Kineticist', name)!; expect([name, feat.level, feat.traits.includes('Impulse'), feat.traits.includes('Fire')]).toEqual([name, 1, true, true]); }
    for (const name of names(fire, none, 'threshold-5')) expect(name).toMatch(/^(Fork the Path|Expand the Portal)/);
    for (const name of names(fire, none, 'class-4')) { expect(name).not.toMatch(/^(Fork the Path|Expand the Portal)/); expect(findFeat('Kineticist', name)!.level).toBeLessThanOrEqual(4); }
    expect(names(fire, none, 'class-10').length).toBeGreaterThan(names(fire, none, 'class-2').length);
  });
  test('it stays in the slot the player chose, whatever comes after', () => {
    const fighter = hero('Fighter', 10, 'Greatsword');
    let now = seat(fighter, none, 'class-8', 'Vicious Swing')!;
    now = seat(fighter, now, 'class-1', 'Sudden Charge')!;
    const { slots, placed } = seated(fighter, now.feats, now.seats);
    expect(Object.fromEntries(slots.map((s, i) => [s.key, placed[i]]).filter(([, name]) => name))).toEqual({ 'class-1': 'Sudden Charge', 'class-8': 'Vicious Swing' });
    expect(seat(fighter, now, 'class-8', '')!.feats).toEqual(['Sudden Charge']);
  });
  test('a feat that another slot holds is not offered again', () => {
    const now = seat(fire, none, 'gate-1', 'Flying Flame')!;
    expect(offersFor(fire, now, 'gate-2').find(o => o.feat.name === 'Flying Flame')!.why).toBe('Already chosen at level 1.');
    expect(names(fire, now, 'gate-1')).toContain('Flying Flame');
  });
  test('replacing a feat that others need says which ones go', () => {
    const cleric = hero('Cleric', 10, 'Warpriest');
    let now = seat(cleric, none, 'class-2', 'Domain Initiate (Fire)')!;
    now = seat(cleric, now, 'class-8', 'Advanced Domain (Fire)')!;
    const offer = offersFor(cleric, now, 'class-2').find(o => o.feat.name === 'Domain Initiate (Sun)')!;
    expect([offer.why, offer.loses]).toEqual([null, ['Advanced Domain (Fire)']]);
    expect(seat(cleric, now, 'class-2', 'Domain Initiate (Sun)')!.feats).toEqual(['Domain Initiate (Sun)']);
    expect(offersFor(cleric, none, 'class-8').find(o => o.feat.name === 'Advanced Domain (Fire)')!.why).toMatch(/^Requires feat/);
  });
  test('a feat can sit in a lower slot than one it needs', () => {
    const cleric = hero('Cleric', 10, 'Warpriest');
    let now = seat(cleric, none, 'class-10', 'Domain Initiate (Fire)')!;
    now = seat(cleric, now, 'class-8', 'Advanced Domain (Fire)')!;
    expect(resolve('Cleric', 10, { subclass: 'Warpriest', feats: now.feats }).build.feats).toHaveLength(2);
    expect(now.seats).toEqual({ 'class-8': 'Advanced Domain (Fire)', 'class-10': 'Domain Initiate (Fire)' });
  });
  test('a Kineticist who forks the path swaps the impulse beside it', () => {
    const feats = suggestedFeats('Kineticist', 10, 'Fire'), now = seated(fire, feats), old = now.placed[6];
    const offer = offersFor(fire, { feats, seats: {} }, 'threshold-5').find(o => o.feat.name === 'Fork the Path (Water)')!;
    expect([offer.why, offer.loses]).toEqual([null, [old]]);
    const next = seat(fire, { feats, seats: {} }, 'threshold-5', 'Fork the Path (Water)')!;
    expect(next.seats['threshold-5']).toBe('Fork the Path (Water)');
    for (const name of names(fire, next, 'impulse-5')) expect(findFeat('Kineticist', name)!.traits).toContain('Water');
  });
  test('any order of picks leaves a legal hero with every feat where it was put', () => {
    for (let seed = 1; seed <= 150; seed++) {
      const pick = chooser(seed * 7919), level = 1 + pick(10), name = seed % 3 === 0 ? 'Kineticist' : CLASS_NAMES[pick(CLASS_NAMES.length)], build = randomBuilds(level, pick)[name];
      const { sheet } = resolve(name, level, build), who: Learner = { className: name, level, subclass: build.subclass!, ranks: sheet.ranks, extra: build.ancestry?.includes('Natural Ambition') ? 1 : 0, choices: build.choices ?? {} };
      let now: Seating = { feats: build.feats, seats: {} };
      expect([seed, name, seated(who, now.feats).whole]).toEqual([seed, name, true]);
      for (let step = 0; step < 6; step++) {
        const slots = classSlots(who, now.feats);
        if (slots.length === 0) break;
        const { key } = slots[pick(slots.length)], open = offersFor(who, now, key).filter(o => !o.why);
        if (open.length === 0) continue;
        const { feat, loses } = open[pick(open.length)], next = seat(who, now, key, pick(5) === 0 ? '' : feat.name)!;
        if (next.feats.includes(feat.name)) {
          expect([seed, name, key, next.seats[key]]).toEqual([seed, name, key, feat.name]);
          expect(loses.some(n => next.feats.includes(n))).toBe(false);
        }
        now = next;
        const kept = resolve(name, level, { ...build, feats: now.feats });
        expect([seed, name, kept.build.feats]).toEqual([seed, name, now.feats]);
        const again = seated(who, now.feats, now.seats);
        expect(Object.fromEntries(again.slots.map((s, i) => [s.key, again.placed[i]]).filter(([, n]) => n))).toEqual(now.seats);
      }
    }
  });
});

test('completing a build keeps the picked feats', () => {
  const now = seat(hero('Monk', 6, 'Tiger'), none, 'class-4', 'Tiger Stance')!;
  expect(completeBuild('Monk', 6, { subclass: 'Tiger', feats: now.feats }, now.feats).feats).toEqual(['Tiger Stance']);
  expect(featsFor('Monk', 6).some(f => f.name === 'Tiger Stance')).toBe(true);
});

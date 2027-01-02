import { describe, expect, test } from 'vitest';
import type { Builds } from '../src/rules/encounter';
import { Encounter } from '../src/rules/encounter';
import { FEATS } from '../src/rules/feats';
import { sq } from '../src/rules/grid';
import { exportReplay, playReplay } from '../src/rules/replay';
import { cantripChoices, cantripsFor, slotsFor, spellsFor, validateSpells } from '../src/rules/spells';
import { SUBCLASSES } from '../src/rules/subclasses';
import { suggestedFeats, validateSelection } from '../src/rules/feats';
import { CLASS_NAMES } from '../src/rules/types';
import { fixDice, offered, scene } from './support/scene';

const PARTY = ['Fighter', 'Rogue', 'Druid', 'Cleric', 'Wizard'];
const one = (name: string, subclass: string, feats: string[] = [], more: object = {}): Builds => ({ [name]: { subclass, feats, ...more } });

describe('builds', () => {
  test('every subclass has a legal suggested build at every level', () => {
    for (const name of CLASS_NAMES) for (const subclass of SUBCLASSES[name]?.map(s => s.name) ?? [undefined]) for (let level = 1; level <= 10; level++)
      expect([subclass ?? name, level, validateSelection(name, level, suggestedFeats(name, level, subclass), subclass).errors]).toEqual([subclass ?? name, level, []]);
  });
  test('a Fighter gets one more feat at level 9 from Combat Flexibility', () => {
    const feats = ['Vicious Swing', 'Combat Grab', 'Slam Down', 'Furious Focus', 'Blind-Fight'];
    expect(validateSelection('Fighter', 8, feats, 'Greatsword').valid).toBe(true);
    expect(validateSelection('Fighter', 9, [...feats, 'Intimidating Strike'], 'Greatsword').valid).toBe(true);
    expect(validateSelection('Fighter', 8, [...feats, 'Intimidating Strike'], 'Greatsword').valid).toBe(false);
  });
  test('spells must come from the class list and fit the slots', () => {
    expect(validateSpells('Druid', 1, 'Storm', [], { 1: ['Heal', 'Gust of Wind'] })).toEqual([]);
    expect(validateSpells('Druid', 1, 'Storm', [], { 1: ['Force Barrage', 'Heal'] })).not.toEqual([]);
    expect(validateSpells('Druid', 1, 'Storm', [], { 1: ['Heal', 'Heal', 'Heal'] })).not.toEqual([]);
  });
  test('every caster has several spells to choose from at every rank', () => {
    for (const name of ['Cleric', 'Magus', 'Wizard', 'Druid', 'Bard']) {
      expect(cantripsFor(name).length).toBeGreaterThanOrEqual(cantripChoices(name));
      for (const rank of Object.keys(slotsFor(name, 10, SUBCLASSES[name]?.[0].name ?? ''))) expect(spellsFor(name, Number(rank)).length).toBeGreaterThan(5);
    }
  });
  test('a party is five different classes', () => {
    expect(() => new Encounter(1, 1, {}, ['Fighter', 'Fighter', 'Rogue', 'Druid', 'Cleric'])).toThrow();
    expect(new Encounter(1, 1, {}, PARTY).order.filter(u => !u.hostile).map(u => u.name).sort()).toEqual([...PARTY].sort());
  });
  test('a replay keeps the party, the spells and the cantrips', () => {
    const e = new Encounter(3, 9, one('Druid', 'Wave', [], { spells: { 1: ['Gust of Wind', 'Heal', 'Heal'], 2: ['Mist', 'Mist'] } }), PARTY);
    const again = playReplay(JSON.parse(JSON.stringify(exportReplay(e))));
    expect(again.party).toEqual(PARTY);
    expect(again.order.map(u => u.build?.subclass)).toEqual(e.order.map(u => u.build?.subclass));
    expect(again.options().map(o => o.name)).toEqual(e.options().map(o => o.name));
  });
});

describe('Fighter', () => {
  test('Vicious Swing adds a die and counts as two attacks', () => {
    const { e, foes } = scene(5, one('Fighter', 'Greatsword', ['Vicious Swing']), 'Fighter', { Fighter: [4, 4], foe0: [5, 4] }, PARTY);
    fixDice(e, 10);
    foes[0].hp = 500;
    e.act('Strike', foes[0].at);
    const plain = 500 - foes[0].hp;
    e.attacks = 0;
    foes[0].hp = 500;
    expect(e.act('Vicious Swing', foes[0].at)).toBe(true);
    expect(500 - foes[0].hp).toBe(plain + 12);
    expect(e.attacks).toBe(2);
  });
  test('a Reactive Strike answers a foe that walks away', () => {
    const { e, hero, foes } = scene(1, one('Fighter', 'Greatsword'), 'Fighter', { Fighter: [4, 4], foe0: [5, 4] }, PARTY);
    fixDice(e, 15);
    foes[0].hp = 200;
    e.index = e.order.indexOf(foes[0]);
    e.actions = 3;
    e.act('Stride', sq(8, 4));
    expect(foes[0].hp).toBeLessThan(200);
    expect(hero.reaction).toBe(false);
  });
  test('Double Slice strikes with both blades at the same penalty', () => {
    const { e, foes } = scene(1, one('Fighter', 'Twin blades', ['Double Slice']), 'Fighter', { Fighter: [4, 4], foe0: [5, 4] }, PARTY);
    fixDice(e, 12);
    foes[0].hp = 500;
    e.act('Double Slice', foes[0].at);
    expect(e.history.filter(l => l.startsWith('d20 '))).toHaveLength(2);
    expect(e.attacks).toBe(2);
  });
});

describe('Rogue', () => {
  test('sneak attack adds a d6 against an off-guard foe only', () => {
    const { e, foes } = scene(1, one('Rogue', 'Thief'), 'Rogue', { Rogue: [4, 4], foe0: [5, 4] }, PARTY);
    fixDice(e, 10);
    foes[0].hp = 500;
    e.act('Strike', foes[0].at);
    const plain = 500 - foes[0].hp;
    e.attacks = 0;
    foes[0].hp = 500;
    e.order.find(u => u.name === 'Fighter')!.at = sq(6, 4);
    e.act('Strike', foes[0].at);
    expect(500 - foes[0].hp).toBe(plain + 6);
  });
  test('surprise attack: foes that have not acted are off-guard in round one', () => {
    const { e, foes } = scene(1, one('Rogue', 'Thief'), 'Rogue', { Rogue: [4, 4], foe0: [5, 4] }, PARTY);
    fixDice(e, 10);
    foes[0].hp = 500;
    e.order.splice(e.order.indexOf(foes[0]), 1);
    e.order.push(foes[0]);
    e.index = e.order.findIndex(u => u.name === 'Rogue');
    e.act('Strike', foes[0].at);
    expect(500 - foes[0].hp).toBeGreaterThanOrEqual(6 + 6);
  });
  test('level 9 debilitations slow a foe the Rogue sneak attacks', () => {
    const { e, foes } = scene(9, one('Rogue', 'Thief'), 'Rogue', { Rogue: [4, 4], foe0: [5, 4], Fighter: [6, 4] }, PARTY);
    fixDice(e, 15);
    foes[0].hp = 500;
    expect(e.act('Debilitate: Hamper', sq(4, 4))).toBe(true);
    const before = e.speedOf(foes[0]);
    e.act('Strike', foes[0].at);
    expect(e.speedOf(foes[0])).toBe(before - 10);
  });
});

describe('Druid', () => {
  test('Tempest Surge spends a Focus Point and clumsies on a failure', () => {
    const { e, foes } = scene(1, one('Druid', 'Storm'), 'Druid', { Druid: [2, 4], foe0: [6, 4] }, PARTY);
    fixDice(e, 5);
    foes[0].hp = 500;
    expect(e.druid.focus).toBe(1);
    expect(e.act('Tempest Surge', foes[0].at)).toBe(true);
    expect(e.druid.focus).toBe(0);
    expect(foes[0].level('clumsy')).toBeGreaterThan(0);
    expect(foes[0].hp).toBeLessThan(500);
    expect(offered(e, 'Tempest Surge')).toEqual([]);
  });
  test('a beast shape gives temporary Hit Points and blocks spells until dismissed', () => {
    const { e, hero } = scene(4, one('Druid', 'Untamed'), 'Druid', { Druid: [2, 4] }, PARTY);
    expect(e.act('Untamed Form: Bear', hero.at)).toBe(true);
    expect(hero.form).not.toBeNull();
    expect(hero.tempHp).toBeGreaterThan(0);
    expect(e.options().some(o => / R\d$/.test(o.name))).toBe(false);
    expect(e.act('Dismiss Form', hero.at)).toBe(true);
    expect([hero.form, hero.tempHp]).toEqual([null, 0]);
  });
  test('Untamed Shift: Wings lets the Druid ignore difficult terrain', () => {
    const { e, hero } = scene(8, one('Druid', 'Untamed', ['Soaring Shape']), 'Druid', { Druid: [2, 4] }, PARTY);
    for (const c of e.board.cells()) if (c !== hero.at) e.board.rough.add(c);
    const slow = e.moves().size;
    expect(e.act('Untamed Shift: Wings', hero.at)).toBe(true);
    expect(e.moves().size).toBeGreaterThan(slow);
  });
  test('Brutal Crush follows a bludgeoning hit and stupefies', () => {
    const { e, hero, foes } = scene(8, one('Druid', 'Untamed', ['Brutal Crush']), 'Druid', { Druid: [4, 4], foe0: [5, 4] }, PARTY);
    fixDice(e, 19);
    foes[0].hp = 500;
    for (const u of foes) u.reaction = false;
    e.act('Untamed Form: Ape', hero.at);
    expect(offered(e, 'Brutal Crush')).toEqual([]);
    e.actions = 3;
    const fist = e.options().find(o => o.name.endsWith(' Strike') && o.targets.length > 0)!;
    e.act(fist.name, foes[0].at);
    expect(e.act('Brutal Crush', foes[0].at)).toBe(true);
    expect(foes[0].level('stupefied')).toBeGreaterThanOrEqual(2);
  });
  test('Cornucopia fruit heals the hero who eats it', () => {
    const { e, hero } = scene(1, one('Druid', 'Leaf'), 'Druid', { Druid: [4, 4], Fighter: [5, 4] }, PARTY);
    expect(e.act('Cornucopia', hero.at)).toBe(true);
    const fighter = e.order.find(u => u.name === 'Fighter')!;
    fighter.hp = 5;
    e.index = e.order.indexOf(fighter);
    e.actions = 3;
    expect(e.act('Eat Fruit', fighter.at)).toBe(true);
    expect(fighter.hp).toBeGreaterThan(5);
  });
});

describe('newer feats', () => {
  test('Recharging Flurry strikes with both weapons and readies the Spellstrike', () => {
    const { e, hero, foes } = scene(4, one('Magus', 'Twofold Tine', ['Recharging Flurry']), 'Magus', { Magus: [4, 4], foe0: [5, 4] });
    fixDice(e, 12);
    foes[0].hp = 500;
    hero.charged = false;
    expect(e.act('Recharging Flurry', foes[0].at)).toBe(true);
    expect([hero.charged, e.attacks]).toEqual([true, 2]);
  });
  test('Dimensional Disappearance leaves the Magus unseen until the next Strike', () => {
    const { e, hero, foes } = scene(10, one('Magus', 'Laughing Shadow', ['Dimensional Disappearance']), 'Magus', { Magus: [4, 4], foe0: [6, 4] });
    fixDice(e, 12);
    foes[0].hp = 500;
    expect(e.act('Dimensional Disappearance', foes[0].at)).toBe(true);
    expect(hero.level('invisible')).toBe(1);
    e.act('Strike', foes[0].at);
    expect(hero.level('invisible')).toBe(0);
  });
  test('Detonating Spell splashes creatures beside the target', () => {
    const { e, hero, foes } = scene(6, { Wizard: { feats: ['Detonating Spell'] } }, 'Wizard', { Wizard: [2, 4], foe0: [6, 4], foe1: [7, 4] });
    fixDice(e, 5);
    foes[0].hp = foes[1].hp = 500;
    e.act('Detonating Spell', hero.at);
    e.act('Frostbite', foes[0].at);
    expect(500 - foes[1].hp).toBe(3);
  });
  test('Through Spell ignores cover from creatures', () => {
    const { e, hero, foes } = scene(10, { Cleric: { feats: ['Through Spell'] } }, 'Cleric', { Cleric: [2, 4], Guardian: [4, 4], foe0: [6, 4] });
    fixDice(e, 10);
    foes[0].hp = 500;
    foes[0].reaction = false;
    e.identify(foes[0]);
    const dc = () => Number(e.history.filter(l => l.startsWith('d20 ')).at(-1)!.match(/vs (\d+)/)![1]);
    e.act('Divine Lance', foes[0].at);
    const covered = dc();
    e.actions = 3;
    e.act('Through Spell', hero.at);
    e.act('Divine Lance', foes[0].at);
    expect(dc()).toBe(covered - 1);
  });
  test('Shared Focus lends a point until the Wizard acts again', () => {
    const { e } = scene(10, { Wizard: { feats: ['Shared Focus'] }, ...one('Druid', 'Storm') }, 'Wizard', { Wizard: [2, 4], Druid: [3, 4] }, PARTY);
    const druid = e.order.find(u => u.name === 'Druid')!, wizard = e.active;
    expect(e.act('Shared Focus', druid.at)).toBe(true);
    expect(e.druid.focus).toBe(2);
    for (const u of e.order) if (u.hostile) u.effects.push({ kind: 'stunned', value: 9, name: '', source: 0, owner: u.id, at: 'end', turns: 9, dc: 0 });
    do { if (e.active.hostile) e.enemyStep(); else e.endTurn(); } while (e.active !== wizard && !e.result);
    expect(e.druid.focus).toBe(1);
  });
});

test('every feat names its rule and links its source', () => {
  for (const f of FEATS) expect([f.name, f.description.length > 10, /^https:\/\/2e\.aonprd\.com\//.test(f.sourceUrl)]).toEqual([f.name, true, true]);
});

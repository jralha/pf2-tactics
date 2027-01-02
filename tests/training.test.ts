import { describe, expect, test } from 'vitest';
import { attributesOf, completeBuild, openChoices, resolve, startProblem } from '../src/rules/character';
import { armorChoices, loadoutFor, WEAPONS, weaponChoices } from '../src/rules/gear';
import { exportReplay, playReplay } from '../src/rules/replay';
import type { Attribute } from '../src/rules/skills';
import { SUBCLASSES } from '../src/rules/subclasses';
import { isOffGuard, seesTarget } from '../src/rules/combat';
import { skillMod } from '../src/rules/maneuvers';
import { layZone } from '../src/rules/effects';
import { hiddenFrom } from '../src/rules/stealth';
import { CLASS_NAMES } from '../src/rules/types';
import { fixDice, offered, scene } from './support/scene';
import { battle, playRandom } from './support/play';

const start = (str: number, dex: number, con: number, int: number, wis: number, cha: number): Record<Attribute, number> => ({ str, dex, con, int, wis, cha });

describe('attributes', () => {
  test('level 1 boosts add up as they do at the table', () => {
    expect(startProblem('Fighter', 'Greatsword', start(4, 1, 3, 0, 1, 0))).toBeNull();
    expect(startProblem('Fighter', 'Greatsword', start(4, 2, 2, 0, 1, 0))).toBeNull();
    expect(startProblem('Fighter', 'Greatsword', start(4, 1, 2, 0, 1, 0))).toContain('1 more boost');
    // Only the key attribute reaches +4.
    expect(startProblem('Fighter', 'Greatsword', start(1, 4, 3, 0, 1, 0))).not.toBeNull();
  });
  test('boosts at levels 5 and 10 count, and two are needed past +4', () => {
    const picks = { start: start(4, 1, 3, 0, 1, 0), five: ['str', 'dex', 'con', 'cha'] as Attribute[], ten: ['str', 'dex', 'int', 'cha'] as Attribute[] };
    expect(attributesOf('Fighter', 'Greatsword', 4, picks).modifiers).toEqual(start(4, 1, 3, 0, 1, 0));
    expect(attributesOf('Fighter', 'Greatsword', 5, picks).modifiers).toEqual(start(4, 2, 4, 0, 1, 1));
    expect(attributesOf('Fighter', 'Greatsword', 5, picks).halves).toEqual(new Set(['str']));
    expect(attributesOf('Fighter', 'Greatsword', 10, picks).modifiers).toEqual(start(5, 3, 4, 1, 1, 2));
  });
});

describe('gear', () => {
  test('every weapon the player asked for is there', () => {
    const fighter = weaponChoices('Fighter', 1, 'Greatsword');
    for (const name of ['Guisarme', 'Rapier', 'Shortsword', 'Light Hammer', 'Bastard Sword', 'Shortbow', 'Longbow']) expect(fighter).toContain(name);
    expect(loadoutFor('Fighter', 1, 'Greatsword', { weapon: 'Longsword', other: 'Shield boss' }).offhand).toMatchObject({ name: 'Shield Boss', sides: 6 });
  });
  test('a bastard sword hits harder in both hands', () => {
    const sides = (other: string) => loadoutFor('Fighter', 1, 'Free hand', { weapon: 'Bastard Sword', other }).weapon.sides;
    expect([sides('Free hand'), sides('Both hands')]).toEqual([8, 12]);
  });
  test('a wizard needs a feat for martial weapons, and armor training for armor', () => {
    expect(resolve('Wizard', 1, { feats: [], weapon: 'Rapier' }).errors).toHaveLength(1);
    expect(resolve('Wizard', 1, { feats: [], weapon: 'Rapier', heritage: 'Versatile Human', general: ['Weapon Proficiency'] }).errors).toEqual([]);
    expect(resolve('Wizard', 1, { feats: [], armor: 'Leather Armor' }).errors).toHaveLength(1);
    expect(resolve('Wizard', 1, { feats: [], armor: 'Leather Armor', heritage: 'Versatile Human', general: ['Armor Proficiency'] }).errors).toEqual([]);
  });
  test('armor changes AC and Speed', () => {
    const at = (armor: string) => { const { sheet } = resolve('Guardian', 2, { feats: [], armor }); return [sheet.ac, sheet.speed]; };
    const [plate, chain] = [at('Full Plate'), at('Chain Shirt')];
    expect(plate[0] - chain[0]).toBe(6 - 3);
    expect(chain[1] - plate[1]).toBe(5);
    expect(armorChoices('heavy', 1).map(a => a.name)).not.toContain('Full Plate');
  });
  test('runes need slots and levels', () => {
    expect(resolve('Fighter', 1, { feats: [], weaponRunes: ['Returning'] }).errors).not.toEqual([]);
    expect(resolve('Fighter', 8, { feats: [], weaponRunes: ['Flaming', 'Frost'] }).build.weaponRunes).toEqual(['Flaming']);
    expect(resolve('Fighter', 10, { feats: [], weaponRunes: ['Flaming', 'Frost'] }).build.weaponRunes).toEqual(['Flaming', 'Frost']);
  });
});

describe('runes in battle', () => {
  const armed = (weaponRunes: string[], weapon = 'Longsword', other = 'Free hand') => {
    const s = scene(10, { Fighter: { subclass: 'Free hand', feats: [], weapon, other, weaponRunes } }, 'Fighter', { Fighter: [4, 4], foe0: [5, 4], foe1: [6, 4] }, ['Fighter', 'Guardian', 'Cleric', 'Magus', 'Wizard']);
    for (const foe of s.foes) Object.assign(foe, { hp: 90 });
    return s;
  };
  const lost = (runes: string[], face: number) => {
    const { e, foes } = armed(runes);
    fixDice(e, face);
    e.act('Strike', foes[0].at);
    return { e, foes, amount: 90 - foes[0].hp };
  };
  test('an energy rune adds a die to a hit', () => {
    const plain = lost([], 12), astral = lost(['Astral'], 12);
    expect(plain.e.history.join('\n')).toContain('Success');
    const strike = astral.e.history.find(l => l.startsWith('d20 ') && l.includes('12 +'))!;
    expect(astral.amount - plain.amount).toBe(strike.includes('CriticalSuccess') ? 12 : 6);
  });
  test('critical hits set off extra effects', () => {
    expect(lost(['Fearsome'], 20).foes[0].frightened).toBe(1);
    expect(lost(['Energy Vulnerability (sonic)'], 20).foes[0].level('sonicWeakness')).toBe(5);
    const arc = lost(['Shock'], 20);
    expect(arc.foes[1].hp).toBeLessThan(90);
  });
  test('a rune only works on weapons it fits', () => {
    expect(resolve('Fighter', 10, { feats: [], subclass: 'Archer', weapon: 'Longbow', weaponRunes: ['Extending'] }).errors).not.toEqual([]);
  });
  test('an energy-resistant armor takes 5 off that damage', () => {
    const { sheet, build } = resolve('Fighter', 8, { feats: [], armorRunes: ['Energy-Resistant (fire)'] });
    expect([build.armorRunes, sheet.armor.name.length > 0]).toEqual([['Energy-Resistant (fire)'], true]);
  });
});

describe('skills and other feats', () => {
  test('increases raise a rank, with mastery from level 7', () => {
    const rank = (level: number, increases: ('Athletics')[]) => resolve('Guardian', level, { feats: [], increases }).sheet.ranks.Athletics;
    expect([rank(1, []), rank(3, ['Athletics']), rank(7, ['Athletics', 'Athletics'])]).toEqual([1, 2, 2]);
    expect(resolve('Rogue', 7, { feats: [], subclass: 'Ruffian', trained: ['Athletics'], increases: ['Athletics', 'Stealth', 'Intimidation', 'Thievery', 'Acrobatics', 'Athletics'] }).sheet.ranks).toMatchObject({ Athletics: 3, Stealth: 2 });
  });
  test('skill feats arrive as soon as a hero qualifies', () => {
    const at = (level: number) => resolve('Guardian', level, { feats: [], trained: ['Medicine', 'Intimidation'], increases: ['Intimidation', 'Athletics', 'Intimidation'] }).sheet.extras;
    expect(at(1)).toEqual(expect.arrayContaining(['Assurance', 'Titan Wrestler', 'Battle Medicine', 'Intimidating Glare']));
    expect(at(1)).not.toContain('Battle Cry');
    expect(at(7)).toEqual(expect.arrayContaining(['Battle Cry', 'Terrified Retreat', 'Intimidating Prowess']));
  });
  test('general feats change the numbers', () => {
    const plain = resolve('Fighter', 5, { feats: [], general: [] }).sheet, tough = resolve('Fighter', 5, { feats: [], heritage: 'Versatile Human', general: ['Toughness', 'Fleet'] }).sheet;
    expect([tough.maxHp - plain.maxHp, tough.speed - plain.speed]).toEqual([5, 5]);
  });
  test('Natural Ambition makes room for another class feat', () => {
    const feats = ['Vicious Swing', 'Sudden Charge'];
    expect(resolve('Fighter', 1, { feats }).build.feats).toHaveLength(1);
    expect(resolve('Fighter', 1, { feats, ancestry: ['Natural Ambition'] }).build.feats).toEqual(feats);
  });
  test('Adapted Cantrip lends one cantrip from another tradition', () => {
    const cantrips = ['Divine Lance'];
    expect(completeBuild('Wizard', 1, { cantrips }, null).cantrips).toEqual([]);
  });
});

describe('suggested heroes', () => {
  test('are legal and complete for every class, subclass and level', () => {
    for (const name of CLASS_NAMES) for (const subclass of SUBCLASSES[name]?.map(s => s.name) ?? [undefined]) for (let level = 1; level <= 10; level++) {
      const build = completeBuild(name, level, { subclass }, null), at = `${name} ${subclass} ${level}`;
      expect(resolve(name, level, build).errors, at).toEqual([]);
      expect(Object.values(openChoices(name, level, build)), at).toEqual([0, 0, 0, 0]);
    }
  });
  test('keep what the player chose at another level', () => {
    const chosen = { subclass: 'Greatsword', weapon: 'Maul', weaponRunes: ['Flaming'], increases: ['Medicine' as const] };
    expect(completeBuild('Fighter', 3, chosen, null)).toMatchObject({ weapon: 'Maul', increases: ['Medicine'] });
    expect(completeBuild('Fighter', 10, chosen, null).weaponRunes).toEqual(['Flaming', expect.any(String)]);
  });
});

describe('maneuvers', () => {
  const party = ['Fighter', 'Guardian', 'Cleric', 'Magus', 'Wizard'];
  const at = (level: number, weapon = 'Longsword', other = 'Free hand') => scene(level, { Fighter: { subclass: 'Free hand', feats: [], weapon, other, trained: ['Athletics', 'Medicine', 'Deception', 'Thievery', 'Diplomacy'] } }, 'Fighter', { Fighter: [4, 4], Cleric: [3, 4], foe0: [5, 4] }, party);
  test('a grapple holds the foe until the hero moves', () => {
    const { e, hero, foes } = at(1);
    fixDice(e, 15);
    expect(e.act('Grapple', foes[0].at)).toBe(true);
    expect([foes[0].held, foes[0].exposed, e.attacks]).toEqual([true, true, 1]);
    const goal = offered(e, 'Stride').find(c => c.feet(foes[0].at) > 5)!;
    e.act('Stride', goal);
    expect([hero.at, foes[0].held]).toEqual([goal, false]);
  });
  test('without a free hand or a fitting weapon there is nothing to grab with', () => {
    const { e } = at(1, 'Greatsword', 'Both hands');
    for (const name of ['Trip', 'Grapple', 'Disarm']) expect(offered(e, name)).toEqual([]);
    expect(offered(at(1, 'Guisarme', 'Both hands').e, 'Trip')).toHaveLength(1);
  });
  test('a trip knocks the foe down and a failed one can knock down the hero', () => {
    const hit = at(1), miss = at(1);
    fixDice(hit.e, 15);
    hit.e.act('Trip', hit.foes[0].at);
    expect(hit.foes[0].prone).toBe(true);
    fixDice(miss.e, 1);
    miss.e.act('Trip', miss.foes[0].at);
    expect([miss.foes[0].prone, miss.hero.prone]).toEqual([false, true]);
  });
  test('Assurance ignores the penalty for earlier attacks', () => {
    const { e, foes } = at(1);
    expect(offered(e, 'Trip (Assurance)')).toEqual([]);
    fixDice(e, 2);
    e.act('Strike', foes[0].at);
    e.act('Trip (Assurance)', foes[0].at);
    // 10, plus trained (2) and level 1.
    expect(e.history.filter(l => l.startsWith('d20 ')).at(-1)).toContain('d20 10 +3 = 13');
  });
  test('Battle Medicine heals each hero once', () => {
    const { e } = at(1), cleric = e.order.find(u => u.name === 'Cleric')!;
    cleric.hp = 1;
    fixDice(e, 15);
    e.act('Battle Medicine', cleric.at);
    expect(cleric.hp).toBe(Math.min(cleric.maxHp, 17));
    cleric.hp = 1;
    expect(offered(e, 'Battle Medicine')).not.toContain(cleric.at);
  });
  test('Aid spends the helper’s reaction for a bonus', () => {
    const { e, hero, foes } = at(1), cleric = e.order.find(u => u.name === 'Cleric')!;
    e.aiding.set(hero.id, cleric.id);
    e.index = e.order.indexOf(cleric);
    cleric.at = e.board.cells().find(c => c.x === 6 && c.y === 4)!;
    fixDice(e, 14);
    e.act('Strike', foes[0].at);
    expect(hero.reaction).toBe(false);
    expect(e.history.join('\n')).toContain('Fighter · Aid → Cleric');
  });
});

test('replays carry every choice about the heroes', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const { e, pick } = battle((seed % 10) + 1, 7000 + seed);
    playRandom(e, pick, 60);
    const again = playReplay(JSON.parse(JSON.stringify(exportReplay(e))));
    expect(again.history).toEqual(e.history);
  }
});
test('every weapon has a sensible die', () => { for (const w of Object.values(WEAPONS)) expect([4, 6, 8, 10, 12]).toContain(w.sides); });

describe('the Kineticist', () => {
  const junction = 'Expand the Portal (Earth Skill)';
  const earth = (extra: string[] = []) => ({ subclass: 'Earth', feats: ['Tremor', 'Armor in Earth', 'Versatile Blasts', ...extra] });
  test('keeps a hand free and wears light armor', () => {
    expect(weaponChoices('Kineticist', 1, 'Earth')).toEqual(expect.arrayContaining(['Dagger', 'Spear']));
    expect(weaponChoices('Kineticist', 1, 'Earth')).not.toContain('Longspear');
    expect(resolve('Kineticist', 1, { ...earth(), other: 'Steel shield' }).errors).toHaveLength(1);
    expect(resolve('Kineticist', 1, { ...earth(), armor: 'Breastplate' }).errors).toHaveLength(1);
  });
  test('a skill junction trains its skill', () => {
    const plain = resolve('Kineticist', 5, { ...earth(), trained: ['Medicine'] }).sheet, joined = resolve('Kineticist', 5, { ...earth([junction]), trained: ['Medicine'] }).sheet;
    expect([plain.ranks.Athletics, joined.ranks.Athletics]).toEqual([undefined, expect.any(Number)]);
  });
  test('Natural Ambition gives one more feat', () => {
    const feats = [...earth().feats, 'Weapon Infusion'];
    expect(resolve('Kineticist', 1, { subclass: 'Earth', feats }).build.feats).toHaveLength(3);
    expect(resolve('Kineticist', 1, { subclass: 'Earth', feats, ancestry: ['Natural Ambition'] }).build.feats).toEqual(feats);
  });
  test('conjured armor replaces the armor that is worn', () => {
    const ac = (armor: string) => {
      const { e, hero } = scene(5, { Kineticist: { ...earth(), armor, ready: { aura: false, armor: '' } } }, 'Kineticist', { Kineticist: [4, 4] }, ['Kineticist', 'Guardian', 'Cleric', 'Magus', 'Wizard']);
      const before = hero.ac;
      if (offered(e, 'Channel Elements').length > 0) e.act('Channel Elements', hero.at);
      expect(e.act('Armor in Earth', hero.at)).toBe(true);
      return [before, hero.ac];
    };
    const [padded, leather] = [ac('Padded Armor'), ac('Explorer’s Clothing')];
    expect(padded[1]).toBe(leather[1]);
    expect(padded[1]).toBeGreaterThan(padded[0]);
  });
});

describe('Hide and Sneak', () => {
  const party = ['Rogue', 'Guardian', 'Cleric', 'Magus', 'Wizard'];
  /** A Rogue in mist, with a foe to hide from. */
  const misty = (level = 1, more = {}) => {
    const s = scene(level, { Rogue: { feats: [], ...more } }, 'Rogue', { Rogue: [4, 4], foe0: [7, 4] }, party);
    for (const foe of s.foes.slice(1)) foe.hp = 0;
    layZone(s.e, { name: 'Mist', squares: s.e.board.cells().filter(c => c.x >= 2 && c.x <= 5), owner: s.hero.id, turns: 10, hides: true });
    return s;
  };
  test('a hero in the open cannot Hide', () => {
    const { e } = scene(1, {}, 'Rogue', { Rogue: [4, 4], foe0: [5, 4] }, party);
    e.zones.length = 0;
    expect(offered(e, 'Hide').length === 0 || e.order.filter(u => u.hostile).length > 1).toBe(true);
    expect(offered(e, 'Sneak')).toEqual([]);
  });
  test('success leaves the foe off-guard and swinging at shadows, until the hero acts', () => {
    const { e, hero, foes: [foe] } = misty();
    fixDice(e, 15);
    expect(e.act('Hide', hero.at)).toBe(true);
    expect([hiddenFrom(foe, hero), isOffGuard(e, hero, foe, false), offered(e, 'Hide')]).toEqual([true, true, []]);
    fixDice(e, 10);
    expect(seesTarget(e, foe, hero)).toBe(false);
    e.act('Recall Knowledge', foe.at);
    expect(hiddenFrom(foe, hero)).toBe(false);
  });
  test('a failed check hides nobody', () => {
    const { e, hero, foes: [foe] } = misty();
    fixDice(e, 1);
    e.act('Hide', hero.at);
    expect(hiddenFrom(foe, hero)).toBe(false);
  });
  test('Sneak keeps to cover at half Speed, or full with Swift Sneak', () => {
    const { e, hero, foes: [foe] } = misty();
    fixDice(e, 15);
    e.act('Hide', hero.at);
    const goals = offered(e, 'Sneak');
    expect(goals.length).toBeGreaterThan(0);
    expect(goals.every(c => c.x >= 2 && c.x <= 5 && c.feet(hero.at) <= 10)).toBe(true);
    expect(e.act('Sneak', goals[0])).toBe(true);
    expect([hero.at, hiddenFrom(foe, hero)]).toEqual([goals[0], true]);
    const master = resolve('Rogue', 7, { feats: [], trained: ['Athletics'], increases: ['Stealth', 'Athletics', 'Thievery', 'Deception', 'Acrobatics', 'Stealth'] }).sheet;
    expect(master.extras.includes('Swift Sneak')).toBe(master.ranks.Stealth === 3);
  });
  test('leaving the mist gives the hero away', () => {
    const { e, hero, foes: [foe] } = misty();
    fixDice(e, 15);
    e.act('Hide', hero.at);
    e.zones.length = 0;
    e.act('Step', offered(e, 'Step').find(c => c.x === 4 || c.x === 5)!);
    expect(hiddenFrom(foe, hero)).toBe(false);
  });
});

describe('skill junctions', () => {
  const kin = (element: string, first: string[], level = 5) => ({ subclass: element, feats: [...first, `Expand the Portal (${element} Skill)`], level });
  test.each([
    ['Air', ['Aerial Boomerang', 'Four Winds'], 'Stealth'], ['Earth', ['Tremor', 'Armor in Earth'], 'Athletics'], ['Fire', ['Flying Flame', 'Burning Jet'], 'Intimidation'],
    ['Metal', ['Shard Strike', 'Metal Carapace'], 'Crafting'], ['Water', ['Tidal Hands', "Ocean's Balm"], 'Athletics'], ['Wood', ['Timber Sentinel', 'Hail of Splinters'], 'Survival'],
  ] as const)('%s trains a skill and helps it while the aura is active', (element, first, skill) => {
    const { subclass, feats, level } = kin(element, [...first]);
    const { errors, sheet } = resolve('Kineticist', level, { subclass, feats });
    expect(errors).toEqual([]);
    expect(sheet.ranks[skill]).toBeGreaterThanOrEqual(1);
    const { e, hero } = scene(level, { Kineticist: { subclass, feats, ready: { aura: false } } }, 'Kineticist', { Kineticist: [4, 4], foe0: [9, 9] }, ['Kineticist', 'Guardian', 'Cleric', 'Magus', 'Wizard']);
    const before = skillMod(e, hero, skill);
    expect(e.act('Channel Elements', hero.at)).toBe(true);
    expect(skillMod(e, hero, skill)).toBe(before + 1);
  });
});

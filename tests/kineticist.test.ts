import { describe, expect, test } from 'vitest';
import models from '../src/data/models.json';
import type { Combatant } from '../src/rules/combatant';
import { attack } from '../src/rules/combat';
import { chassisFor } from '../src/rules/chassis';
import { resolve } from '../src/rules/character';
import { Encounter } from '../src/rules/encounter';
import { FEATS, featSlots, findFeat, suggestedFeats, validateSelection } from '../src/rules/feats';
import { COMPOSITES, ELEMENTS, GATES } from '../src/rules/gates';
import { sq } from '../src/rules/grid';
import { IMPULSES } from '../src/rules/impulses';
import { auraSquares, describeBlast, impulseFeat, kineticistAfterAction, kineticistTurnStart } from '../src/rules/kineticist';
import { readyChoices } from '../src/rules/readied';
import { reactionsOf } from '../src/rules/reactions';
import { exportReplay, playReplay } from '../src/rules/replay';
import { spellNamed } from '../src/rules/spells';
import type { EnemyAttack } from '../src/rules/types';
import { faults } from './support/play';
import { fixDice, offered, scene } from './support/scene';

const PARTY = ['Kineticist', 'Fighter', 'Cleric', 'Rogue', 'Wizard'];
type Places = Record<string, [number, number]>;

/** Start with the gate closed and nothing up, so a test can use its impulses itself. */
const DOWN = (feats: string[]) => ({ aura: false, armor: '', down: readyChoices('Kineticist', feats).buffs });

/** A Kineticist's turn with the aura open and one very tough foe. */
function stage(level: number, gate: string, feats: string[] = [], places: Places = {}, d20 = 10, aura = true) {
  const set = scene(level, { Kineticist: { subclass: gate, feats, ready: DOWN(feats) } }, 'Kineticist', { Kineticist: [4, 4], foe0: [7, 4], ...places }, PARTY);
  fixDice(set.e, d20);
  if (aura) set.e.kineticist.aura = true;
  for (const foe of set.foes) foe.hp = 500;
  return { ...set, foe: set.foes[0], k: set.e.kineticist };
}
const use = (e: Encounter, name: string, at = e.active.at) => { expect([name, offered(e, name).includes(at)]).toEqual([name, true]); expect(e.act(name, at)).toBe(true); };
const lost = (foe: Combatant) => 500 - foe.hp;
const log = (e: Encounter) => e.history.join('\n');
/** Make a foe act, with a plain Strike against the Kineticist. */
function struck(e: Encounter, foe: Combatant, hero: Combatant, profile: Partial<EnemyAttack> = {}) {
  e.index = e.order.indexOf(foe);
  attack(e, hero, 'Strike', { name: 'Claw', attackBonus: foe.attack, dice: 1, sides: 6, bonus: 4, damageType: 'Slashing', reach: 5, rangeIncrement: 0, isAgile: false, actionCost: 1, effect: null, ...profile });
}

describe('chassis and gates', () => {
  test('numbers from the class table', () => {
    expect(chassisFor('Kineticist', 1)).toMatchObject({ maxHp: 20, ac: 18, fort: 9, reflex: 8, will: 4, classDc: 17, con: 4, dex: 3 });
    // Level 10: expert class DC 10 + 14 + 5, master Fortitude, expert Reflex and Will, with resilient armor.
    expect(chassisFor('Kineticist', 10)).toMatchObject({ classDc: 29, con: 5, maxHp: 8 + 10 * 13, speed: 25 });
  });
  test('six single gates and fifteen dual gates, each with a legal suggestion at every level', () => {
    expect(GATES).toHaveLength(21);
    for (const { name } of GATES) for (let level = 1; level <= 10; level++) {
      const feats = suggestedFeats('Kineticist', level, name);
      expect([name, level, feats.length, validateSelection('Kineticist', level, feats, name).errors]).toEqual([name, level, featSlots('Kineticist', level).length, []]);
    }
  });
  test('threshold choices have their own slots', () => {
    const start = ['Flying Flame', 'Burning Jet', 'Scorching Column', 'Weapon Infusion', 'Blazing Wave'];
    const check = (level: number, feats: string[], gate = 'Fire') => validateSelection('Kineticist', level, feats, gate).valid;
    expect(check(5, [...start, 'Expand the Portal (Fire Aura)', 'Thermal Nimbus'])).toBe(true);
    // Only one slot takes a 10th-level feat.
    const plainFeats = ['Weapon Infusion', 'Versatile Blasts', 'Safe Elements', 'Aura Shaping'];
    expect([check(10, plainFeats), check(10, [...plainFeats, 'Chain Infusion'])]).toEqual([true, false]);
    expect(check(4, [...start.slice(0, 4), 'Expand the Portal (Fire Aura)'])).toBe(false);
    expect(check(5, [...start, 'Expand the Portal (Fire Aura)', 'Expand the Portal (Fire Critical Blast)'])).toBe(false);
    // Forking opens another element, and its impulse must be of that element.
    expect(check(5, [...start, 'Fork the Path (Water)', 'Tidal Hands'])).toBe(true);
    expect(check(5, [...start, 'Fork the Path (Water)', 'Thermal Nimbus'])).toBe(false);
    expect(check(5, [...start, 'Tidal Hands'])).toBe(false);
    // A single gate has its impulse junction already, and a dual gate starts with one impulse of each element.
    expect(check(5, [...start, 'Expand the Portal (Fire Impulse)'])).toBe(false);
    expect(check(1, ['Flying Flame', 'Burning Jet', 'Tremor'], 'Earth and Fire')).toBe(true);
    expect(check(1, ['Flying Flame', 'Burning Jet', 'Scorching Column'], 'Earth and Fire')).toBe(false);
  });
  test('Elemental Overlap teaches a mixed impulse to a single gate only', () => {
    expect(validateSelection('Kineticist', 8, ['Elemental Overlap (Lava Leap)'], 'Fire').valid).toBe(true);
    expect(validateSelection('Kineticist', 8, ['Elemental Overlap (Rain of Rust)'], 'Fire').valid).toBe(false);
    expect(validateSelection('Kineticist', 8, ['Elemental Overlap (Lava Leap)'], 'Earth and Fire').valid).toBe(false);
    const { e } = stage(8, 'Fire', ['Elemental Overlap (Lava Leap)']);
    expect(offered(e, 'Lava Leap').length).toBeGreaterThan(0);
  });
  test('every impulse has a feat that matches it', () => {
    for (const spec of IMPULSES) {
      const feat = findFeat('Kineticist', impulseFeat(spec.name));
      expect([spec.name, feat?.level]).toEqual([spec.name, spec.baseRank]);
      expect({ 1: 'OneAction', 2: 'TwoActions', 3: 'ThreeActions' }[spec.actions]).toBe(feat!.actionCost);
    }
    expect(Object.keys(COMPOSITES)).toHaveLength(15);
  });
});

describe('Elemental Blast', () => {
  test('one action rolls the die, and two add Constitution', () => {
    const { e, foe } = stage(1, 'Air and Earth');
    use(e, 'Air Blast (slashing)', foe.at);
    expect(log(e)).toContain('d20 10 +7 = 17 · Success');
    expect([lost(foe), e.actions]).toEqual([6, 2]);
    e.attacks = 0;
    foe.hp = 500;
    use(e, 'Air Blast (slashing) (2 actions)', foe.at);
    expect([lost(foe), e.actions]).toEqual([10, 0]);
  });
  test('a blast beside you is melee and adds Strength', () => {
    const { e, hero, foe } = stage(1, 'Air and Earth', [], { foe0: [5, 4] }, 10);
    fixDice(e, 14);
    const before = foe.hp;
    use(e, 'Earth Blast', foe.at);
    const crit = log(e).includes('CriticalSuccess');
    expect(before - foe.hp).toBe((8 + hero.str) * (crit ? 2 : 1));
  });
  test('dice grow at levels 5 and 9, the item bonus comes at 3, and the attack penalty applies', () => {
    for (const [level, dice, mod] of [[3, 1, 3 + 2 + 4 + 1], [5, 2, 5 + 2 + 4 + 1], [9, 3, 9 + 4 + 4 + 1]]) {
      const { e, hero, foe } = stage(level, 'Air and Earth');
      expect(describeBlast(e, hero, 'Earth Blast')).toContain(`+${mod} for ${dice}d8`);
      use(e, 'Earth Blast', foe.at);
      expect(log(e)).toContain(`d20 10 +${mod} =`);
      use(e, 'Earth Blast', foe.at);
      expect(log(e)).toContain(`d20 10 +${mod - 5} =`);
    }
  });
  test('it needs the aura, and Channel Elements comes with a free blast', () => {
    const { e, foe, k } = stage(1, 'Fire', [], {}, 15, false);
    expect(offered(e, 'Fire Blast')).toEqual([]);
    use(e, 'Channel: Fire Blast', foe.at);
    expect([k.aura, e.actions, lost(foe) > 0]).toEqual([true, 2, true]);
  });
  test('Weapon Infusion shapes only the next blast', () => {
    const { e, foe, k } = stage(1, 'Fire', ['Weapon Infusion'], { foe0: [6, 4] });
    use(e, 'Weapon Infusion: Reach');
    expect(e.actions).toBe(3);
    use(e, 'Fire Blast (physical)', foe.at);
    expect(log(e)).not.toContain('Reactive Strike');
    expect([k.infusion, offered(e, 'Fire Blast (physical)')]).toEqual(['', []]);
    use(e, 'Weapon Infusion: Long Range');
    use(e, 'Fire Blast (fire)', foe.at);
    // The volley penalty joins the multiple attack penalty.
    expect(log(e)).toContain('d20 10 +0 = 10');
  });
  test('Two-Element Infusion splits the damage and uses the better range and die', () => {
    const { e, foe } = stage(6, 'Air and Earth', ['Two-Element Infusion'], { foe0: [9, 9] }, 10);
    foe.at = sq(4, 8);
    fixDice(e, foe.ac - 13);
    e.order.forEach(u => { if (u !== foe && u !== e.active) u.at = sq(u.id % 10, u.hostile ? 0 : 1); });
    use(e, 'Air and Earth Blast (2 actions)', foe.at);
    // Two dice at level 6, d8 from earth, plus Constitution. Half is physical and half electricity or slashing.
    expect(lost(foe)).toBe(16 + 4);
  });
  test('Chain Infusion jumps on every hit and never hits anyone twice', () => {
    const { e, foes } = stage(10, 'Air', ['Chain Infusion'], { foe0: [6, 4], foe1: [7, 5], foe2: [8, 6] }, 19);
    use(e, 'Chain Infusion');
    use(e, 'Air Blast (slashing)', foes[0].at);
    expect(e.history.filter(l => l.startsWith('Chain Infusion → ')).length).toBeGreaterThanOrEqual(1);
    expect(new Set(e.kineticist.blasts.map(b => b.id)).size).toBe(e.kineticist.blasts.length);
    expect(foes[1].hp).toBeLessThan(500);
  });
});

describe('impulse junctions', () => {
  test('air: a free Step or half Stride afterwards', () => {
    const { e, hero, foe } = stage(1, 'Air');
    use(e, 'Air Blast (slashing)', foe.at);
    expect(offered(e, 'Junction Step')).toEqual([]);
    use(e, 'Air Blast (slashing) (2 actions)', foe.at);
    expect(e.actions).toBe(0);
    expect(offered(e, 'Junction Stride').every(c => c.feet(hero.at) <= 10)).toBe(true);
    use(e, 'Junction Step', sq(3, 4));
    expect(hero.at).toBe(sq(3, 4));
    expect(offered(e, 'Junction Step')).toEqual([]);
  });
  test('earth: +1 AC until the next turn, once a round', () => {
    const { e, hero, foe } = stage(1, 'Earth');
    const { ac } = hero;
    use(e, 'Earth Blast (2 actions)', foe.at);
    expect(hero.ac).toBe(ac + 1);
    expect(e.kineticist.junctionUsed).toBe(true);
  });
  test('fire: a bigger die, only with two actions', () => {
    const { e, foe } = stage(1, 'Fire', ['Flying Flame'], {}, 5);
    use(e, 'Flying Flame', foe.at);
    // A low save fails, so the d8 shows in full or doubled.
    expect([8, 16]).toContain(lost(foe));
  });
  test('metal: close attackers take electricity', () => {
    const { e, hero, foe } = stage(4, 'Metal', [], { foe0: [5, 4] });
    use(e, 'Metal Blast (2 actions)', foe.at);
    expect(hero.level('metalSkin')).toBe(2);
    foe.hp = 500;
    fixDice(e, 19);
    struck(e, foe, hero);
    expect(lost(foe)).toBe(2);
  });
  test('water: move a creature that was hit', () => {
    const { e, foe } = stage(1, 'Water', [], {}, 19);
    use(e, 'Water Blast (bludgeoning) (2 actions)', foe.at);
    use(e, `Water Junction: ${foe.name}`, sq(8, 4));
    expect(foe.at).toBe(sq(8, 4));
  });
  test('wood: temporary HP equal to level, until the next turn', () => {
    const { e, hero, foe } = stage(5, 'Wood');
    use(e, 'Wood Blast (2 actions)', foe.at);
    expect(hero.tempHp).toBe(5);
    kineticistTurnStart(e, hero);
    expect(hero.tempHp).toBe(0);
  });
});

describe('other junctions', () => {
  const critical = (gate: string, blast: string, junction = gate, places: Places = {}) => {
    const set = stage(5, gate, [`Expand the Portal (${junction} Critical Blast)`], places, 20);
    use(set.e, blast, set.foe.at);
    expect(log(set.e)).toContain('CriticalSuccess');
    return set;
  };
  test('critical blasts', () => {
    expect(critical('Air', 'Air Blast (slashing)').foe.at.feet(sq(4, 4))).toBeGreaterThan(15);
    expect(critical('Earth', 'Earth Blast').foe.prone).toBe(true);
    expect(critical('Fire', 'Fire Blast').foe.fireDice).toBe(1);
    expect(critical('Metal', 'Metal Blast').foe.persistent).toEqual([{ kind: 'Bleed', dice: 1, sides: 6, flat: 1 }]);
    const wet = critical('Water', 'Water Blast (bludgeoning)', 'Water', { foe1: [8, 4] });
    expect(lost(wet.foes[1])).toBe(4);
    expect(critical('Wood', 'Wood Blast').foe.level('immobilized')).toBe(1);
  });
  test('resistance works for listed damage while the aura is active', () => {
    const { e, hero, foe, k } = stage(5, 'Fire', ['Expand the Portal (Fire Resistance)'], { foe0: [5, 4] }, 15);
    const burnt = () => { e.attacks = 0; hero.hp = hero.maxHp; struck(e, foe, hero, { damageType: 'Fire', attackBonus: hero.ac - 15 }); return hero.maxHp - hero.hp; };
    const guarded = burnt();
    k.aura = false;
    expect(burnt() - guarded).toBe(5);
  });
  test('fire aura: foes inside take more from fire impulses', () => {
    const near = stage(6, 'Fire', ['Expand the Portal (Fire Aura)'], { foe0: [6, 4] }, 15), far = stage(6, 'Fire', ['Expand the Portal (Fire Aura)'], { foe0: [8, 4] }, 15);
    for (const s of [near, far]) use(s.e, 'Fire Blast', s.foe.at);
    const times = log(near.e).includes('CriticalSuccess') ? 2 : 1;
    expect([lost(near.foe) - lost(far.foe), times]).toEqual([3, times]);
  });
  test('air aura: allies that start inside move faster', () => {
    const { e } = stage(5, 'Air', ['Expand the Portal (Air Aura)'], { Fighter: [5, 5], Rogue: [9, 9] });
    const [fighter, rogue] = ['Fighter', 'Rogue'].map(n => e.order.find(u => u.name === n)!);
    const before = [e.speedOf(fighter), e.speedOf(rogue)];
    for (const u of [fighter, rogue]) { e.index = e.order.indexOf(u); kineticistTurnStart(e, u); }
    expect([e.speedOf(fighter) - before[0], e.speedOf(rogue) - before[1]]).toEqual([10, 0]);
  });
  test('earth aura: hard to leave, easy to enter', () => {
    const { e, foe } = stage(5, 'Earth', ['Expand the Portal (Earth Aura)'], { foe0: [5, 4] });
    e.index = e.order.indexOf(foe);
    expect(e.moves().get(sq(6, 4))!.feet).toBe(10);
    foe.at = sq(6, 4);
    expect(e.moves().get(sq(5, 4))!.feet).toBe(5);
  });
  test('wood aura: temporary HP for allies', () => {
    const { e } = stage(10, 'Wood', ['Expand the Portal (Wood Aura)'], { Fighter: [5, 5] }), fighter = e.order.find(u => u.name === 'Fighter')!;
    kineticistTurnStart(e, fighter);
    expect(fighter.tempHp).toBe(2);
  });
  test('water aura: fire resistance inside', () => {
    const { e, foe } = stage(6, 'Water', ['Expand the Portal (Water Aura)'], { Fighter: [5, 5], foe0: [6, 5] }, 10), fighter = e.order.find(u => u.name === 'Fighter')!;
    struck(e, foe, fighter, { damageType: 'Fire', attackBonus: 30 });
    expect(log(e)).toMatch(/Fighter · Fire (\d+) → /);
  });
  test('metal aura: weaker metal weapons and armor', () => {
    const { e, hero, foe } = stage(5, 'Metal', ['Expand the Portal (Metal Aura)'], { foe0: [5, 4] });
    struck(e, foe, hero, { name: 'Greatsword', attackBonus: 12 });
    expect(log(e)).toContain('d20 10 +11 =');
    e.attacks = 0;
    struck(e, foe, hero, { name: 'Claw', attackBonus: 12 });
    expect(log(e)).toContain('d20 10 +12 =');
  });
  test('skill: Intimidation grows with the aura', () => {
    const { e, foe, k } = stage(10, 'Fire', ['Expand the Portal (Fire Skill)'], { foe0: [6, 4] });
    use(e, 'Demoralize', foe.at);
    k.aura = false;
    foe.demoralizedBy.clear();
    foe.frightened = 0;
    use(e, 'Demoralize', foe.at);
    const [on, off] = e.history.filter(l => l.startsWith('d20 10 ')).map(l => Number(l.match(/= (\d+)/)![1]));
    expect(on - off).toBe(2);
  });
});

describe('the start of a battle', () => {
  const begin = (level: number, feats: string[], ready?: object, gate = 'Earth and Metal') => {
    const set = scene(level, { Kineticist: { subclass: gate, feats, ...(ready && { ready }) } }, 'Kineticist', { Kineticist: [4, 4], foe0: [7, 4] }, PARTY);
    return { ...set, k: set.e.kineticist };
  };
  test('the aura and one conjured armor are up without spending an action', () => {
    const { e, hero, k } = begin(3, ['Armor in Earth', 'Metal Carapace']);
    expect([k.aura, k.radius, k.armor, k.stance, hero.level('armor') > 0]).toEqual([true, 10, 'Armor in Earth', '', true]);
    expect([offered(e, 'Channel Elements'), offered(e, 'Armor in Earth')]).toEqual([[], []]);
  });
  test('the player picks the armor, or nothing', () => {
    const metal = begin(1, ['Armor in Earth', 'Metal Carapace'], { armor: 'Metal Carapace' });
    expect([metal.k.armor, metal.hero.shieldMax > 0, metal.hero.blocks]).toEqual(['Metal Carapace', true, true]);
    const none = begin(1, ['Armor in Earth', 'Metal Carapace'], { armor: '', aura: false });
    expect([none.k.armor, none.k.aura]).toEqual(['', false]);
  });
  test('flight and Spike Skin are up, for the Kineticist, as strong as when used', () => {
    const { hero, e } = begin(9, ['Spike Skin', 'Cyclonic Ascent', 'Tremor'], undefined, 'Air and Earth');
    expect([hero.level('flying'), hero.level('spikeSkin'), hero.level('resistPhysical')]).toEqual([1, 2, 4]);
    expect(e.order.filter(u => u !== hero && u.level('spikeSkin') > 0)).toEqual([]);
    expect(begin(9, ['Spike Skin', 'Cyclonic Ascent', 'Tremor'], { down: ['Cyclonic Ascent'] }, 'Air and Earth').hero.level('flying')).toBe(0);
  });
  test('choices that name an unknown impulse are dropped', () => {
    const { build, errors } = resolve('Kineticist', 1, { subclass: 'Fire', feats: ['Flying Flame', 'Burning Jet'], ready: { armor: 'Armor in Earth', aura: false } });
    expect([build.ready, errors]).toEqual([{ aura: false }, ['You do not know Armor in Earth.']]);
    expect(resolve('Fighter', 1, { feats: [], ready: { aura: true } }).errors).toHaveLength(1);
  });
  test('an overflow impulse still closes the aura, and the armor stays', () => {
    const { e, foes, k } = begin(1, ['Armor in Earth', 'Tremor'], undefined, 'Earth');
    use(e, 'Tremor', foes[0].at);
    expect([k.aura, k.armor]).toEqual([false, 'Armor in Earth']);
  });
});

describe('aura and overflow', () => {
  test('an overflow impulse closes the aura, and only one fits in a round', () => {
    const { e, hero, foe, k } = stage(4, 'Fire', ['Blazing Wave'], { foe0: [6, 4] });
    k.stance = 'Thermal Nimbus (Fire)';
    use(e, 'Blazing Wave', foe.at);
    expect([k.aura, k.stance, k.overflowed]).toEqual([false, '', true]);
    expect(auraSquares(e)).toEqual([]);
    e.actions = 3;
    use(e, 'Channel Elements');
    expect(offered(e, 'Blazing Wave')).toEqual([]);
    kineticistTurnStart(e, hero);
    expect(offered(e, 'Blazing Wave').length).toBeGreaterThan(0);
  });
  test('the aura ends when the Kineticist falls', () => {
    const { e, hero, foe, k } = stage(1, 'Fire', [], { foe0: [5, 4] }, 19);
    hero.hp = 1;
    struck(e, foe, hero);
    kineticistAfterAction(e, '');
    expect([hero.hp, k.aura]).toEqual([0, false]);
  });
  test('Aura Shaping reaches 20 feet', () => {
    const { e, k } = stage(10, 'Fire', ['Aura Shaping'], {}, 10, false);
    use(e, 'Channel Elements');
    expect([k.radius, auraSquares(e).every(c => c.feet(sq(4, 4)) <= 20), auraSquares(e).includes(sq(8, 4))]).toEqual([20, true, true]);
  });
  test('Extract Element opens a fire creature to fire', () => {
    const { e, foe: fiery } = stage(9, 'Fire', [], { foe0: [6, 5] }, 5);
    expect(fiery.name).toBe('Fire Giant');
    // Its immunity stops fire until the element is drawn out.
    e.actions = 6;
    fixDice(e, 19);
    use(e, 'Fire Blast', fiery.at);
    expect(lost(fiery)).toBe(0);
    e.attacks = 0;
    fixDice(e, 5);
    use(e, 'Extract Element', fiery.at);
    expect(e.kineticist.extracted.has(fiery.id)).toBe(true);
    expect(offered(e, 'Extract Element')).not.toContain(fiery.at);
    const before = fiery.hp;
    fixDice(e, 19);
    use(e, 'Fire Blast', fiery.at);
    expect(fiery.hp).toBeLessThan(before);
  });
  test('every elemental shape has a model', () => {
    for (const element of ELEMENTS) {
      const { e, hero } = stage(10, element, ['Elemental Transformation'], {}, 10, false);
      use(e, 'Elemental Transformation');
      expect(Object.keys(models.characters)).toContain(`${hero.form!.name} form`);
    }
  });
  test('the fire shape is weak to cold and resists fire', () => {
    const taken = (kind: string) => {
      const { e, hero, foe } = stage(10, 'Fire', ['Elemental Transformation'], { foe0: [5, 4] }, 10, false);
      use(e, 'Elemental Transformation');
      hero.tempHp = foe.frightened = 0;
      struck(e, foe, hero, { damageType: kind, dice: 2, attackBonus: hero.ac - 10 });
      return hero.maxHp - hero.hp;
    };
    expect([taken('Slashing'), taken('Cold'), taken('Fire')]).toEqual([16, 21, 6]);
  });
  test('Elemental Transformation needs the aura closed and works once', () => {
    const { e, hero, k } = stage(10, 'Earth', ['Elemental Transformation']);
    expect(offered(e, 'Elemental Transformation')).toEqual([]);
    use(e, 'Dismiss Aura');
    use(e, 'Elemental Transformation');
    expect([hero.form?.name, hero.baseAc, hero.tempHp, k.transformed]).toEqual(['Earth Elemental', 29, 10, true]);
    expect(e.options().map(o => o.name)).toContain('Boulder Strike');
    use(e, 'Dismiss Form');
    e.actions = 3;
    expect([hero.form, offered(e, 'Elemental Transformation')]).toEqual([null, []]);
  });
});

describe('impulses', () => {
  test('air: Lightning Dash flies through foes and hurts those it passes', () => {
    const { e, hero, foe } = stage(7, 'Air', ['Lightning Dash'], { foe0: [6, 4] }, 5);
    use(e, 'Lightning Dash', sq(9, 4));
    expect(hero.at).toBe(sq(9, 4));
    // 3d12 at level 7, doubled on a critical failure.
    expect([36, 72]).toContain(lost(foe));
    expect(e.kineticist.aura).toBe(false);
  });
  test('earth: Armor in Earth follows the armor table', () => {
    const { e, hero } = stage(3, 'Earth', ['Armor in Earth']), { ac } = hero, speed = e.speedOf(hero);
    use(e, 'Armor in Earth');
    // Heavy armor +5 and Dexterity +1, against +5 in all for light armor.
    expect([hero.ac - ac, speed - e.speedOf(hero)]).toEqual([1, hero.str >= 3 ? 5 : 10]);
  });
  test('fire: Flying Flame finds a path through several foes and leaves allies alone', () => {
    const { e, foes } = stage(3, 'Fire', ['Flying Flame'], { foe0: [6, 4], foe1: [7, 5], Fighter: [5, 4] }, 5);
    const fighter = e.order.find(u => u.name === 'Fighter')!;
    use(e, 'Flying Flame', foes[1].at);
    expect([lost(foes[0]) > 0, lost(foes[1]) > 0, fighter.hp]).toEqual([true, true, fighter.maxHp]);
  });
  test('fire: Scorching Column burns whoever walks in', () => {
    const { e, foe } = stage(4, 'Fire', ['Scorching Column'], { foe0: [8, 4], foe1: [0, 9], foe2: [0, 8] }, 5);
    use(e, 'Scorching Column', foe.at);
    foe.at = sq(7, 4);
    const before = foe.hp;
    e.index = e.order.indexOf(foe);
    e.actions = 3;
    expect(e.act('Stride', sq(9, 4))).toBe(true);
    // Two burning squares at 3 damage each.
    expect(before - foe.hp).toBe(6);
  });
  test('metal: Metal Carapace gives a shield and shatters on a critical hit', () => {
    const { e, hero, foe, k } = stage(4, 'Metal', ['Metal Carapace'], { foe0: [5, 4] }, 20);
    use(e, 'Metal Carapace');
    expect([hero.shieldMax, hero.hardness, reactionsOf(hero).map(r => r.name)]).toEqual([24, 6, ['Shield Block', 'Aid']]);
    use(e, 'Raise Shield');
    hero.shield = 0;
    struck(e, foe, hero);
    expect([k.armor, hero.shieldMax]).toEqual(['', 0]);
  });
  test('water: Ocean’s Balm heals, guards against fire and works once per hero', () => {
    const { e, hero } = stage(3, 'Water', ["Ocean's Balm"]);
    hero.hp = 1;
    use(e, 'Ocean’s Balm');
    expect([hero.hp, hero.level('resistFire')]).toEqual([17, 3]);
    hero.hp = 1;
    expect(offered(e, 'Ocean’s Balm')).not.toContain(hero.at);
  });
  test('wood: Timber Sentinel takes a Strike for the hero beside it', () => {
    const { e, hero, foe, k } = stage(3, 'Wood', ['Timber Sentinel'], { foe0: [5, 4] }, 10);
    use(e, 'Timber Sentinel', sq(4, 5));
    expect(k.tree).toBe(20);
    struck(e, foe, hero, { attackBonus: hero.ac - 10 });
    expect([hero.hp, k.tree]).toEqual([hero.maxHp, 10]);
  });
  test('Safe Elements keeps thorns off allies', () => {
    for (const safe of [false, true]) {
      const { e, k } = stage(4, 'Wood', ['Ravel of Thorns', ...(safe ? ['Safe Elements'] : [])].slice(safe ? 1 : 0), { Fighter: [7, 4], foe0: [9, 9] });
      k.stance = 'Ravel of Thorns';
      const fighter = e.order.find(u => u.name === 'Fighter')!;
      e.index = e.order.indexOf(fighter);
      e.act('Stride', sq(5, 5));
      expect(fighter.hp < fighter.maxHp).toBe(!safe);
    }
  });
  test('a palisade blocks the way until a foe breaks through', () => {
    const { e, foe, k } = stage(6, 'Wood', ['Wooden Palisade'], { foe0: [8, 4] }, 19);
    use(e, 'Wooden Palisade', sq(6, 4));
    expect(e.board.raised.size).toBe(6);
    expect(e.board.lineOfEffect(sq(4, 4), foe.at)).toBe(false);
    e.zones = [];
    kineticistAfterAction(e, '');
    expect([e.board.raised.size, k.walls.length]).toEqual([0, 0]);
  });
  test('the ballista reloads before it shoots again', () => {
    const { e, hero, foe, k } = stage(6, 'Metal and Wood', ['Elemental Artillery'], { foe0: [8, 4] }, 15);
    use(e, 'Elemental Artillery', foe.at);
    e.sustained[0].fresh = false;
    e.actions = 3;
    expect(offered(e, 'Fire Ballista')).toEqual([]);
    use(e, 'Reload Ballista', hero.at);
    use(e, 'Reload Ballista', hero.at);
    expect(k.loaded).toBe(2);
    foe.hp = 500;
    e.attacks = 0;
    use(e, 'Fire Ballista', foe.at);
    expect(lost(foe)).toBeGreaterThan(0);
    expect(k.loaded).toBe(0);
  });
  test('Lightning Rod sticks in a foe and guides electricity to it', () => {
    const { e, foe } = stage(6, 'Air and Metal', ['Lightning Rod'], { foe0: [6, 4] }, 15);
    use(e, 'Lightning Rod', foe.at);
    expect([lost(foe) > 0, foe.level('rodded')]).toEqual([true, 1]);
    // One short of its AC, which the rod makes up for with electricity only.
    fixDice(e, foe.ac - 14);
    for (const [kind, hit] of [['slashing', false], ['electricity', true]] as const) {
      e.actions = 3;
      e.attacks = 0;
      foe.hp = 500;
      use(e, `Air Blast (${kind})`, foe.at);
      expect([kind, lost(foe) > 0]).toEqual([kind, hit]);
    }
  });
  test('Living Bonfire throws burning logs', () => {
    const { e, foe } = stage(4, 'Fire and Wood', ['Living Bonfire'], { foe0: [8, 4] }, 15);
    use(e, 'Living Bonfire', offered(e, 'Living Bonfire').find(c => c.feet(foe.at) <= 15)!);
    const squares = () => e.zones.find(z => z.name === 'Living Bonfire')!.squares.length;
    const had = squares();
    e.actions = 3;
    fixDice(e, foe.ac - 11);
    use(e, 'Bonfire Blast', foe.at);
    // d8 wood and d6 fire.
    expect([lost(foe), squares()]).toEqual([14, had - 1]);
  });
  test('Steam Knight leaps and vents steam', () => {
    const { e, hero } = stage(6, 'Fire and Water', ['Steam Knight'], { foe0: [8, 4] }, 5);
    use(e, 'Steam Knight');
    e.actions = 3;
    use(e, 'Steam Leap', sq(6, 4));
    expect(hero.at).toBe(sq(6, 4));
    expect(e.kineticist.stance).toBe('Steam Knight');
  });
  test('Crawling Fire lets fire impulses start elsewhere', () => {
    const { e, hero, foe } = stage(6, 'Fire', ['Crawling Fire', 'Blazing Wave'], { foe0: [9, 8] }, 5);
    use(e, 'Crawling Fire', sq(8, 6));
    e.actions = 3;
    use(e, 'Crawling Fire: Blazing Wave', foe.at);
    expect([lost(foe) > 0, hero.at]).toEqual([true, sq(4, 4)]);
  });

  test('every impulse can be used, Sustained and followed up', () => {
    const missing: string[] = [];
    for (const spec of IMPULSES) for (const level of spec.name === 'Rain of Rust' ? [7] : [spec.baseRank, 10]) {
      const elements = ELEMENTS.filter(x => spec.traits.includes(x.toLowerCase())), feat = impulseFeat(spec.name);
      const { e, hero, foes } = stage(level, elements.join(' and '), [feat], { foe0: [6, 4], foe1: [7, 6], Fighter: [4, 5], Cleric: [2, 2] }, 6);
      for (const u of e.order) if (!u.hostile) u.hp = u === hero ? u.maxHp - 1 : Math.max(1, u.maxHp - 25);
      // Rain of Rust needs a foe in metal armor, like the frost giant at level 7. Dash of Herbs only clears a poison that someone has.
      if (spec.name.includes('Poison')) { expect(offered(e, spec.name)).toEqual([]); continue; }
      const targets = offered(e, spec.name);
      if (targets.length === 0) { missing.push(`${spec.name} L${level}`); continue; }
      const at = targets.includes(foes[0].at) ? foes[0].at : targets[Math.trunc(targets.length / 2)];
      expect([spec.name, e.act(spec.name, at)]).toEqual([spec.name, true]);
      expect([spec.name, level, e.history.filter(l => l.startsWith(`Kineticist · ${spec.name}`)).length > 0]).toEqual([spec.name, level, true]);
      expect(log(e)).not.toContain(' lost');
      expect([spec.name, e.kineticist.aura]).toEqual([spec.name, !spec.traits.includes('overflow')]);
      expect(faults(e).filter(f => !f.includes(' of '))).toEqual([]);
      for (let i = 0; i < 6; i++) { const next = e.options().find(o => o.cost === 0 && o.targets.length > 0 && /: |Junction/.test(o.name)); if (!next) break; expect([spec.name, next.name, e.act(next.name, next.targets[0])]).toEqual([spec.name, next.name, true]); }
      for (const s of e.sustained) s.fresh = false;
      e.actions = 3;
      const keep = e.options().find(o => o.name === `Sustain: ${spec.name}`);
      expect([spec.name, keep !== undefined]).toEqual([spec.name, spec.sustain !== null]);
      if (keep && keep.targets.length > 0) expect(e.act(keep.name, keep.targets[0])).toBe(true);
      for (let i = 0; i < 8 && !e.result; i++) { if (e.active.hostile) e.enemyStep(); else e.endTurn(); }
      expect(faults(e).filter(f => !f.includes(' of '))).toEqual([]);
    }
    expect(missing).toEqual([]);
  });
  test('impulses say what they do and never claim a spell rank', () => {
    for (const spec of IMPULSES) expect([spec.name, spec.text.length > 20, /\brank\b|—/.test(spec.text), spellNamed(spec.name) === spec]).toEqual([spec.name, true, false, true]);
    for (const f of FEATS) if (f.className === 'Kineticist') expect([f.name, /—/.test(f.description)]).toEqual([f.name, false]);
  });
});

describe('reactions', () => {
  test('Deflecting Wave resists by level, twice that for fire', () => {
    const { e, hero, foe } = stage(4, 'Water', ['Deflecting Wave'], { foe0: [5, 4] }, 10);
    const hit = (damageType: string) => { hero.hp = hero.maxHp; hero.reaction = true; e.attacks = 0; struck(e, foe, hero, { damageType, dice: 2, bonus: 4, attackBonus: hero.ac - 10 }); return hero.maxHp - hero.hp; };
    expect([hit('Slashing'), hit('Fire'), hit('Piercing')]).toEqual([12, 8, 16]);
  });
  test('Consume Power feeds the next metal impulse', () => {
    const { e, hero, foe, k } = stage(6, 'Metal', ['Consume Power'], { foe0: [5, 4] }, 10);
    struck(e, foe, hero, { damageType: 'Electricity', attackBonus: hero.ac - 10 });
    expect([hero.maxHp - hero.hp, k.power, hero.reaction]).toEqual([4, 3, false]);
  });
  test('Calcifying Sand slows or petrifies and closes the aura', () => {
    const { e, hero, foe, k } = stage(4, 'Earth', ['Calcifying Sand'], { foe0: [5, 4] }, 2);
    struck(e, foe, hero, { attackBonus: hero.ac - 2 });
    expect(hero.maxHp - hero.hp).toBe(6);
    expect(k.aura).toBe(false);
    expect(foe.level('slowed') + foe.level('paralyzed')).toBeGreaterThan(0);
  });
  test('Volcanic Escape burns the attacker and leaps away', () => {
    const { e, hero, foe, k } = stage(6, 'Fire', ['Volcanic Escape'], { foe0: [5, 4] }, 10);
    struck(e, foe, hero, { attackBonus: hero.ac - 10 });
    expect([hero.reaction, k.aura, hero.at.feet(foe.at) > 5]).toEqual([false, false, true]);
    expect(log(e)).toContain('Volcanic Escape');
  });
  test('a declined reaction changes nothing', () => {
    const { e, hero, foe } = stage(4, 'Water', ['Deflecting Wave'], { foe0: [5, 4] }, 10);
    e.setMode('Kineticist:Deflecting Wave', 'Don’t React');
    struck(e, foe, hero, { attackBonus: hero.ac - 10 });
    expect([hero.maxHp - hero.hp, hero.reaction]).toEqual([10, true]);
  });
});

test('a battle with a Kineticist replays from its choices', () => {
  const e = new Encounter(6, 11, { Kineticist: { subclass: 'Earth and Wood', feats: suggestedFeats('Kineticist', 6, 'Earth and Wood') } }, PARTY);
  for (let i = 0; i < 60 && !e.result; i++) {
    if (e.active.hostile) { e.enemyStep(); continue; }
    const option = e.options().filter(o => o.cost > 0 && o.cost <= e.actions && o.targets.length > 0).at(i % 3 === 0 ? -1 : 0);
    if (option) e.act(option.name, option.targets[0]); else e.endTurn();
  }
  const fresh = playReplay(JSON.parse(JSON.stringify(exportReplay(e))));
  expect(fresh.history).toEqual(e.history);
  expect(log(fresh)).toMatch(/Kineticist · (Channel|Earth|Wood)/);
});

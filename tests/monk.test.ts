import { describe, expect, test } from 'vitest';
import { completeBuild, resolve } from '../src/rules/character';
import { chassisFor } from '../src/rules/chassis';
import { attack, provoke } from '../src/rules/combat';
import type { Combatant } from '../src/rules/combatant';
import { afflict } from '../src/rules/effects';
import type { Build, Encounter } from '../src/rules/encounter';
import { FEATS, featSlots, suggestedFeats, validateSelection } from '../src/rules/feats';
import { forecast } from '../src/rules/forecast';
import { weaponChoices } from '../src/rules/gear';
import { sq } from '../src/rules/grid';
import { beforeEnemy } from '../src/rules/hooks';
import { reactionsOf } from '../src/rules/reactions';
import { settleSave } from '../src/rules/saves';
import { spellNamed } from '../src/rules/spells';
import { SUBCLASSES } from '../src/rules/subclasses';
import type { EnemyAttack } from '../src/rules/types';
import { describeAction, categoryOf } from '../src/view/describe';
import { fixDice, offered, scene } from './support/scene';

const PARTY = ['Monk', 'Fighter', 'Cleric', 'Rogue', 'Wizard'];
type Places = Record<string, [number, number]>;

/** A Monk's turn beside one very tough foe. The class default is Dexterity 4 and Strength 3 at level 1. */
function stage(level: number, feats: string[] = [], { build = {}, places = {}, d20 = 10, style = 'Tiger' }: { build?: Partial<Build>; places?: Places; d20?: number; style?: string } = {}) {
  const set = scene(level, { Monk: { subclass: style, feats, ...build } }, 'Monk', { Monk: [4, 4], foe0: [5, 4], ...places }, PARTY);
  fixDice(set.e, d20);
  for (const foe of set.foes) foe.hp = 500;
  set.hero.hp = set.hero.maxHp;
  return { ...set, foe: set.foes[0], m: set.e.monk };
}
const use = (e: Encounter, name: string, at = e.active.at) => { expect([name, offered(e, name).includes(at)]).toEqual([name, true]); expect(e.act(name, at)).toBe(true); };
/** A new turn for the Monk, without anyone else acting. */
const again = (e: Encounter) => { e.actions = 3; e.attacks = 0; e.swings = []; e.flourished = false; e.monk.settled = e.monk.flowed = e.monk.strutted = false; };
const lost = (foe: Combatant) => 500 - foe.hp;
const log = (e: Encounter) => e.history.join('\n');
const claw: EnemyAttack = { name: 'Claw', attackBonus: 0, dice: 1, sides: 6, bonus: 4, damageType: 'slashing', reach: 5, rangeIncrement: 0, isAgile: false, actionCost: 1, effect: null };
const arrow: EnemyAttack = { ...claw, name: 'Shortbow', damageType: 'piercing', reach: 0, rangeIncrement: 60 };
/** A foe attacks the Monk on its own turn, with an attack that hits on this roll or higher. */
function struck(e: Encounter, foe: Combatant, hero: Combatant, needs: number, profile: Partial<EnemyAttack> = {}) {
  e.index = e.order.indexOf(foe);
  e.attacks = 0;
  return attack(e, hero, 'Strike', { ...claw, ...profile, attackBonus: hero.ac - needs + foe.frightened });
}
/** The roll that just hits a foe with the Monk's main attack. */
const needed = (hero: Combatant, foe: Combatant) => foe.ac - hero.toHit;

describe('chassis', () => {
  test('numbers from the class table', () => {
    // Level 1: expert unarmored defense and saves, trained attacks. 8 HP from ancestry, 10 a level.
    expect(chassisFor('Monk', 1)).toMatchObject({ maxHp: 19, ac: 10 + 5 + 4, fort: 6, reflex: 9, will: 6, attack: 7, classDc: 17, speed: 25 });
    // Level 5: expert strikes and Perception.
    expect(chassisFor('Monk', 5)).toMatchObject({ attack: 5 + 4 + 4 + 1, perception: 5 + 4 + 2 });
  });
  test('every style has a legal suggestion at every level, and texts and default gear that fit', () => {
    expect(SUBCLASSES.Monk.map(s => s.name)).toEqual(['Tiger', 'Dragon', 'Crane', 'Wolf', 'Mountain', 'Open Hand', 'Qi Adept', 'Monastic Weapons']);
    for (const { name } of SUBCLASSES.Monk) for (let level = 1; level <= 10; level++) {
      const feats = suggestedFeats('Monk', level, name);
      expect([name, level, feats.length, validateSelection('Monk', level, feats, name).errors]).toEqual([name, level, featSlots('Monk', level).length, []]);
      expect(completeBuild('Monk', level, { subclass: name }, null).feats).toHaveLength(feats.length);
    }
  });
  test('path to perfection raises the chosen save and betters a success', () => {
    const save = (path: string) => { const { e, hero } = stage(7, [], { build: { choices: { path } } }); return { e, hero, numbers: [hero.fort, hero.reflex, hero.will] }; };
    const fort = save('Fortitude'), reflex = save('Reflex'), will = save('Will');
    // Master is 2 more than expert.
    expect(fort.numbers[0] - reflex.numbers[0]).toBe(2);
    expect(reflex.numbers[1] - will.numbers[1]).toBe(2);
    expect(will.numbers[2] - fort.numbers[2]).toBe(2);
    expect(settleSave(will.e, will.hero, 'will', 2)).toBe(3);
    expect(settleSave(will.e, will.hero, 'fort', 2)).toBe(2);
  });
  test('incredible movement needs open clothing and does not add to other status bonuses', () => {
    const { e, hero } = stage(3), quick = stage(7);
    expect([e.speedOf(hero), quick.e.speedOf(quick.hero)]).toEqual([hero.speed + 10, quick.hero.speed + 15]);
    afflict(e, hero, 'speedBonus', 10, 'minute', { name: 'x' });
    expect(e.speedOf(hero)).toBe(hero.speed + 10);
    const clad = stage(3, [], { build: { general: ['Armor Proficiency'], armor: 'Leather Armor' } });
    expect(clad.hero.suit.name).toBe('Leather Armor');
    expect(clad.e.speedOf(clad.hero)).toBe(clad.hero.speed);
    expect(stage(1).e.speedOf(stage(1).hero)).toBe(25);
  });
});

describe('Flurry of Blows', () => {
  test('two fists for one action, once a turn, with the agile penalty', () => {
    const { e, hero, foe } = stage(1);
    const hits = needed(hero, foe);
    fixDice(e, hits + 4);
    use(e, 'Flurry of Blows', foe.at);
    // 1d6 + 3 Strength, twice. The second is at -4.
    expect([lost(foe), e.actions, e.attacks]).toEqual([18, 2, 2]);
    expect(offered(e, 'Flurry of Blows')).toEqual([]);
    const near = stage(1);
    fixDice(near.e, hits + 3);
    use(near.e, 'Flurry of Blows', near.foe.at);
    expect(lost(near.foe)).toBe(9);
  });
  test('can split between two foes', () => {
    const { e, foes, foe } = stage(1, [], { places: { foe1: [4, 5] }, d20: 19 });
    expect(e.targetLimit('Flurry of Blows')).toBe(2);
    expect(e.castAt('Flurry of Blows', foe.at, foes[1].at)).toBe(true);
    expect([lost(foe) > 0, lost(foes[1]) > 0]).toEqual([true, true]);
  });
  test('two hits meet resistance and weakness only once', () => {
    const total = (kind: 'weakness' | 'resistPhysical' | null) => {
      const { e, hero, foe } = stage(1);
      fixDice(e, needed(hero, foe) + 4);
      if (kind) afflict(e, foe, kind, 4, 'minute', { name: 'x' });
      use(e, 'Flurry of Blows', foe.at);
      return lost(foe);
    };
    expect([total(null), total('weakness'), total('resistPhysical')]).toEqual([18, 22, 14]);
  });
  test('goes to another foe when the first one falls', () => {
    const { e, foe, foes } = stage(1, [], { places: { foe1: [4, 5] }, d20: 19 });
    foe.hp = 1;
    use(e, 'Flurry of Blows', foe.at);
    expect([foe.hp, lost(foes[1]) > 0]).toEqual([0, true]);
  });
  test('Stunning Blows needs both Strikes on one foe, and a high-level foe resists', () => {
    const stunned = (d20: number, save: number) => {
      const { e, foe } = stage(2, ['Stunning Blows']);
      let rolls = 0;
      e.roll = (sides, count = 1) => (sides === 20 ? (++rolls > 2 ? save : d20) : sides * count);
      Object.defineProperty(foe, 'fort', { value: 0 });
      use(e, 'Flurry of Blows', foe.at);
      return foe.level('stunned');
    };
    // Class DC 18 at level 2.
    expect([stunned(17, 1), stunned(17, 9), stunned(17, 18), stunned(1, 1)]).toEqual([3, 1, 0, 0]);
  });
  test('expert strikes give the brawling critical specialization', () => {
    for (const [level, slowed] of [[4, 0], [5, 1]]) {
      const { e, foe } = stage(level);
      let rolls = 0;
      e.roll = (sides, count = 1) => (sides === 20 ? (++rolls === 1 ? 20 : 2) : sides * count);
      use(e, 'Strike', foe.at);
      expect([level, foe.level('slowed')]).toEqual([level, slowed]);
    }
  });
});

describe('stances', () => {
  test('one action, one stance at a time, and one stance action a turn', () => {
    const { e, hero } = stage(2, ['Tiger Stance', 'Crane Stance']);
    use(e, 'Tiger Stance');
    expect([hero.stance?.name, hero.weapon?.name, hero.sides, e.actions]).toEqual(['Tiger Stance', 'Tiger Claw', 8, 2]);
    expect([offered(e, 'Tiger Stance'), offered(e, 'Crane Stance')]).toEqual([[], []]);
    again(e);
    expect([offered(e, 'Tiger Stance'), offered(e, 'Crane Stance')]).toEqual([[], [hero.at]]);
  });
  test('changing stance drops the old bonuses, and so does falling', () => {
    const { e, hero } = stage(8, ['Crane Stance', 'Ironblood Stance']), ac = hero.ac;
    use(e, 'Crane Stance');
    expect([hero.ac - ac, hero.sides, offered(e, 'Ironblood Stance')]).toEqual([1, 6, []]);
    again(e);
    use(e, 'Ironblood Stance');
    expect([hero.ac - ac, hero.level('resistAll'), hero.weapon?.name]).toEqual([0, 2, 'Iron Sweep']);
    use(e, 'Parry');
    expect(hero.ac - ac).toBe(1);
    hero.hp = 1;
    struck(e, e.order.find(u => u.hostile)!, hero, 2);
    expect([hero.hp, hero.stance, hero.level('resistAll')]).toEqual([0, null, 0]);
  });
  test('most need open clothing', () => {
    const clad = stage(3, ['Tiger Stance'], { build: { general: ['Armor Proficiency'], armor: 'Leather Armor' } });
    expect([clad.hero.suit.name, offered(clad.e, 'Tiger Stance')]).toEqual(['Leather Armor', []]);
    const ape = stage(3, ['Gorilla Stance'], { build: { general: ['Armor Proficiency'], armor: 'Leather Armor' } });
    use(ape.e, 'Gorilla Stance');
    expect(ape.hero.weapon).toMatchObject({ name: 'Gorilla Slam', grapple: true, forceful: true, backswing: true });
  });
  test('Dragon Stance kicks with Strength and slips over one rough square', () => {
    const { e, hero, foe } = stage(1, ['Dragon Stance'], { style: 'Dragon' });
    expect([hero.str, hero.dex]).toEqual([4, 3]);
    use(e, 'Dragon Stance');
    fixDice(e, 19);
    e.act('Strike', foe.at);
    expect(lost(foe)).toBe((10 + 4) * (19 + hero.toHit >= foe.ac + 10 ? 2 : 1));
    const plain = stage(1), dragon = stage(1, ['Dragon Stance']);
    for (const { e: b } of [plain, dragon]) for (let y = 0; y < 10; y++) b.board.rough.add(sq(3, y));
    use(dragon.e, 'Dragon Stance');
    expect([plain.e.moves().get(sq(3, 4))?.feet, dragon.e.moves().get(sq(3, 4))?.feet]).toEqual([10, 5]);
    expect([plain.e.moves().has(sq(0, 4)), dragon.e.moves().has(sq(0, 4))]).toEqual([true, true]);
    for (let y = 0; y < 10; y++) dragon.e.board.rough.add(sq(2, y));
    expect(dragon.e.moves().get(sq(2, 4))?.feet).toBe(15);
  });
  test('Mountain Stance: +4 item bonus and no Dexterity', () => {
    const { e, hero, foe } = stage(1, ['Mountain Stance'], { style: 'Mountain' }), { ac } = hero;
    expect(hero.dex).toBe(1);
    use(e, 'Mountain Stance');
    // 10 + 3 for expert at level 1 + 2, and 4 in place of Dexterity 1.
    expect([hero.ac, hero.ac - ac, e.speedOf(hero)]).toEqual([10 + 5 + 4, 3, 20]);
    expect(offered(e, 'Strike')).toEqual([foe.at]);
    const strong = stage(6, ['Mountain Stance', 'Mountain Stronghold'], { style: 'Mountain' }), before = strong.hero.ac;
    use(strong.e, 'Mountain Stance');
    // Dexterity 2 gives way to 4, and the feat lets 1 of it count.
    expect(strong.hero.ac - before).toBe(4 + 1 - 2);
    use(strong.e, 'Mountain Stronghold');
    expect([strong.hero.ac - before, offered(strong.e, 'Mountain Stronghold')]).toEqual([5, []]);
    // A quick Monk gains less: Dexterity 4 gives way to the same 4.
    const quick = stage(1, ['Mountain Stance']), was = quick.hero.ac;
    use(quick.e, 'Mountain Stance');
    expect(quick.hero.ac).toBe(was);
  });
  test('Tiger Stance: 10-foot Steps, and claws that bleed on a critical hit', () => {
    const { e, foe, hero } = stage(1, ['Tiger Stance'], { d20: 20 });
    expect(offered(e, 'Step').some(c => c.feet(hero.at) === 10)).toBe(false);
    use(e, 'Tiger Stance');
    expect(offered(e, 'Step').some(c => c.feet(hero.at) === 10)).toBe(true);
    use(e, 'Strike', foe.at);
    expect([lost(foe), foe.persistent]).toEqual([22, [{ kind: 'Bleed', dice: 1, sides: 4, flat: 0 }]]);
    use(e, 'Step', sq(4, 2));
    expect(log(e)).toContain('Step 10 ft');
  });
  test('Wolf Stance bites harder off-guard, and helps to Trip a flanked foe', () => {
    const { e, hero, foe } = stage(2, ['Wolf Stance'], { places: { Fighter: [6, 4] } });
    use(e, 'Wolf Stance');
    fixDice(e, needed(hero, foe));
    use(e, 'Strike', foe.at);
    expect(lost(foe)).toBe(8 + hero.str + 1);
    const trip = (allies: Places) => {
      const { e: b, foe: t } = stage(2, ['Wolf Stance'], { places: allies });
      use(b, 'Wolf Stance');
      b.attacks = 1;
      use(b, 'Trip', t.at);
      return Number(b.history.findLast(l => l.startsWith('d20'))!.match(/^d20 \d+ ([+−-]\d+) =/)![1].replace('−', '-'));
    };
    // The jaw trips with its potency bonus and as an agile attack.
    expect(trip({ Fighter: [6, 4] }) - trip({})).toBe(2);
  });
  test('Rushing Goat: the first blow after a Stride hits harder', () => {
    const { e, hero, foe } = stage(4, ['Rushing Goat Stance'], { places: { Monk: [2, 4] } });
    use(e, 'Rushing Goat Stance');
    use(e, 'Stride', sq(4, 4));
    fixDice(e, needed(hero, foe) + 4);
    use(e, 'Flurry of Blows', foe.at);
    // 2d8 + 3, +2 for the charge, then again with 2 more from the forceful trait. The penalty is 5, not 4.
    expect(lost(foe)).toBe(16 + 3 + 2);
  });
  test('Stoked Flame: quicker, and a critical hit burns once', () => {
    const { e, hero, foe } = stage(5, ['Stoked Flame Stance'], { d20: 20 }), speed = e.speedOf(hero);
    use(e, 'Stoked Flame Stance');
    expect(e.speedOf(hero) - speed).toBe(5);
    use(e, 'Strike', foe.at);
    expect([foe.fireDice, foe.fireSides, foe.level('slowed')]).toEqual([1, 6, 0]);
  });
  test('Stumbling Stance opens a foe that hits you', () => {
    const { e, hero, foe } = stage(6, ['Stumbling Stance', 'Stumbling Feint'], { build: { trained: ['Deception'], increases: ['Deception'] } });
    use(e, 'Stumbling Stance');
    struck(e, foe, hero, 2);
    expect(foe.from('offGuardTo', hero)).toBe(true);
    e.index = e.order.indexOf(hero);
    use(e, 'Strike', foe.at);
    expect(foe.from('offGuardTo', hero)).toBe(false);
  });
  test('Cobra Stance: poison on every hit, better Fortitude and resistance', () => {
    const { e, hero, foe } = stage(4, ['Cobra Stance'], { d20: 19 });
    use(e, 'Cobra Stance');
    use(e, 'Strike', foe.at);
    expect(foe.persistent).toEqual([{ kind: 'Poison', dice: 0, sides: 0, flat: 1 }]);
    expect(hero.level('resistPoison')).toBe(2);
  });
  test('Tangled Forest Stance holds back a foe that walks away', () => {
    const { e, hero, foe } = stage(8, ['Tangled Forest Stance'], { d20: 1 });
    use(e, 'Tangled Forest Stance');
    e.index = e.order.indexOf(foe);
    expect(beforeEnemy(e, foe, 'move')).toBe(true);
    fixDice(e, 20);
    expect(beforeEnemy(e, foe, 'move')).toBe(false);
    foe.at = sq(9, 9);
    fixDice(e, 1);
    expect([beforeEnemy(e, foe, 'move'), hero.hp]).toEqual([false, hero.maxHp]);
  });
  test('the forecast and the action texts follow the stance', () => {
    const { e, foe, hero } = stage(1, ['Mountain Stance'], { style: 'Mountain' });
    use(e, 'Mountain Stance');
    expect(forecast(e, 'Flurry of Blows', foe.at)).toMatchObject({ kind: 'attack', modifier: hero.toHit });
    for (const { name } of e.options()) expect([name, describeAction(e, hero, name) !== '']).toEqual([name, true]);
    expect(['Flurry of Blows', 'Tiger Slash', 'Inner Upheaval', 'Tiger Stance'].map(categoryOf)).toEqual(['Attack', 'Attack', 'Spells', 'Class']);
  });
});

describe('weapons', () => {
  const armed = { style: 'Monastic Weapons' };
  test('Monastic Weaponry opens monk weapons and their use in a flurry', () => {
    expect(weaponChoices('Monk', 1, 'Tiger')).not.toContain('Bo Staff');
    expect(weaponChoices('Monk', 1, 'Tiger', ['Monastic Weaponry'])).toEqual(expect.arrayContaining(['Bo Staff', 'Temple Sword', 'Shuriken', 'Kama']));
    expect(weaponChoices('Fighter', 1, 'Greatsword')).toContain('Bo Staff');
    expect(weaponChoices('Fighter', 1, 'Greatsword')).not.toContain('Kama');
    expect(weaponChoices('Monk', 1, 'Tiger', ['Monastic Archer Stance'])).toContain('Longbow');
    const { e, hero, foe } = stage(1, ['Monastic Weaponry'], armed);
    expect([hero.weapon?.name, hero.sides]).toEqual(['Staff', 8]);
    fixDice(e, needed(hero, foe));
    use(e, 'Flurry of Blows', foe.at);
    expect(lost(foe)).toBe(8 + 4);
    // Without the feat the flurry is made with fists.
    const bare = stage(1, [], armed);
    fixDice(bare.e, needed(bare.hero, bare.foe));
    use(bare.e, 'Flurry of Blows', bare.foe.at);
    expect(lost(bare.foe)).toBe(6 + 4);
    use(bare.e, 'Fist Strike', bare.foe.at);
  });
  test('a stance that allows it still leaves the weapon in hand', () => {
    const { e, foe } = stage(1, ['Tiger Stance'], armed);
    use(e, 'Tiger Stance');
    use(e, 'Staff Strike', foe.at);
    const crane = stage(1, ['Crane Stance'], armed);
    use(crane.e, 'Crane Stance');
    expect(offered(crane.e, 'Staff Strike')).toEqual([]);
  });
  test('Monastic Archer Stance shoots flurries, and Pinning Fire holds the target', () => {
    const bow = { build: { general: ['Weapon Proficiency'], weapon: 'Shortbow' }, places: { foe0: [9, 4] as [number, number] }, d20: 19 };
    const { e, hero, foe } = stage(8, ['Monastic Archer Stance', 'Pinning Fire'], bow);
    expect(hero.weapon?.name).toBe('Shortbow');
    expect(offered(e, 'Flurry of Blows')).toEqual([]);
    use(e, 'Monastic Archer Stance');
    let rolls = 0;
    e.roll = (sides, count = 1) => (sides === 20 ? (++rolls > 2 ? 1 : 19) : sides * count);
    use(e, 'Flurry of Blows', foe.at);
    expect([lost(foe) > 0, foe.level('immobilized'), hero.reaction]).toEqual([true, 1, false]);
  });
});

describe('level 2 to 10 feats', () => {
  test('Flurry of Maneuvers and Mixed Maneuver', () => {
    const { e, foe, hero } = stage(8, ['Crushing Grab', 'Flurry of Maneuvers', 'Mixed Maneuver'], { d20: 19 });
    use(e, 'Flurry: Grapple and Trip', foe.at);
    expect([foe.prone, foe.level('grabbed') + foe.level('restrained') > 0, e.attacks, e.actions]).toEqual([true, true, 2, 2]);
    expect(lost(foe)).toBeGreaterThanOrEqual(hero.str);
    const mixed = stage(8, ['Mixed Maneuver'], { d20: 19 });
    use(mixed.e, 'Mixed Maneuver: Trip and Shove', mixed.foe.at);
    expect([mixed.foe.prone, mixed.foe.at.feet(mixed.hero.at) > 5, mixed.e.attacks]).toEqual([true, true, 2]);
  });
  test('Flying Kick leaps beside a foe', () => {
    const { e, foe, hero } = stage(4, ['Flying Kick'], { places: { foe0: [8, 4] }, d20: 19 });
    // Speed 35 makes the Leap 15 feet.
    use(e, 'Flying Kick', foe.at);
    expect([hero.at.feet(foe.at), lost(foe) > 0, e.actions]).toEqual([5, true, 1]);
    expect(offered(e, 'Flying Kick')).toEqual([]);
  });
  test('One-inch Punch adds dice, twice as many at level 10', () => {
    for (const [level, name, dice] of [[6, 'One-inch Punch', 3], [6, 'One-inch Punch (3 actions)', 4], [10, 'One-inch Punch', 4], [10, 'One-inch Punch (3 actions)', 6]] as const) {
      const { e, foe, hero } = stage(level, ['One-inch Punch']);
      fixDice(e, needed(hero, foe));
      use(e, name, foe.at);
      expect([name, level, lost(foe)]).toEqual([name, level, dice * 6 + hero.bonus]);
    }
  });
  test('Whirling Throw and Sleeper Hold need a grabbed foe', () => {
    const { e, foe, hero } = stage(6, ['Whirling Throw'], { places: { Monk: [1, 4], foe0: [2, 4] }, d20: 19 });
    expect(offered(e, 'Whirling Throw')).toEqual([]);
    use(e, 'Grapple', foe.at);
    use(e, 'Whirling Throw', foe.at);
    const flown = foe.at.feet(sq(2, 4));
    expect(flown).toBe(Math.min(35, 10 + 5 * hero.str));
    expect(lost(foe)).toBe(hero.str + 6 * Math.trunc(flown / 10));
    const sleeper = stage(10, ['Sleeper Hold'], { d20: 20 });
    use(sleeper.e, 'Grapple', sleeper.foe.at);
    use(sleeper.e, 'Sleeper Hold', sleeper.foe.at);
    expect(sleeper.foe.level('asleep') + sleeper.foe.level('clumsy')).toBeGreaterThan(0);
  });
  test('Tiger Slash, Wolf Drag, Momentous Charge and Knockback Strike', () => {
    const tiger = stage(6, ['Tiger Stance', 'Tiger Slash'], { d20: 20 });
    use(tiger.e, 'Tiger Stance');
    use(tiger.e, 'Tiger Slash', tiger.foe.at);
    expect(tiger.foe.persistent).toEqual([{ kind: 'Bleed', dice: 1, sides: 4, flat: tiger.hero.str }]);
    expect(lost(tiger.foe)).toBe(2 * (4 * 8 + tiger.hero.bonus));
    expect(tiger.foe.at.feet(tiger.hero.at)).toBe(10);

    const wolf = stage(6, ['Wolf Stance', 'Wolf Drag'], { d20: 20 });
    use(wolf.e, 'Wolf Stance');
    use(wolf.e, 'Wolf Drag', wolf.foe.at);
    // Fatal d12: both dice grow, and one more is added after doubling.
    expect([wolf.foe.prone, lost(wolf.foe)]).toEqual([true, 2 * (2 * 12 + wolf.hero.bonus) + 12]);

    const goat = stage(6, ['Rushing Goat Stance', 'Momentous Charge'], { places: { foe0: [7, 4] }, d20: 20 });
    use(goat.e, 'Rushing Goat Stance');
    use(goat.e, 'Momentous Charge', goat.foe.at);
    expect([goat.foe.level('stunned'), goat.hero.at.feet(goat.foe.at) >= 15, lost(goat.foe)]).toEqual([1, true, 2 * (16 + goat.hero.bonus + 2)]);

    const knock = stage(10, ['Knockback Strike'], { d20: 19 });
    use(knock.e, 'Knockback Strike', knock.foe.at);
    expect([knock.e.attacks, knock.foe.at.feet(knock.hero.at) > 5]).toEqual([1, true]);
  });
  test('Dragon Roar frightens, then the next hit lands harder', () => {
    const { e, foe, hero } = stage(6, ['Dragon Stance', 'Dragon Roar'], { style: 'Dragon', d20: 5 });
    use(e, 'Dragon Stance');
    use(e, 'Dragon Roar');
    expect(foe.frightened).toBeGreaterThan(0);
    expect(offered(e, 'Dragon Roar')).toEqual([]);
    fixDice(e, needed(hero, foe));
    use(e, 'Strike', foe.at);
    expect([lost(foe), hero.level('roaring')]).toEqual([20 + hero.bonus + 4, 0]);
  });
  test('Gorilla Pound, Cobra Envenom and Blazing Streak', () => {
    const ape = stage(6, ['Gorilla Stance', 'Gorilla Pound'], { build: { trained: ['Intimidation'], increases: ['Intimidation'] }, d20: 20 });
    expect(ape.hero.has('Gorilla Pound')).toBe(true);
    use(ape.e, 'Gorilla Stance');
    use(ape.e, 'Gorilla Pound', ape.foe.at);
    expect(lost(ape.foe)).toBe(2 * (16 + ape.hero.bonus + 3 * ape.foe.frightened));

    const cobra = stage(10, ['Cobra Stance', 'Cobra Envenom'], { places: { foe0: [6, 4] }, d20: 19 });
    use(cobra.e, 'Cobra Stance');
    use(cobra.e, 'Cobra Envenom', cobra.foe.at);
    expect(cobra.foe.persistent).toEqual([{ kind: 'Poison', dice: 2, sides: 4, flat: 0 }]);
    expect(offered(cobra.e, 'Cobra Envenom')).toEqual([]);

    const flame = stage(10, ['Stoked Flame Stance', 'Blazing Streak'], { places: { foe0: [7, 4], foe1: [7, 7] }, d20: 19 });
    use(flame.e, 'Stoked Flame Stance');
    again(flame.e);
    use(flame.e, 'Blazing Streak', flame.foe.at);
    expect([lost(flame.foe) > 0, lost(flame.foes[1]) > 0, flame.e.actions]).toEqual([true, true, 0]);
  });
  test('Peafowl Stance and Strut need a monk sword', () => {
    const feats = ['Monastic Weaponry', 'Peafowl Stance', 'Peafowl Strut'], options = { style: 'Monastic Weapons', places: { foe0: [7, 4] as [number, number] }, d20: 19 };
    expect(offered(stage(10, feats, options).e, 'Peafowl Stance')).toEqual([]);
    const { e, foe, hero } = stage(10, feats, { ...options, build: { weapon: 'Temple Sword' } });
    use(e, 'Peafowl Stance');
    expect(offered(e, 'Fist Strike')).toEqual([]);
    use(e, 'Peafowl Strut', foe.at);
    expect([lost(foe) > 0, hero.at.feet(foe.at), e.actions, e.flourished]).toEqual([true, 5, 1, true]);
  });
  test('Monastic Weaponry and Monastic Archer Stance open weapons for the build', () => {
    const wields = (weapon: string, feats: string[]) => resolve('Monk', 1, { subclass: 'Monastic Weapons', feats, weapon }).build.weapon;
    expect([wields('Temple Sword', []), wields('Temple Sword', ['Monastic Weaponry'])]).toEqual([undefined, 'Temple Sword']);
    expect([wields('Longbow', []), wields('Longbow', ['Monastic Archer Stance'])]).toEqual([undefined, 'Longbow']);
    // A thrown weapon adds Strength to damage on the sheet too.
    const { sheet } = resolve('Monk', 1, { subclass: 'Monastic Weapons', feats: ['Monastic Weaponry'], weapon: 'Shuriken' });
    expect(sheet.damage).toBe(sheet.str);
  });
  test('Guarded Movement helps only against reactions to movement', () => {
    const { e, foe, hero } = stage(6, ['Guarded Movement']);
    foe.monster!.abilities.push({ name: 'Reactive Strike', kind: 'Reaction', description: '', dice: 0, sides: 0, bonus: 0, damageType: null, areaFeet: 0, saveDc: 0, saveType: null });
    for (const [moving, bonus] of [[true, 4], [false, 0]] as const) {
      foe.reaction = true;
      e.history.length = 0;
      provoke(e, hero, false, false, moving);
      expect(log(e)).toContain(`vs ${hero.ac + bonus} `);
    }
    foe.monster!.abilities.pop();
  });
  test('Shooting Stars Stance throws shuriken in a flurry', () => {
    const { e, foe, hero } = stage(2, ['Monastic Weaponry', 'Shooting Stars Stance'], { style: 'Monastic Weapons', places: { foe0: [7, 4] }, d20: 15, build: { weapon: 'Shuriken' } });
    expect(offered(e, 'Flurry of Blows')).toEqual([]);
    use(e, 'Shooting Stars Stance');
    use(e, 'Flurry of Blows', foe.at);
    // 1d4 and Strength, since a thrown weapon adds it.
    expect(lost(foe) % (4 + hero.str)).toBe(0);
    expect(lost(foe)).toBeGreaterThan(0);
  });
  test('Dancing Leaf and Crane Stance leap further, and Water Step crosses water', () => {
    const reachOf = (feats: string[], stance?: string) => {
      const { e, hero, foe } = stage(4, ['Flying Kick', ...feats], { places: { foe0: [9, 4], Monk: [4, 4] }, d20: 19 });
      if (stance) use(e, stance);
      return [hero.at.feet(foe.at), offered(e, 'Flying Kick').includes(foe.at)];
    };
    // 25 feet away: a 15-foot leap falls short by one square, a 20-foot leap does not.
    expect([reachOf([]), reachOf(['Dancing Leaf']), reachOf(['Crane Stance'], 'Crane Stance')]).toEqual([[25, false], [25, true], [25, true]]);
    const wet = (feats: string[]) => { const { e } = stage(6, feats, { places: { Monk: [4, 4], foe0: [9, 9] } }); for (let x = 0; x < 10; x++) for (const y of [2, 3]) { e.board.water.add(sq(x, y)); e.board.rough.add(sq(x, y)); } return e.moves().get(sq(4, 1))?.feet; };
    expect([wet([]), wet(['Water Step'])]).toEqual([25, 15]);
  });
  test('Winding Flow Steps, then Strides', () => {
    const { e, hero } = stage(10, ['Winding Flow']), far = Math.max(...offered(e, 'Winding Flow').map(c => c.feet(hero.at)));
    expect(far).toBeGreaterThanOrEqual(Math.max(...offered(e, 'Stride').map(c => c.feet(hero.at))));
    use(e, 'Winding Flow', sq(1, 1));
    expect([hero.at, e.actions, offered(e, 'Winding Flow')]).toEqual([sq(1, 1), 2, []]);
    again(e);
    hero.prone = true;
    use(e, 'Winding Flow', sq(4, 4));
    expect([hero.prone, hero.at]).toEqual([false, sq(4, 4)]);
  });
});

describe('qi spells', () => {
  test('Focus Points come from the feats', () => {
    expect(stage(1).m.maxFocus).toBe(0);
    expect(stage(10, ['Qi Spells (Inner Upheaval)', 'Qi Spells (Qi Rush)', 'Harmonize Self', 'Advanced Qi Spells (Qi Blast)', 'Wind Jump']).m).toMatchObject({ focus: 3, maxFocus: 3 });
  });
  test('Inner Upheaval empowers a flurry, or one Strike after a flourish', () => {
    const { e, foe, hero, m } = stage(1, ['Qi Spells (Inner Upheaval)']);
    // One less is enough with the +1 bonus.
    fixDice(e, needed(hero, foe) + 3);
    use(e, 'Inner Upheaval', foe.at);
    expect([lost(foe), m.focus, e.flourished, hero.level('attackStatus')]).toEqual([2 * (6 + 3 + 6), 0, true, 0]);
    m.focus = 1;
    e.attacks = 0;
    foe.hp = 500;
    expect(e.targetLimit('Inner Upheaval')).toBe(1);
    use(e, 'Inner Upheaval', foe.at);
    expect(lost(foe)).toBe(15);
  });
  test('Elemental Fist finds the weak spot', () => {
    const { e, foe, hero } = stage(2, ['Qi Spells (Inner Upheaval)', 'Elemental Fist']);
    afflict(e, foe, 'fireWeakness', 5, 'minute', { name: 'x' });
    fixDice(e, needed(hero, foe) - 1);
    use(e, 'Inner Upheaval', foe.at);
    expect([lost(foe), log(e).includes('Fire 6 → 11')]).toEqual([6 + 3 + 11, true]);
  });
  test('Qi Rush, Shrink the Span and Wind Jump', () => {
    const { e, hero } = stage(6, ['Qi Spells (Qi Rush)', 'Advanced Qi Spells (Shrink the Span)']);
    use(e, 'Qi Rush', sq(0, 0));
    expect([hero.at, hero.level('concealed')]).toEqual([sq(0, 0), 1]);
    use(e, 'Shrink the Span', sq(5, 0));
    expect(hero.at).toBe(sq(5, 0));
    const high = stage(10, ['Qi Spells (Qi Rush)', 'Wind Jump']);
    use(high.e, 'Wind Jump');
    expect([high.hero.level('flying'), offered(high.e, 'Wind Jump')]).toEqual([1, []]);
  });
  test('Harmonize Self, then Align Qi', () => {
    const { e, hero } = stage(6, ['Qi Spells (Qi Rush)', 'Harmonize Self', 'Align Qi']);
    hero.hp = 1;
    use(e, 'Harmonize Self');
    // 8 a rank above 1 at rank 3, then level plus Wisdom.
    expect([hero.hp, hero.reaction]).toEqual([1 + 16 + 6 + hero.wis, false]);
  });
  test('Qi Blast grows with its actions', () => {
    for (const [name, dice, actions] of [['Qi Blast', 2, 2], ['Qi Blast (2 actions)', 3, 1], ['Qi Blast (3 actions)', 4, 0]] as const) {
      const { e, foe } = stage(6, ['Qi Spells (Qi Rush)', 'Advanced Qi Spells (Qi Blast)'], { d20: 1 });
      use(e, name, foe.at);
      // A critical failure: double damage and a push of 10 feet.
      expect([name, e.actions, lost(foe), foe.at.feet(sq(4, 4)) >= 15]).toEqual([name, actions, 2 * dice * 6, true]);
    }
    expect(spellNamed('Qi Blast (2 actions)')).toMatchObject({ areaFeet: 30, heightenDice: 2 });
  });
  test('the qi stances: shadow at 10 feet and wind at 30', () => {
    const { e, foe, hero } = stage(10, ['Qi Spells (Qi Rush)', 'Clinging Shadows Initiate', 'Wild Winds Initiate'], { places: { foe0: [6, 4] }, d20: 19 });
    use(e, 'Clinging Shadows Stance');
    expect([hero.reach, offered(e, 'Grapple').includes(foe.at)]).toEqual([10, true]);
    use(e, 'Grapple', foe.at);
    expect(foe.level('restrained') + foe.level('grabbed')).toBeGreaterThan(0);
    again(e);
    foe.at = sq(4 + 5, 4);
    use(e, 'Wild Winds Stance');
    use(e, 'Flurry of Blows', foe.at);
    expect(lost(foe)).toBeGreaterThan(0);
    foe.hp = 500;
    foe.at = sq(9, 9);
    expect([offered(e, 'Strike').includes(foe.at), offered(e, 'Fist Strike')]).toEqual([false, []]);
    // +2 AC against arrows, and none against claws.
    fixDice(e, 11);
    expect([struck(e, foe, hero, 10, arrow), struck(e, foe, hero, 10)]).toEqual([1, 2]);
    fixDice(e, 12);
    expect(struck(e, foe, hero, 10, arrow)).toBe(2);
  });
});

describe('reactions', () => {
  test('are listed with their feats', () => {
    const { hero } = stage(10, ['Crane Stance', 'Stand Still', 'Crane Flutter', 'Prevailing Position']);
    expect(reactionsOf(hero).map(r => r.name)).toEqual(expect.arrayContaining(['Stand Still', 'Crane Flutter', 'Prevailing Position']));
    for (const f of FEATS.filter(x => x.className === 'Monk' && x.actionCost === 'Reaction')) {
      const unit = { ...hero, hostile: false, name: 'Monk', has: (n: string) => n === f.name } as unknown as Combatant;
      expect(reactionsOf(unit).map(r => r.name)).toContain(f.name);
    }
  });
  test('Stand Still strikes a foe that leaves, and a critical hit stops it', () => {
    const { e, foe, hero } = stage(4, ['Tiger Stance', 'Stand Still'], { d20: 20 });
    use(e, 'Tiger Stance');
    e.index = e.order.indexOf(foe);
    expect(beforeEnemy(e, foe, 'move')).toBe(true);
    expect([lost(foe), hero.reaction, e.attacks]).toEqual([2 * (16 + hero.bonus), false, 0]);
  });
  test('Deflect Projectile turns an arrow, and Projectile Snatching sends it back', () => {
    const { e, foe, hero } = stage(8, ['Deflect Projectile', 'Projectile Snatching'], { places: { foe0: [8, 4] }, d20: 10 });
    expect(struck(e, foe, hero, 8, arrow)).toBe(1);
    expect([hero.hp, hero.reaction, log(e).includes('Projectile Snatching')]).toEqual([hero.maxHp, false, true]);
    hero.reaction = true;
    expect(struck(e, foe, hero, 8, { ...arrow, name: 'Rock' })).toBe(2);
    expect(hero.reaction).toBe(true);
    // Not when off-guard.
    hero.exposed = true;
    expect(struck(e, foe, hero, 8, arrow)).toBe(2);
    expect(hero.reaction).toBe(true);
  });
  test('Crane Flutter strikes back after a miss', () => {
    const { e, foe, hero } = stage(6, ['Crane Stance', 'Crane Flutter'], { d20: 15 });
    use(e, 'Crane Stance');
    // +1 AC becomes +3, so two more is a miss.
    expect(struck(e, foe, hero, 14)).toBe(1);
    expect([hero.reaction, log(e).includes('Crane Flutter → ')]).toEqual([false, true]);
  });
  test('Rippling Spin trips whoever hits you', () => {
    const { e, foe, hero } = stage(8, ['Reflective Ripple Stance', 'Rippling Spin'], { d20: 19 });
    use(e, 'Reflective Ripple Stance');
    e.flourished = false;
    struck(e, foe, hero, 2);
    expect([foe.prone, hero.at === sq(4, 4), hero.reaction, e.attacks]).toEqual([true, false, false, 1]);
  });
  test('Prevailing Position gives up the stance when it matters', () => {
    const { e, foe, hero } = stage(10, ['Mountain Stance', 'Prevailing Position'], { style: 'Mountain', d20: 12 });
    use(e, 'Mountain Stance');
    struck(e, foe, hero, 11);
    expect([hero.stance?.name, hero.reaction]).toEqual(['Mountain Stance', true]);
    hero.hp = 20;
    struck(e, foe, hero, 11);
    expect([hero.stance, hero.reaction]).toEqual([null, false]);
  });
  test('Scattering in Spring shoves whoever misses', () => {
    const { e, foe, hero } = stage(8, ['Twisting Petal Stance', 'Scattering in Spring'], { build: { trained: ['Deception'] }, d20: 15 });
    use(e, 'Twisting Petal Stance');
    expect(struck(e, foe, hero, 14)).toBe(1);
    expect([hero.reaction, log(e).includes('Shove → ')]).toEqual([false, true]);
  });
  test('Guarded Movement adds 4 AC against reactions to moving', () => {
    const vs = (feats: string[]) => {
      const { e, hero, foe } = stage(8, feats, { places: { foe0: [5, 4] } });
      Object.defineProperty(foe, 'ability', { value: (name: string) => name === 'Reactive Strike' });
      foe.reaction = true;
      provoke(e, hero, false, false, true);
      return Number(e.history.findLast(l => /^d20 .* vs /.test(l))?.match(/vs (\d+)/)?.[1] ?? 0);
    };
    expect([vs(['Guarded Movement']) - vs([]), vs([]) > 0]).toEqual([4, true]);
  });
  test('Return Fire shoots an arrow back', () => {
    const { e, foe, hero } = stage(8, ['Monastic Archer Stance', 'Deflect Projectile', 'Return Fire'], { build: { general: ['Weapon Proficiency'], weapon: 'Shortbow' }, places: { foe0: [8, 4] }, d20: 10 });
    use(e, 'Monastic Archer Stance');
    expect(struck(e, foe, hero, 8, arrow)).toBe(1);
    expect(log(e)).toContain('Monk · Return Fire → ');
  });
  test('Inner Fire burns claws once a turn', () => {
    const { e, foe, hero } = stage(6, ['Stoked Flame Stance', 'Inner Fire']);
    use(e, 'Stoked Flame Stance');
    expect(hero.level('resistFire')).toBe(3);
    struck(e, foe, hero, 2);
    struck(e, foe, hero, 2);
    expect(lost(foe)).toBe(Math.max(1, hero.wis));
  });
});

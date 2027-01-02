import { describe, expect, it } from 'vitest';
import { resolve } from '../src/rules/character';
import { bannerAura, redirect, underBanner } from '../src/rules/commander';
import type { Combatant } from '../src/rules/combatant';
import { type Build, Encounter } from '../src/rules/encounter';
import { featsFor, validateSelection } from '../src/rules/feats';
import { cloneBattle } from '../src/rules/forecast';
import { sq } from '../src/rules/grid';
import { modeKey, reactionsOf } from '../src/rules/reactions';
import { isCaster } from '../src/rules/spells';
import { fitTactics, folioFor, folioSize, ORDER_DONE, preparedCount, TACTICS } from '../src/rules/tactics';
import { describeAction, prettyName } from '../src/view/describe';
import { fixDice, offered, scene } from './support/scene';

const PARTY = ['Commander', 'Fighter', 'Cleric', 'Rogue', 'Wizard'];
type Places = Record<string, [number, number]>;
/** A Commander with these tactics prepared, a foe to the east of them and the squad close by. */
function drill(level: number, tactics: string[], { places = {}, build = {}, d20 = 10 }: { places?: Places; build?: Partial<Build>; d20?: number } = {}) {
  const s = scene(level, { Commander: { feats: [], ...build, tactics }, Fighter: { feats: [], weapon: 'Longsword', other: 'Free hand' } }, 'Commander', { Commander: [4, 4], Fighter: [4, 5], Cleric: [3, 4], Rogue: [3, 5], Wizard: [2, 4], foe0: [6, 5], ...places }, PARTY);
  fixDice(s.e, d20);
  for (const u of s.foes) Object.assign(u, { hp: 500, maxHp: 500, reaction: false });
  for (const u of s.e.order) if (!u.hostile) u.reaction = true;
  const who = (name: string) => s.e.order.find(u => u.name === name)!;
  // The first turn has begun, as it would after initiative.
  s.e.commander.spare = 1;
  return { ...s, who, foe: s.foes[0], state: s.e.commander, lost: (t = s.foes[0]) => 500 - t.hp };
}
const names = (e: Encounter) => e.options().filter(o => o.targets.length > 0).map(o => o.name);
const orders = (e: Encounter) => names(e).filter(n => n.startsWith('Order: ')).map(n => n.slice(7));
const again = (e: Encounter) => { e.actions = 3; e.attacks = 0; e.flourished = false; };
const has = (u: Combatant, name: string) => u.effects.some(x => x.name === name);
const give = (e: Encounter, order: string, at = offered(e, `Order: ${order}`)[0]) => expect(e.act(`Order: ${order}`, at), order).toBe(true);

describe('The folio', () => {
  it('holds five tactics, and seven from level 7', () => {
    expect([1, 6, 7, 10].map(level => folioSize(level, []))).toEqual([5, 5, 7, 7]);
    expect([1, 6, 7, 10].map(level => preparedCount(level, []))).toEqual([3, 3, 4, 4]);
    expect(folioSize(8, ['Tactical Expansion', 'Tactical Expansion (Again)'])).toBe(11);
    expect(preparedCount(8, ['Efficient Preparation'])).toBe(5);
    for (let level = 1; level <= 10; level++) expect(folioFor(level, [])).toHaveLength(folioSize(level, []));
  });
  it('takes expert tactics from level 7, and only two without more feats', () => {
    const expert = TACTICS.filter(t => t.kind === 'Expert').map(t => t.name);
    expect(fitTactics(6, [], expert).kept).toEqual([]);
    expect(fitTactics(7, [], expert).kept).toHaveLength(2);
    expect(fitTactics(8, ['Tactical Expansion'], expert).kept).toHaveLength(4);
    expect(resolve('Commander', 3, { feats: [], tactics: ['Strike Hard!', 'Strike Hard!', 'Alley-oop', 'Nonsense'] }).build.tactics).toEqual(['Strike Hard!']);
    expect(resolve('Commander', 3, { feats: [], tactics: ['Strike Hard!', 'Strike Hard!', 'Alley-oop', 'Nonsense'] }).errors).toHaveLength(3);
  });
  it('comes with a description for every tactic', () => {
    const { e, hero } = drill(7, []);
    for (const t of TACTICS) { expect(describeAction(e, hero, t.name)).toBe(t.text); expect(t.source).toMatch(/pg\. \d+$/); }
  });
});

describe('The chassis', () => {
  it('has a fighting class’s numbers, led by Intelligence', () => {
    const { sheet } = resolve('Commander', 1, { feats: [] });
    expect(sheet.maxHp).toBe(8 + 8 + sheet.con);
    expect(sheet.int).toBe(4);
    expect(sheet.classDc).toBe(10 + 3 + 4);
    expect(sheet.loadout.weapon.name).toBe('Longsword');
    expect(isCaster('Commander')).toBe(false);
  });
  it('learns more from its schooling feats', () => {
    const plain = resolve('Commander', 8, { feats: [] }), taught = resolve('Commander', 8, { feats: ["Officer's Education", "Officer's Medical Training"] });
    const count = (r: typeof plain) => Object.values(r.sheet.ranks).filter(n => n! > 0).length;
    expect(count(taught)).toBeGreaterThan(count(plain));
    expect(taught.sheet.ranks.Medicine).toBeGreaterThan(0);
    expect(taught.sheet.extras).toContain('Battle Medicine');
  });
});

describe('Tactics', () => {
  it('lend a Strike to a squadmate, without touching the Commander’s attacks', () => {
    const { e, who, state, lost } = drill(1, ['Strike Hard!'], { places: { foe0: [5, 5] }, d20: 15 });
    who('Fighter').reaction = false;
    expect(names(e)).toContain('Strike Hard!');
    expect(e.act('Strike Hard!', sq(4, 4))).toBe(true);
    expect([e.actions, e.attacks]).toEqual([1, 0]);
    expect(orders(e)).toContain('Fighter, Strike');
    give(e, 'Fighter, Strike');
    expect(lost()).toBeGreaterThan(0);
    // The reaction that the Commander grants was used, and the tactic is over.
    expect([state.spare, state.drill, e.attacks, e.active.name]).toEqual([0, null, 0, 'Commander']);
  });
  it('reach each squadmate once a round', () => {
    const { e, hero, who } = drill(1, ['Strike Hard!', 'Gather to Me!'], { places: { foe0: [5, 5], Fighter: [4, 5], Cleric: [15, 8] } });
    e.act('Strike Hard!', hero.at);
    give(e, 'Fighter, Strike');
    expect(e.act('Gather to Me!', hero.at)).toBe(true);
    expect(orders(e)).not.toContain('Fighter, Stride');
    give(e, 'Rogue, Stride');
    expect(who('Rogue').reaction).toBe(false);
    expect(e.act(ORDER_DONE, hero.at)).toBe(true);
    expect(orders(e)).toEqual([]);
  });
  it('only offer orders until the tactic is finished', () => {
    const { e, hero } = drill(1, ['Gather to Me!']);
    e.act('Gather to Me!', hero.at);
    expect(names(e).every(n => n.startsWith('Order: '))).toBe(true);
    e.act(ORDER_DONE, hero.at);
    expect(names(e)).toContain('Stride');
    // Ending the turn in the middle of one finishes it too.
    again(e);
    e.commander.answered.clear();
    e.act('Gather to Me!', hero.at);
    e.endTurn();
    expect(e.commander.drill).toBeNull();
  });
  it('pin a foe between those who step beside it', () => {
    const { e, hero, foe, state } = drill(1, ['Pincer Attack'], { places: { foe0: [5, 7] } });
    e.act('Pincer Attack', hero.at);
    give(e, 'Fighter, Step', sq(4, 6));
    give(e, 'Rogue, Step', sq(3, 6));
    e.act(ORDER_DONE, hero.at);
    expect(state.pins.get(foe.id)).toHaveLength(1);
  });
  it('trip a foe that two runners end up beside', () => {
    const { e, hero, foe } = drill(1, ['Tactical Takedown'], { places: { foe0: [6, 5] }, d20: 2 });
    e.act('Tactical Takedown', hero.at);
    give(e, 'Fighter, Stride', sq(5, 5));
    e.commander.spare = 1;
    give(e, 'Rogue, Stride', offered(e, 'Order: Rogue, Stride').find(at => at.feet(foe.at) <= 5));
    if (e.commander.drill) give(e, 'Commander, Topple', foe.at);
    expect(foe.prone).toBe(true);
  });
  it('follow a successful Shove with a Strike', () => {
    const { e, hero, foe, lost } = drill(1, ['Double Team'], { places: { foe0: [5, 5], Fighter: [4, 5], Rogue: [7, 4] }, d20: 19 });
    e.act('Double Team', hero.at);
    give(e, 'Fighter, Shove', foe.at);
    expect(orders(e)).toContain('Rogue, Strike');
    give(e, 'Rogue, Strike', foe.at);
    expect(lost()).toBeGreaterThan(0);
  });
  it('frighten whoever a Demoralizing Charge hits', () => {
    const { e, hero, foe } = drill(7, ['Demoralizing Charge'], { places: { foe0: [8, 5] } });
    fixDice(e, 19);
    e.act('Demoralizing Charge', hero.at);
    give(e, 'Fighter, Stride', sq(7, 5));
    e.roll = (sides, count = 1) => (sides === 20 ? 19 : sides * count);
    give(e, 'Fighter, Strike', foe.at);
    e.roll = (sides, count = 1) => (sides === 20 ? 2 : sides * count);
    e.act(ORDER_DONE, hero.at);
    expect(foe.frightened).toBeGreaterThan(0);
  });
  it('let a spell finish what a Trip began, at a price', () => {
    const { e, hero, foe, who } = drill(7, ['Slip and Sizzle'], { places: { foe0: [5, 5] }, d20: 19 });
    e.act('Slip and Sizzle', hero.at);
    give(e, 'Fighter, Trip', foe.at);
    expect(foe.prone).toBe(true);
    const spells = orders(e).filter(n => n.startsWith('Wizard, '));
    expect(spells.length).toBeGreaterThan(0);
    const wizard = who('Wizard'), slots = JSON.stringify(wizard.slots), spell = spells.find(n => / R\d$/.test(n))!;
    wizard.reaction = true;
    give(e, spell, foe.at);
    expect(JSON.stringify(wizard.slots)).not.toBe(slots);
    expect(wizard.level('slowed')).toBe(1);
    expect([e.active.name, e.actions]).toEqual(['Commander', 1]);
  });
  it('are refused when nobody could answer, or the banner is not at hand', () => {
    const { e } = drill(4, ['Strike Hard!', 'Gather to Me!'], { places: { foe0: [5, 5] }, build: { feats: ['Plant Banner'] } });
    e.act('Plant Banner', sq(4, 4));
    again(e);
    expect(names(e)).not.toContain('Strike Hard!');
    expect(names(e)).toContain('Gather to Me!');
  });
  it('can be looked at without changing anything, and copied halfway', () => {
    const { e, hero } = drill(8, ['Strike Hard!', 'Slip and Sizzle', 'Gather to Me!', 'Pincer Attack'], { places: { foe0: [5, 5] } });
    const before = JSON.stringify([e.actions, e.attacks, e.index, e.order.map(u => [u.hp, u.reaction, u.slots, u.effects.length]), e.history.length, e.commands.length]);
    e.options();
    expect(JSON.stringify([e.actions, e.attacks, e.index, e.order.map(u => [u.hp, u.reaction, u.slots, u.effects.length]), e.history.length, e.commands.length])).toBe(before);
    e.act('Pincer Attack', hero.at);
    const copy = cloneBattle(e);
    give(copy, 'Fighter, Step');
    expect(copy.commander.drill!.deeds).toHaveLength(1);
    expect(e.commander.drill!.deeds).toHaveLength(0);
  });
});

describe('The banner', () => {
  it('helps allies within 30 feet, and 40 when planted', () => {
    const { e, hero, who } = drill(1, [], { places: { Commander: [1, 4], Fighter: [7, 4], Rogue: [9, 4] }, build: { feats: ['Plant Banner'] } });
    expect([underBanner(e, who('Fighter')), underBanner(e, who('Rogue'))]).toEqual([true, false]);
    e.act('Plant Banner', hero.at);
    expect(underBanner(e, who('Rogue'))).toBe(true);
    expect(who('Rogue').tempHp).toBe(4);
    expect(bannerAura(e).length).toBeGreaterThan(0);
    // Tied to the weapon, it leaves the Commander with their fists.
    expect(hero.weapon!.name).not.toBe('Longsword');
    e.act('Retrieve Banner', hero.at);
    expect(hero.weapon!.name).toBe('Longsword');
  });
  it('can stand on a pole of its own', () => {
    const { e, hero } = drill(1, [], { build: { feats: ['Plant Banner'], other: 'Banner' } });
    expect(hero.carries).toBe(true);
    e.act('Plant Banner', hero.at);
    expect([hero.weapon!.name, hero.carries]).toEqual(['Longsword', false]);
  });
  it('heals once', () => {
    const { e, hero, who } = drill(8, [], { build: { feats: ['Rallying Banner'] } });
    who('Fighter').hp = 1;
    expect(e.act('Rallying Banner', hero.at)).toBe(true);
    expect(who('Fighter').hp).toBe(25);
    expect(names(e)).not.toContain('Rallying Banner');
  });
});

describe('Feats', () => {
  it('are all legal to take, and say what they do', () => {
    const { e, hero } = drill(10, []);
    for (const feat of featsFor('Commander', 10)) {
      const needs: string[] = [];
      for (let next = [feat]; next.length > 0;) next = next.flatMap(f => f.requiredFeats.map(r => featsFor('Commander', 10).find(x => r.split('|').includes(x.name))!)).filter(f => !needs.includes(f.name) && needs.push(f.name));
      expect(validateSelection('Commander', 10, [...needs, feat.name], '', resolve('Commander', 10, { feats: [] }).sheet.ranks).errors, feat.name).toEqual([]);
      if (feat.effect.grantsAction) expect(describeAction(e, hero, feat.effect.grantsAction), feat.name).not.toBe('');
    }
  });
  it('open a foe to the next ally', () => {
    const { e, foe, state, who } = drill(10, [], { places: { foe0: [5, 5] }, build: { feats: ['Set-up Strike', 'Targeting Strike'] }, d20: 15 });
    expect(e.act('Set-up Strike', foe.at)).toBe(true);
    expect([state.open.has(foe.id), state.marked.has(foe.id)]).toEqual([true, true]);
    e.index = e.order.indexOf(who('Fighter'));
    again(e);
    e.act('Strike', foe.at);
    expect([state.open.has(foe.id), state.marked.has(foe.id)]).toEqual([false, false]);
  });
  it('change places with an ally under attack', () => {
    const { e, hero, who, foe } = drill(2, [], { places: { foe0: [5, 5], Fighter: [4, 5] }, build: { feats: ['Defensive Swap'] } });
    expect(reactionsOf(hero).map(r => r.name)).toContain('Defensive Swap');
    e.setMode(modeKey('Commander', 'Defensive Swap'), 'Always React');
    const blow = foe.monster!.attacks[0], [mine, theirs] = [hero.at, who('Fighter').at];
    expect(redirect(e, foe, who('Fighter'), blow)).toBe(hero);
    expect([hero.at, who('Fighter').at, hero.reaction]).toEqual([theirs, mine, false]);
    // Once the reaction is spent, the blow lands where it was aimed.
    expect(redirect(e, foe, who('Fighter'), blow)).toBe(who('Fighter'));
  });
  it('shows orders as players read them', () => {
    expect([prettyName('Order: Fighter, Strike'), prettyName('Order: Wizard, Fireball R3'), prettyName(ORDER_DONE)]).toEqual(['Fighter: Strike', 'Wizard: Fireball, rank 3', 'Finish the tactic']);
  });
  it('harden the squad against blows', () => {
    const { e, hero, who } = drill(8, [], { build: { feats: ['Defiant Banner'] } });
    e.act('Defiant Banner', hero.at);
    expect(has(who('Fighter'), 'Defiant Banner')).toBe(true);
    expect(who('Fighter').level('resistPhysical')).toBe(hero.int);
  });
});

import { describe, expect, it } from 'vitest';
import { completeBuild, openChoices, resolve } from '../src/rules/character';
import { attackPenalty } from '../src/rules/checks';
import { adjust, provoke } from '../src/rules/combat';
import type { Combatant } from '../src/rules/combatant';
import { speaksCommon } from '../src/rules/defenses';
import { afflict, ignite, layZone } from '../src/rules/effects';
import { type Build, Encounter } from '../src/rules/encounter';
import { featsFor, validateSelection } from '../src/rules/feats';
import { sq } from '../src/rules/grid';
import { knowledgeMod, knowledgeSkill } from '../src/rules/knowledge';
import { skillMod } from '../src/rules/maneuvers';
import { isPrey, RANGER_SPELLS } from '../src/rules/ranger';
import { getPrepared, spellNamed } from '../src/rules/spells';
import { hiddenFrom } from '../src/rules/stealth';
import { categoryOf, describeAction } from '../src/view/describe';
import { fixDice, offered, scene } from './support/scene';

const PARTY = ['Ranger', 'Fighter', 'Cleric', 'Rogue', 'Wizard'];
const at = (t: Combatant) => t.at;
type Places = Record<string, [number, number]>;
/** A Ranger beside the first foe, with the hunt already on unless told otherwise. */
function hunt(level: number, build: Partial<Build>, { places = {}, hunted = true, d20 = 10 }: { places?: Places; hunted?: boolean; d20?: number } = {}) {
  const s = scene(level, { Ranger: { feats: [], ...build } }, 'Ranger', { Ranger: [4, 4], foe0: [5, 4], ...places }, PARTY);
  fixDice(s.e, d20);
  // Plenty of Hit Points, so that numbers can be read from what is lost, and nobody strikes back.
  for (const u of s.foes) Object.assign(u, { hp: 500, maxHp: 500, reaction: false });
  if (hunted) { s.e.act('Hunt Prey', at(s.foes[0])); s.e.actions = 3; }
  return { ...s, prey: s.foes[0], lost: (t = s.foes[0]) => 500 - t.hp };
}
/** The modifiers of every d20 since a point in the log. */
const mods = (e: Encounter, from = 0): number[] => e.history.slice(from).flatMap(l => l.match(/^d20 \d+ ([+-]\d+) =/)?.[1] ?? []).map(Number);
const BOW = { weapon: 'Composite Shortbow', other: 'Both hands' }, BLADES = { weapon: 'Shortsword', other: 'Shortsword' };
const flurry = { subclass: 'Flurry', ...BLADES }, precision = { subclass: 'Precision', ...BOW }, outwit = { subclass: 'Outwit', ...BLADES };
/** A foe of a kind, wherever the level has one. */
const kinds = (level: number, species: string, variant = 0) => new Encounter(level, 1n, {}, PARTY, 'Moderate', variant).order.some(u => u.monster?.speciesName === species);

describe('Hunt Prey', () => {
  it('marks one prey at a time and shows on it', () => {
    const { e, hero, foes, prey } = hunt(3, flurry, { places: { foe1: [6, 6] } });
    expect(prey.effects.some(x => x.name === 'Hunted Prey')).toBe(true);
    expect(e.history).toContain(`Ranger · Hunt Prey → ${prey.name}`);
    expect(offered(e, 'Hunt Prey')).not.toContain(at(prey));
    e.act('Hunt Prey', at(foes[1]));
    expect(e.actions).toBe(2);
    expect([isPrey(hero, prey), isPrey(hero, foes[1])]).toEqual([false, true]);
  });
  it('ignores the penalty of the second range increment only', () => {
    const { e, hero, prey } = hunt(1, { ...precision, weapon: 'Dagger', other: 'Dagger' }, { places: { foe0: [7, 4] }, hunted: false });
    const throwAt = (x: number) => { prey.at = sq(x, 4); e.actions = 3; e.attacks = 0; const from = e.history.length; e.act('Throw Dagger', at(prey)); return mods(e, from)[0] - hero.attack; };
    expect([throwAt(6), throwAt(7), throwAt(9)]).toEqual([0, -2, -4]);
    e.actions = 3; e.act('Hunt Prey', at(prey));
    expect([throwAt(6), throwAt(7), throwAt(9)]).toEqual([0, 0, -4]);
  });
  it('is no use to anyone else', () => {
    const { e, prey } = hunt(5, flurry);
    expect(isPrey(e.order.find(u => u.name === 'Fighter')!, prey)).toBe(false);
  });
});

describe('Flurry', () => {
  it('softens the multiple attack penalty to 3 and 6, or 2 and 4 with an agile weapon', () => {
    for (const [weapon, steps] of [['Longsword', [0, -3, -6]], ['Shortsword', [0, -2, -4]]] as const) {
      const { e, hero, prey } = hunt(4, { subclass: 'Flurry', weapon, other: 'Free hand' });
      const from = e.history.length;
      for (let i = 0; i < 3; i++) e.act('Strike', at(prey));
      expect(mods(e, from).map(m => m - hero.attack)).toEqual(steps);
    }
  });
  it('does nothing against anyone else', () => {
    const { e, hero, foes } = hunt(4, { subclass: 'Flurry', weapon: 'Longsword', other: 'Free hand' }, { places: { foe1: [4, 5] } });
    const from = e.history.length;
    e.act('Strike', at(foes[1])); e.act('Strike', at(foes[1]));
    expect(mods(e, from).map(m => m - hero.attack)).toEqual([0, -5]);
  });
  it('also covers Athletics', () => {
    const { e, hero, prey } = hunt(4, { subclass: 'Flurry', weapon: 'Longsword', other: 'Free hand' });
    e.attacks = 1;
    const from = e.history.length;
    e.act('Trip', at(prey));
    expect(mods(e, from)[0]).toBe(skillMod(e, hero, 'Athletics', true) - 3);
  });
});

describe('Precision', () => {
  it('adds 1d8 to the first hit each round, doubled on a critical hit', () => {
    const { e, hero, prey } = hunt(3, precision, { d20: 15 });
    const plain = hero.sides * hero.dice + hero.bonus, hits: number[] = [];
    prey.at = sq(6, 4);
    const strike = (d20: number) => { fixDice(e, d20); const before = prey.hp; e.act('Strike', at(prey)); hits.push(before - prey.hp); };
    strike(15); strike(19);
    expect(hits).toEqual([plain + 8, plain]);
    e.round++; e.actions = 3; e.attacks = 0;
    prey.effects = prey.effects.filter(x => x.name === 'Hunted Prey');
    strike(20);
    expect(hits[2]).toBe((plain + 8) * 2 + 10);
  });
  it('is kept for the prey', () => {
    const { e, hero, foes, lost } = hunt(3, precision, { places: { foe1: [4, 7] }, d20: 10 });
    e.act('Strike', at(foes[1]));
    expect(lost(foes[1])).toBe(hero.sides * hero.dice + hero.bonus);
  });
});

describe('Outwit', () => {
  it('gives +2 to skills and Recall Knowledge, and +1 AC', () => {
    const { e, hero, prey, foes } = hunt(5, outwit, { places: { foe1: [4, 5] } });
    let from = e.history.length;
    e.act('Demoralize', at(prey));
    const base = skillMod(e, hero, 'Intimidation'), first = mods(e, from)[0];
    from = e.history.length;
    e.act('Demoralize', at(foes[1]));
    const mute = (t: Combatant) => (speaksCommon(t.monster!.speciesName) || hero.has('Intimidating Glare') ? 0 : 4);
    expect([first, mods(e, from)[0]]).toEqual([base + 2 - mute(prey), base - mute(foes[1])]);
    const known = knowledgeMod(e, hero, prey);
    e.actions = 3;
    e.act('Hunt Prey', at(foes[1]));
    expect(known - knowledgeMod(e, hero, prey)).toBe(2);
    e.act('Hunt Prey', at(prey));

    e.index = e.order.indexOf(prey); e.actions = 3;
    from = e.history.length;
    prey.at = sq(5, 4);
    const nobody = e.order.filter(u => !u.hostile && u !== hero);
    nobody.forEach(u => { u.hp = 0; });
    e.enemyStep();
    expect(e.history.slice(from).some(l => l.startsWith('d20') && l.includes(`vs ${hero.ac + 1} `))).toBe(true);
  });
  it('counts against Reactive Strikes too', () => {
    const { e, hero, prey } = hunt(5, outwit);
    Object.assign(prey, { ability: (name: string) => (name === 'Reactive Strike' ? {} : undefined), reaction: true });
    const from = e.history.length;
    provoke(e, hero, false);
    expect(e.history.slice(from).find(l => l.startsWith('d20'))).toContain(`vs ${hero.ac + 1} `);
  });
});

describe('Class features', () => {
  it('level 5: critical specialization against the prey', () => {
    for (const [level, hunted, open] of [[4, true, false], [5, true, true], [5, false, false]] as const) {
      const { e, prey } = hunt(level, flurry, { hunted, d20: 20 });
      e.act('Strike', at(prey));
      expect(prey.level('offGuard') > 0, `${level} ${hunted}`).toBe(open);
    }
  });
  it("level 9: Nature's Edge finds foes in difficult terrain off-guard", () => {
    const ac = (level: number, swamped: boolean) => {
      const { e, prey } = hunt(level, { ...precision }, { places: { foe0: [7, 4] } });
      e.identify(prey);
      if (swamped) e.board.rough.add(prey.at);
      const from = e.history.length;
      e.act('Strike', at(prey));
      return Number(e.history.slice(from).find(l => l.startsWith('d20'))!.match(/vs (\d+)/)![1]) - prey.ac;
    };
    expect([ac(9, false), ac(9, true), ac(8, true)]).toEqual([0, -2, 0]);
  });
});

describe('Suggested builds', () => {
  it('are legal and complete at every level, and set up', () => {
    for (const subclass of ['Flurry', 'Precision', 'Outwit']) for (let level = 1; level <= 10; level++) {
      const build = completeBuild('Ranger', level, { subclass }, null), where = `${subclass} ${level}`;
      expect(resolve('Ranger', level, build).errors, where).toEqual([]);
      expect(Object.values(openChoices('Ranger', level, build)), where).toEqual([0, 0, 0, 0]);
      expect(new Encounter(level, 1n, { Ranger: build }, PARTY).order.some(u => u.name === 'Ranger')).toBe(true);
    }
  });
  it('need Initiate Warden, in any form, for better warden spells', () => {
    const legal = (...feats: string[]) => validateSelection('Ranger', 4, feats, 'Flurry').valid;
    expect(legal('Advanced Warden (Soothing Mist)')).toBe(false);
    expect(legal('Initiate Warden (Slime Spit)', 'Advanced Warden (Soothing Mist)')).toBe(true);
  });
  it('explain every feat and action', () => {
    const hero = hunt(10, flurry).hero, { e } = hunt(10, flurry);
    for (const name of ['Hunt Prey', 'Claws Strike', 'Jaws Strike', 'Haft Strike', "Hunter's Luck", ...featsFor('Ranger', 10).flatMap(f => f.effect.grantsAction ?? []), ...RANGER_SPELLS.map(s => s.name)]) expect(describeAction(e, hero, name), name).not.toBe('');
    for (const name of ['Twin Takedown', 'Hunted Shot', "Hunter's Aim", 'Deadly Aim', 'Penetrating Shot', 'Haft Strike', 'Haft Beatdown', 'Skirmish Strike', 'Claws Strike']) expect(categoryOf(name), name).toBe('Attack');
    for (const f of featsFor('Ranger', 10)) { const spell = f.name.match(/ Warden \((.+)\)$/)?.[1].replace("'", '’'); if (spell && spell !== 'Hunter’s Luck' && spell !== 'Animal Feature') expect(spellNamed(spell), f.name).toBeDefined(); }
  });
});

describe('Two attacks for one action', () => {
  it('Twin Takedown strikes with both weapons, combines damage and is a flourish', () => {
    const { e, hero, prey, lost } = hunt(4, { ...flurry, feats: ['Twin Takedown'] }, { d20: 15 });
    const from = e.history.length;
    expect(e.act('Twin Takedown', at(prey))).toBe(true);
    expect(mods(e, from).map(m => m - hero.attack)).toEqual([0, -2]);
    const each = hero.sides * hero.dice + hero.bonus;
    expect(lost()).toBe(each * 2);
    expect(e.history.filter(l => l.startsWith(`${prey.name} −`)).length).toBe(1);
    expect([e.actions, e.attacks]).toEqual([2, 2]);
    expect(offered(e, 'Twin Takedown')).toEqual([]);
  });
  it('Twin Takedown needs prey and two weapons', () => {
    expect(offered(hunt(4, { ...flurry, feats: ['Twin Takedown'] }, { hunted: false }).e, 'Twin Takedown')).toEqual([]);
    expect(offered(hunt(4, { ...precision, feats: ['Twin Takedown'] }).e, 'Twin Takedown')).toEqual([]);
  });
  it('Hunted Shot shoots twice, with Precision once', () => {
    const { e, hero, prey, lost } = hunt(4, { ...precision, feats: ['Hunted Shot'] }, { places: { foe0: [8, 4] }, d20: 17 });
    const from = e.history.length;
    e.act('Hunted Shot', at(prey));
    expect(mods(e, from).map(m => m - hero.attack)).toEqual([0, -5]);
    expect(lost()).toBe(2 * (hero.sides * hero.dice + hero.bonus) + 8);
  });
  it('Haft Striker Stance makes a second weapon of the haft', () => {
    const { e, hero, prey, lost } = hunt(4, { subclass: 'Flurry', weapon: 'Maul', other: 'Both hands', start: { str: 4, dex: 1, con: 2, int: 0, wis: 1, cha: 1 }, feats: ['Haft Striker Stance', 'Twin Takedown'], weaponRunes: [] }, { d20: 15 });
    expect(offered(e, 'Twin Takedown')).toEqual([]);
    e.act('Haft Striker Stance', at(hero));
    const from = e.history.length;
    e.act('Twin Takedown', at(prey));
    expect(mods(e, from).map(m => m - hero.attack)).toEqual([0, -2]);
    expect(lost()).toBe(2 * 12 + hero.bonus + 2 * 4 + hero.str);
    const before = prey.hp;
    e.attacks = 0;
    e.act('Haft Strike', at(prey));
    expect(before - prey.hp).toBe(2 * 4 + hero.str);
  });
  it('Haft Beatdown raises the penalty once per pair', () => {
    const { e, hero, prey } = hunt(10, { subclass: 'Flurry', weapon: 'Maul', other: 'Both hands', start: { str: 4, dex: 1, con: 2, int: 0, wis: 1, cha: 1 }, feats: ['Haft Striker Stance', 'Haft Beatdown'] });
    e.act('Haft Striker Stance', at(hero));
    e.actions = 3;
    const from = e.history.length;
    expect(e.act('Haft Beatdown', at(prey))).toBe(true);
    expect(mods(e, from).filter((_, i) => i < 9).map(m => m - hero.attack)).toEqual([0, 0, -6, -4]);
    e.actions = 3;
    expect(offered(e, 'Haft Beatdown')).toEqual([]);
  });
});

describe('Shooting', () => {
  it("Hunter's Aim gives +2 and ignores cover from creatures and concealment", () => {
    const { e, hero, prey } = hunt(4, { ...precision, feats: ["Hunter's Aim"] }, { places: { foe0: [8, 4], foe1: [6, 4] } });
    e.identify(prey);
    afflict(e, prey, 'concealed', 1, 'battle');
    const from = e.history.length;
    e.act("Hunter's Aim", at(prey));
    expect(mods(e, from)[0]).toBe(hero.attack + 2);
    expect(e.history.slice(from).join()).not.toContain('flat check');
    expect(e.history.slice(from).find(l => l.startsWith('d20'))).toContain(`vs ${prey.ac} `);
    expect(e.actions).toBe(1);
  });
  it('Deadly Aim trades 2 to hit for 4 damage', () => {
    const { e, hero, prey, lost } = hunt(8, { ...precision, feats: ['Deadly Aim'] }, { places: { foe0: [8, 4] }, d20: 15 });
    const from = e.history.length;
    e.act('Deadly Aim', at(prey));
    expect(mods(e, from)[0]).toBe(hero.attack - 2);
    expect(lost()).toBe(hero.sides * hero.dice + hero.bonus + 8 + 4);
  });
  it('Penetrating Shot hits the foe in the way and the prey with one roll', () => {
    const { e, hero, prey, foes, lost } = hunt(10, { ...precision, feats: ['Penetrating Shot', 'Initiate Warden (Gravity Weapon)'] }, { places: { foe0: [8, 4], foe1: [6, 4], foe2: [4, 8] }, d20: 14 });
    expect(offered(e, 'Penetrating Shot')).toEqual([at(foes[1])]);
    e.act('Gravity Weapon', at(hero));
    e.actions = 3;
    e.act('Penetrating Shot', at(foes[1]));
    const plain = hero.sides * hero.dice + hero.bonus + 4;
    expect([lost(foes[1]), lost(prey)]).toEqual([adjust(e, foes[1], 'Physical', plain), adjust(e, prey, 'Physical', plain + 8)]);
    expect(e.attacks).toBe(2);
  });
  it('Far Shot doubles range increments', () => {
    expect(hunt(4, { ...precision, feats: ['Far Shot'] }).hero.rangeIncrement).toBe(120);
    const { e, hero, prey } = hunt(4, { ...flurry, weapon: 'Dagger', other: 'Dagger', feats: ['Far Shot', 'Quick Draw'] }, { places: { foe0: [8, 4] }, hunted: false });
    expect(e.options().find(o => o.name === 'Throw Dagger')!.cost).toBe(1);
    const from = e.history.length;
    e.act('Throw Dagger', at(prey));
    expect(mods(e, from)[0]).toBe(hero.attack);
  });
});

describe('Moving and guarding', () => {
  it('Skirmish Strike strikes then Steps, or Steps then strikes', () => {
    const near = hunt(6, { ...flurry, feats: ['Skirmish Strike'] });
    near.e.act('Skirmish Strike', at(near.prey));
    expect(near.e.freeStep).toBe(true);
    const far = hunt(6, { ...flurry, feats: ['Skirmish Strike'] }, { places: { foe0: [6, 4] } });
    expect(far.e.act('Skirmish Strike', at(far.prey))).toBe(true);
    expect(far.hero.at.feet(far.prey.at)).toBe(5);
    expect(far.e.freeStep).toBe(false);
  });
  it('Favored Terrain ignores the map’s difficult terrain but not magic', () => {
    const reach = (feats: string[], magic: boolean) => {
      const { e } = hunt(2, { ...flurry, feats }, { places: { Ranger: [1, 4], foe0: [9, 9] }, hunted: false });
      for (let y = 0; y < 10; y++) for (const x of [2, 3, 4, 5, 6]) e.board.rough.add(sq(x, y));
      if (magic) layZone(e, { name: 'Web', squares: e.board.cells().filter(c => c.x >= 2 && c.x <= 6), owner: e.active.id, turns: 10, rough: 5 });
      return e.moves().get(sq(4, 4))?.feet;
    };
    expect([reach([], false), reach(['Favored Terrain'], false), reach(['Favored Terrain'], true)]).toEqual([undefined, 15, undefined]);
  });
  it('Twin Parry adds AC, and Twin Riposte answers a critical miss', () => {
    const { e, hero, prey, lost } = hunt(10, { ...flurry, feats: ['Twin Parry', 'Twin Riposte'] });
    const before = hero.ac;
    e.act('Twin Parry', at(hero));
    expect(hero.ac).toBe(before + 1);
    e.order.filter(u => !u.hostile && u !== hero).forEach(u => { u.hp = 0; });
    e.modes.set('Ranger:Twin Riposte', 'Always React');
    e.index = e.order.indexOf(prey); e.actions = 1;
    fixDice(e, 1);
    // The enemy rolls a 1, then the answer rolls well.
    const dice = [1, 18]; e.roll = (sides, count = 1) => (sides === 20 ? dice.shift() ?? 10 : sides * count);
    prey.at = sq(5, 4);
    e.enemyStep();
    expect(e.history).toContain(`Ranger · Twin Riposte → ${prey.name}`);
    expect(lost()).toBeGreaterThan(0);
    expect(hero.reaction).toBe(false);
  });
});

describe('Disrupt Prey', () => {
  const flee = (build: Partial<Build>, d20: number, foe: [number, number] = [5, 4]) => {
    const s = hunt(6, build, { places: { foe0: foe }, d20 });
    s.e.modes.set('Ranger:Disrupt Prey', 'Always React');
    s.e.index = s.e.order.indexOf(s.prey); s.e.actions = 3;
    s.prey.at = sq(...foe);
    s.e.act('Stride', [...s.e.moves().keys()][0]);
    return s;
  };
  it('strikes the prey as it moves, and stops it on a critical hit', () => {
    const miss = flee({ ...flurry, feats: ['Disrupt Prey'] }, 14), stop = flee({ ...flurry, feats: ['Disrupt Prey'] }, 20);
    expect(miss.e.history).toContain(`Ranger · Disrupt Prey → ${miss.prey.name}`);
    expect(miss.prey.at).not.toBe(sq(5, 4));
    expect([stop.prey.at, stop.e.actions]).toEqual([sq(5, 4), 2]);
    expect(stop.e.history).toContain(`${stop.prey.name} · Action disrupted`);
    expect(stop.hero.reaction).toBe(false);
  });
  it('needs Snap Shot to use a bow, and only on an adjacent foe', () => {
    const used = (feats: string[], foe?: [number, number]) => flee({ ...precision, feats }, 14, foe).e.history.some(l => l.includes('Disrupt Prey'));
    expect([used(['Disrupt Prey']), used(['Disrupt Prey', 'Snap Shot']), used(['Disrupt Prey', 'Snap Shot'], [6, 4])]).toEqual([false, true, false]);
  });
});

describe('Knowing the prey', () => {
  it('Monster Hunter and Monster Warden help the next attack and defence once', () => {
    const { e, hero, prey } = hunt(3, { ...outwit, feats: ['Monster Hunter', 'Monster Warden'] }, { d20: 20 });
    expect(e.knows(prey)).toBe(true);
    const from = e.history.length;
    fixDice(e, 10);
    e.act('Strike', at(prey)); e.attacks = 0; e.act('Strike', at(prey));
    expect(mods(e, from).map(m => m - hero.attack)).toEqual([1, 0]);
    expect(prey.from('studied', e.order.find(u => u.name === 'Fighter')!)).toBe(true);
    e.order.filter(u => !u.hostile && u !== hero).forEach(u => { u.hp = 0; });
    const armor = hero.ac;
    prey.screeched = true;
    e.index = e.order.indexOf(prey); e.actions = 3;
    const swing = () => { const start = e.history.length; e.attacks = 0; e.actions = 3; e.enemyStep(); return e.history.slice(start).find(l => l.startsWith('d20') && l.includes(' vs '))!; };
    expect(swing()).toContain(`vs ${armor + 2} `);
    expect(swing()).toContain(`vs ${hero.ac + 1} `);
  });
  it('an ordinary success only counts with Master Monster Hunter, who always uses Nature', () => {
    const studied = (feats: string[]) => { const s = hunt(10, { ...outwit, feats }, { d20: 12 }); return { n: s.e.ranger.studied.size, skill: knowledgeSkill(s.prey, s.hero), degree: s.e.history.find(l => l.startsWith('d20')) }; };
    const plain = studied(['Monster Hunter']), master = studied(['Monster Hunter', 'Master Monster Hunter']);
    expect(master.skill).toBe('Nature');
    expect(master.degree).toMatch(/Success/);
    expect(master.n).toBe(1);
    if (!plain.degree!.includes('Critical')) expect(plain.n).toBe(0);
  });
  it('Additional Recollection moves on to an unknown foe', () => {
    for (let level = 6; level <= 10; level++) {
      const { e, foes, prey } = hunt(level, { ...outwit, feats: ['Monster Hunter', 'Additional Recollection'] }, { d20: 20, hunted: false });
      const other = foes.find(u => u.monster!.speciesName !== prey.monster!.speciesName);
      if (!other) continue;
      e.act('Hunt Prey', at(prey));
      expect(e.knows(other)).toBe(true);
      return;
    }
    throw new Error('No battle has two kinds of foe.');
  });
  it("Hunter's Luck rolls Recall Knowledge twice for a Focus Point", () => {
    const { e, hero, prey } = hunt(4, { ...outwit, feats: ['Initiate Warden (Slime Spit)', "Advanced Warden (Hunter's Luck)"] });
    expect(e.ranger.maxFocus).toBe(2);
    e.act("Hunter's Luck", at(hero));
    expect([e.ranger.focus, e.actions]).toEqual([1, 3]);
    const dice = [2, 19]; e.roll = () => dice.shift()!;
    e.act('Recall Knowledge', at(prey));
    expect(e.history.some(l => l.startsWith('d20 19 '))).toBe(true);
    expect(e.ranger.lucky).toBe(false);
  });
});

describe('Before the fight', () => {
  it("Scout's Warning gives allies +1 initiative without stacking", () => {
    const start = (feats: string[]) => new Encounter(7, 5n, { Ranger: { feats } }, PARTY);
    const plain = start([]), warned = start(["Scout's Warning"]);
    const gain = (name: string) => warned.order.find(u => u.name === name)!.initiative - plain.order.find(u => u.name === name)!.initiative;
    expect(PARTY.map(gain).slice(0, 2)).toEqual([0, 0]);
    expect(PARTY.slice(2).every(name => gain(name) === (warned.order.find(u => u.name === name)!.has('Incredible Initiative') ? 0 : 1))).toBe(true);
    const order = warned.order.map(u => u.initiative);
    expect(order).toEqual([...order].sort((a, b) => b - a));
  });
  it('Favored Prey hunts its kind from the start', () => {
    const found = [4, 5, 6, 7, 8, 9, 10].flatMap(level => [0, 1, 2].map(variant => ({ level, variant }))).find(x => ['Wolf', 'Dire Wolf', 'Owlbear'].some(s => kinds(x.level, s, x.variant)))!;
    const e = new Encounter(found.level, 1n, { Ranger: { feats: ['Favored Prey (Animals)'] } }, PARTY, 'Moderate', found.variant);
    expect(e.order.find(u => u.level('hunted') > 0)?.monster?.speciesName).toMatch(/Wolf|Owlbear/);
    expect(e.actions).toBe(3);
  });
});

describe('Hiding', () => {
  const stealthy = outwit;
  it('Camouflage hides without cover, and Nature Prowler opens the prey up', () => {
    const plain = hunt(10, { ...stealthy, feats: [] }, { d20: 20 }), { e, hero, prey } = hunt(10, { ...stealthy, feats: ['Camouflage', 'Nature Prowler'] }, { places: { foe0: [8, 4] }, d20: 20 });
    expect(offered(plain.e, 'Hide')).toEqual([]);
    const from = e.history.length;
    e.act('Hide', at(hero));
    expect(hiddenFrom(prey, hero)).toBe(true);
    expect(mods(e, from)).toContain(skillMod(e, hero, 'Stealth') + 2);
    e.endTurn();
    // Everyone else passes.
    while (e.active !== hero) { e.enemyStep = () => e.endTurn(); e.endTurn(); }
    expect(prey.effects.some(x => x.name === 'Nature Prowler')).toBe(true);
    expect(Math.max(...[...e.moves()].filter(([c]) => offered(e, 'Sneak').includes(c)).map(([, t]) => t.feet))).toBe(e.speedOf(hero));
  });
  it('Eerie Environs keeps the Ranger hidden through Demoralize', () => {
    const { e, hero, prey } = hunt(8, { ...outwit, trained: ['Intimidation', 'Stealth'], feats: ['Eerie Environs'] }, { places: { foe0: [8, 4] }, d20: 15 });
    // A wall beside the Ranger gives the cover to stay hidden.
    e.board.walls.add(sq(5, 3)); e.board.walls.add(sq(5, 5));
    hero.coverSquare = hero.at;
    e.act('Hide', at(hero));
    expect(hiddenFrom(prey, hero)).toBe(true);
    fixDice(e, 20);
    e.act('Demoralize', at(prey));
    expect(prey.frightened).toBeGreaterThan(0);
    expect(hiddenFrom(prey, hero)).toBe(true);
  });
  it('Dazzling Display Demoralizes everyone nearby once', () => {
    const { e, hero, foes } = hunt(10, { ...outwit, trained: ['Intimidation'], increases: ['Intimidation', 'Nature', 'Nature', 'Stealth'], feats: ['Dazzling Display'] }, { places: { foe1: [6, 6] }, d20: 20 });
    e.act('Dazzling Display', at(hero));
    expect(foes.filter(u => u.at.feet(hero.at) <= 30).every(u => u.frightened > 0)).toBe(true);
    expect(offered(e, 'Dazzling Display')).toEqual([]);
  });
});

describe("Warden's Boon", () => {
  it('shares the edge until the ally’s next turn ends', () => {
    const { e, prey, lost } = hunt(8, { ...precision, feats: ["Warden's Boon"] }, { places: { Fighter: [5, 5] }, d20: 15 });
    const fighter = e.order.find(u => u.name === 'Fighter')!;
    e.act("Warden's Boon", at(fighter));
    expect(offered(e, "Warden's Boon")).not.toContain(at(fighter));
    e.index = e.order.indexOf(fighter); e.actions = 3; e.attacks = 0;
    e.act('Strike', at(prey));
    expect(lost()).toBe(adjust(e, prey, 'Physical', fighter.sides * fighter.dice + fighter.bonus + 8));
    e.endTurn();
    expect(fighter.level('hunting')).toBe(0);
  });
  it('gives an ally the Flurry penalty', () => {
    const { e, prey } = hunt(8, { ...flurry, feats: ["Warden's Boon"] }, { places: { Fighter: [5, 5] } });
    const fighter = e.order.find(u => u.name === 'Fighter')!;
    e.act("Warden's Boon", at(fighter));
    e.index = e.order.indexOf(fighter); e.actions = 3; e.attacks = 0;
    const from = e.history.length;
    e.act('Strike', at(prey)); e.act('Strike', at(prey));
    const [a, b] = mods(e, from);
    expect(b - a).toBe(fighter.agile ? -2 : -3);
    expect(attackPenalty(1, fighter.agile)).toBeLessThan(b - a);
  });
});

describe('Warden spells', () => {
  const ONE = 'Initiate Warden (Gravity Weapon)';
  it('Gravity Weapon adds 2 per die to the first weapon Strike each round, even after a miss', () => {
    const { e, hero, prey, lost } = hunt(4, { ...flurry, feats: [ONE] }, { hunted: false, d20: 15 });
    expect([e.ranger.focus, getPrepared(e, hero).length]).toEqual([1, 0]);
    e.act('Gravity Weapon', at(hero));
    const plain = hero.sides * hero.dice + hero.bonus;
    e.act('Strike', at(prey));
    expect([e.ranger.focus, lost()]).toEqual([0, plain + 4]);
    fixDice(e, 19); e.act('Strike', at(prey));
    expect(lost()).toBe(2 * plain + 4);
    e.round++; e.actions = 3; e.attacks = 0;
    fixDice(e, 2); e.act('Strike', at(prey));
    e.attacks = 0; fixDice(e, 15); e.act('Strike', at(prey));
    expect(lost()).toBe(3 * plain + 4);
  });
  it('Distracting Decoy opens a foe up', () => {
    const { e, prey } = hunt(3, { ...flurry, feats: ['Initiate Warden (Distracting Decoy)'] }, { d20: 1 });
    e.act('Distracting Decoy', at(prey));
    expect([prey.level('offGuard'), prey.level('attackPenalty'), e.actions]).toEqual([1, 2, 2]);
  });
  it('Slime Spit deals 2d6 per rank, and a blinded foe loses an action wiping its eyes', () => {
    const { e, prey, lost } = hunt(3, { ...flurry, feats: ['Initiate Warden (Slime Spit)'] }, { d20: 1 });
    e.act('Slime Spit', at(prey));
    expect(lost()).toBe(2 * 24);
    expect([prey.level('blinded'), prey.level('dazzled')]).toEqual([1, 1]);
    while (e.active !== prey) e.endTurn();
    expect([e.actions, prey.level('dazzled'), prey.level('blinded')]).toEqual([2, 0, 1]);
  });
  it('Animal Feature grows claws, jaws or wings, and Animal Strength makes them bleed', () => {
    const { e, hero, prey, lost } = hunt(7, { ...precision, feats: [ONE, 'Advanced Warden (Animal Feature)', 'Animal Strength'], weaponRunes: [] }, { d20: 15 });
    e.act('Animal Feature: Claws', at(hero));
    const from = e.history.length;
    e.act('Claws Strike', at(prey));
    expect(mods(e, from)[0]).toBe(hero.attack);
    expect(lost()).toBe(adjust(e, prey, 'Physical', 2 * 6 + hero.str + 2 + 8));
    fixDice(e, 20); e.act('Claws Strike', at(prey));
    expect(prey.persistent).toEqual([{ kind: 'Bleed', dice: 1, sides: 6, flat: 0 }]);
    e.actions = 3;
    e.act('Animal Feature: Wings', at(hero));
    expect([hero.level('claws'), hero.level('flying')]).toEqual([0, 1]);
    expect(offered(hunt(5, { ...precision, feats: [ONE, 'Advanced Warden (Animal Feature)'] }).e, 'Animal Feature: Wings')).toEqual([]);
  });
  it('Soothing Mist heals and ends one persistent damage', () => {
    const { e, hero } = hunt(7, { ...flurry, feats: [ONE, 'Advanced Warden (Soothing Mist)'] }, { places: { foe0: [8, 4] } }), cleric = e.order.find(u => u.name === 'Cleric')!;
    cleric.at = sq(4, 7); cleric.hp = 1;
    ignite(e, cleric, { kind: 'Bleed', dice: 1, sides: 6, flat: 0 }); ignite(e, cleric, { kind: 'Fire', dice: 2, sides: 6, flat: 0 });
    e.act('Soothing Mist', at(cleric));
    expect(cleric.hp).toBe(Math.min(cleric.maxHp, 1 + 4 * 8));
    expect([cleric.fireDice, cleric.persistent.length, hero.hp]).toEqual([0, 1, hero.maxHp]);
  });
  it('Ranger’s Bramble holds and bleeds whoever starts a turn in it', () => {
    const { e, prey } = hunt(7, { ...flurry, feats: [ONE, "Masterful Warden (Ranger's Bramble)"] }, { places: { foe0: [8, 4] }, d20: 1 });
    expect(e.act('Ranger’s Bramble', at(prey))).toBe(true);
    expect(e.board.mire.get(prey.at)).toBe(5);
    while (e.active !== prey) e.endTurn();
    expect([prey.level('immobilized'), prey.persistent[0]]).toEqual([1, { kind: 'Bleed', dice: 3, sides: 4, flat: 0 }]);
  });
  it('Threatening Mimicry frightens, and fear lasts while the foe hurts the Ranger', () => {
    const { e, hero, prey } = hunt(6, { ...flurry, feats: [ONE, 'Masterful Warden (Threatening Mimicry)'] }, { d20: 10 });
    fixDice(e, 1);
    e.act('Threatening Mimicry', at(hero));
    expect(prey.frightened).toBe(3);
    e.order.filter(u => !u.hostile && u !== hero).forEach(u => { u.hp = 0; });
    e.index = e.order.indexOf(prey); e.actions = 3;
    fixDice(e, 19); Object.assign(hero, { hp: 200 });
    // A medusa stares first.
    while (hero.hp === 200) e.enemyStep();
    e.endTurn();
    expect([hero.hp < 200, prey.frightened]).toEqual([true, 3]);
    while (e.active !== prey) e.endTurn();
    e.endTurn();
    expect(prey.frightened).toBe(2);
  });
  it('Warning Stripes poisons foes that hit with their bodies', () => {
    for (let level = 6; level <= 10; level++) {
      const { e, hero, foes } = hunt(level, { ...flurry, feats: [ONE, 'Masterful Warden (Warning Stripes)'] }, { d20: 19 });
      const beast = foes.find(u => /^(Jaws|Claw|Fist|Horn|Beak|Talon)$/.test(u.monster!.attacks[0].name) && u.monster!.attacks[0].reach > 0);
      if (!beast) continue;
      for (const u of foes) if (u !== beast) u.at = sq(9, u.id % 10);
      e.act('Warning Stripes', at(hero));
      expect(hero.level('toxic')).toBe(e.rank >= 5 ? 3 : 2);
      e.order.filter(u => !u.hostile && u !== hero).forEach(u => { u.hp = 0; });
      Object.assign(hero, { hp: 300 });
      beast.at = sq(5, 4); e.index = e.order.indexOf(beast); e.actions = 3;
      e.enemyStep();
      expect(e.history).toContain(`${beast.name} · Warning Stripes`);
      expect(500 - beast.hp).toBe(adjust(e, beast, 'Poison', 8 * hero.level('toxic')));
      return;
    }
    throw new Error('No beast found.');
  });
  it('Gluttonous Growth holds foes and bites when Sustained', () => {
    const { e, hero, prey } = hunt(10, { ...flurry, feats: [ONE, 'Peerless Warden (Gluttonous Growth)'] }, { places: { foe0: [8, 2] }, d20: 8 });
    Object.assign(hero, { at: sq(0, 9) });
    e.act('Gluttonous Growth', at(prey));
    while (e.active !== prey) e.endTurn();
    expect(prey.level('grabbed') + prey.level('restrained')).toBe(1);
    const before = prey.hp;
    e.endTurn();
    while (e.active !== hero) e.endTurn();
    e.act('Sustain: Gluttonous Growth', at(hero));
    expect(before - prey.hp).toBe(adjust(e, prey, 'Physical', 24));
    e.endTurn(); while (e.active !== hero) e.endTurn(); e.endTurn();
    expect([e.zones.length, prey.level('grabbed'), prey.level('restrained')]).toEqual([0, 0, 0]);
  });
  it('Hunter’s Vision sees the prey through mist', () => {
    const { e, prey } = hunt(10, { ...precision, feats: [ONE, "Peerless Warden (Hunter's Vision)"] }, { places: { foe0: [7, 4] } });
    afflict(e, prey, 'concealed', 1, 'battle');
    e.act('Hunter’s Vision', at(prey));
    const from = e.history.length;
    e.act('Strike', at(prey));
    expect(e.history.slice(from).join()).not.toContain('flat check');
  });
  it('Pack Breaker spreads doubt to the allies of a foe', () => {
    const { e, prey, foes } = hunt(10, { ...flurry, feats: [ONE, 'Peerless Warden (Pack Breaker)'] }, { places: { foe0: [6, 4], foe1: [7, 4] }, d20: 2 });
    e.act('Pack Breaker', at(prey));
    expect([prey, foes[1]].map(u => [u.level('noFlanking') > 0, u.level('confused') > 0])).toEqual([[true, true], [true, true]]);
    e.actions = 3; e.ranger.focus = 1;
    expect(offered(e, 'Pack Breaker')).not.toContain(at(prey));
  });
  it('Pulverizing Wake strikes and blasts what stands behind', () => {
    const { e, hero, prey, foes, lost } = hunt(10, { ...flurry, feats: [ONE, 'Peerless Warden (Pulverizing Wake)'], weaponRunes: [] }, { places: { foe0: [5, 4], foe1: [7, 4] }, d20: 12 });
    e.act('Pulverizing Wake', at(prey));
    expect(lost()).toBe(hero.sides * hero.dice + hero.bonus + 24);
    // A basic Fortitude save against 6d8.
    expect([48, 24]).toContain(lost(foes[1]));
    expect(e.attacks).toBe(1);
  });
  it('Terrain Transposition frees the Ranger and moves them across the board', () => {
    const { e, hero, prey } = hunt(10, { ...flurry, feats: [ONE, 'Peerless Warden (Terrain Transposition)'] });
    afflict(e, hero, 'grabbed', 1, 'battle', { source: prey, dc: 30 });
    expect(offered(e, 'Terrain Transposition')).not.toContain(at(prey));
    e.act('Terrain Transposition', sq(9, 9));
    expect([hero.at, hero.held]).toEqual([sq(9, 9), false]);
  });
});

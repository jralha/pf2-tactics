import { describe, expect, test } from 'vitest';
import { completeBuild, openChoices, resolve } from '../src/rules/character';
import { Degree } from '../src/rules/checks';
import { attack, damage } from '../src/rules/combat';
import type { Build, Encounter } from '../src/rules/encounter';
import { sq } from '../src/rules/grid';
import { focusPool } from '../src/rules/hooks';
import { recall } from '../src/rules/knowledge';
import { schoolRanks, SCHOOL_SPELLS, schoolSpells } from '../src/rules/schools';
import { freeSpells, getPrepared, spellNamed } from '../src/rules/spells';
import { SUBCLASSES } from '../src/rules/subclasses';
import { blendsOf, ordinarySlots, staffOf } from '../src/rules/theses';
import { fixDice, offered, scene } from './support/scene';

const WIZARD: Record<string, [number, number]> = { Wizard: [2, 4], foe0: [4, 4], foe1: [8, 8] };
const wizard = (level: number, build: Partial<Build>, places = WIZARD) => scene(level, { Wizard: { feats: [], ...build } }, 'Wizard', places, ['Wizard', 'Guardian', 'Cleric', 'Magus', 'Investigator']);
const cast = (e: Encounter, name: string, x: number, y: number) => { expect(offered(e, name), name).toContain(sq(x, y)); expect(e.act(name, sq(x, y))).toBe(true); };

describe('curriculum slots', () => {
  test('a school adds one slot of each rank for its own spells, and a cantrip', () => {
    const { e, hero } = wizard(5, { subclass: 'Mentalism', choices: { thesis: 'Spell Substitution' }, school: { 3: 'Stupefy' } });
    expect(hero.slots.slice(1, 4)).toEqual([4, 4, 3]);
    expect(getPrepared(e, hero).some(p => p.rank === 3 && p.spell.name === 'Stupefy')).toBe(true);
    expect(getPrepared(e, hero).filter(p => p.rank === 3).reduce((sum, p) => sum + p.remaining, 0)).toBe(3);
    expect(freeSpells(e, hero).map(f => f.spec.name)).toContain('Daze');
  });
  test('Unified Magical Theory and Keen Inquiry have none, and Nexian Spaces starts at rank 2', () => {
    expect(schoolRanks('Wizard', 'Unified Magical Theory', 10)).toEqual([]);
    expect(schoolRanks('Wizard', 'Keen Inquiry', 10)).toEqual([]);
    expect(schoolRanks('Wizard', 'Nexian Spaces', 5)).toEqual([0, 2, 3]);
  });
  test('a spell from outside the curriculum is refused', () => {
    expect(resolve('Wizard', 5, { subclass: 'Mentalism', feats: [], school: { 3: 'Fireball' } }).errors).toHaveLength(1);
    expect(completeBuild('Wizard', 5, { subclass: 'Mentalism', school: { 3: 'Fireball' } }, null).school).toEqual({});
  });
  test('every suggested Wizard and Investigator is legal and full at every level', () => {
    for (const name of ['Wizard', 'Investigator']) for (const { name: subclass } of SUBCLASSES[name])
      for (const thesis of name === 'Wizard' ? ['Spell Blending', 'Experimental Spellshaping', 'Improved Familiar Attunement', 'Staff Nexus'] : ['']) for (let level = 1; level <= 10; level++) {
        const build = completeBuild(name, level, { subclass, ...(thesis && { choices: { thesis } }) }, null), label = `${subclass} ${thesis} ${level}`;
        expect(resolve(name, level, build).errors, label).toEqual([]);
        expect(openChoices(name, level, build).feats, label).toBe(0);
      }
  });
});

describe('arcane theses', () => {
  test('Spell Blending trades two slots for a higher one', () => {
    const plan = { choices: { thesis: 'Spell Blending' } };
    expect(ordinarySlots('Wizard', 6, 'Battle Magic', plan)).toEqual({ 1: 1, 2: 3, 3: 4 });
    expect(ordinarySlots('Wizard', 6, 'Battle Magic', { ...plan, blend: [] })).toEqual({ 1: 3, 2: 3, 3: 3 });
    expect(blendsOf('Wizard', 6, 'Battle Magic', { ...plan, blend: [[1, 3], [2, 3]] })).toMatchObject({ kept: [[1, 3]], errors: [expect.any(String)] });
    expect(blendsOf('Wizard', 6, 'Battle Magic', { ...plan, blend: [[2, 4]] }).kept).toEqual([]);
    expect(blendsOf('Wizard', 8, 'Battle Magic', { ...plan, blend: [[1, 4]] }).kept).toEqual([]);
  });
  test('an attuned familiar holds a cantrip, and a slot from level 7', () => {
    const plan = { choices: { thesis: 'Improved Familiar Attunement' } };
    expect(ordinarySlots('Wizard', 6, 'Battle Magic', plan)).toEqual({ 1: 3, 2: 3, 3: 3 });
    expect(ordinarySlots('Wizard', 8, 'Battle Magic', plan)).toEqual({ 1: 4, 2: 3, 3: 3, 4: 3 });
  });
  test('Staff Nexus casts its spell once for each charge', () => {
    const { e, hero } = wizard(5, { choices: { thesis: 'Staff Nexus' }, staff: { spell: 'Fear', charge: [2] } });
    expect(staffOf('Wizard', 5, e.builds.Wizard).staff).toMatchObject({ spell: 'Fear', charge: [2] });
    const slots = [...hero.slots];
    for (let i = 0; i < 2; i++) { e.actions = 3; cast(e, 'Staff: Fear R1', 4, 4); }
    e.actions = 3;
    expect(offered(e, 'Staff: Fear R1')).toEqual([]);
    expect(hero.slots).toEqual(slots);
  });
});

describe('the bonded item', () => {
  test('repeats one spell a battle, or one of each rank with Unified Magical Theory', () => {
    for (const [subclass, times] of [['Mentalism', 1], ['Unified Magical Theory', 2]] as const) {
      const { e, foes } = wizard(4, { subclass, choices: { thesis: 'Spell Substitution' }, spells: { 1: ['Fear'], 2: ['Fear'] } });
      foes[0].hp = 999;
      let drained = 0;
      for (const rank of [1, 2]) { e.actions = 3; cast(e, `Fear R${rank}`, 4, 4); }
      for (const rank of [2, 1]) {
        e.actions = 3;
        if (offered(e, 'Drain Bonded Item').length === 0) continue;
        e.act('Drain Bonded Item', e.active.at);
        cast(e, `Bonded: Fear R${rank}`, 4, 4);
        drained++;
      }
      expect(drained, subclass).toBe(times);
      expect(offered(e, 'Drain Bonded Item'), subclass).toEqual([]);
    }
  });
});

describe('school spells', () => {
  test('every school spell belongs to a school, and names a spell the game can find', () => {
    const { e, hero } = wizard(8, {});
    const known = SUBCLASSES.Wizard.flatMap(({ name }) => schoolSpells(e, Object.assign(Object.create(hero), { build: { ...hero.build, subclass: name, selectedFeats: [{ name: 'Advanced School Spell' }] } }) as typeof hero)).map(f => f.spec.name);
    expect([...known].sort()).toEqual(SCHOOL_SPELLS.map(s => s.name).sort());
    for (const s of SCHOOL_SPELLS) expect(spellNamed(s.name)).toBe(s);
  });
  test('casting one spends a Focus Point', () => {
    const { e, hero } = wizard(1, { subclass: 'Protean Form' });
    expect(focusPool(e, hero)).toMatchObject({ focus: 1, maxFocus: 1 });
    fixDice(e, 2);
    cast(e, 'Scramble Body', 4, 4);
    expect(focusPool(e, hero)!.focus).toBe(0);
    expect(offered(e, 'Scramble Body')).toEqual([]);
  });
  test('Protective Wards covers allies beside the caster and grows when Sustained', () => {
    const { e, hero, foes } = wizard(1, { subclass: 'Ars Grammatica' }, { ...WIZARD, Guardian: [2, 5], Cleric: [2, 6] });
    cast(e, 'Protective Wards', 2, 4);
    const dcs: number[] = [], strikes = (name: string) => { attack(e, e.order.find(u => u.name === name)!, 'Strike', foes[0].monster!.attacks[0]); return dcs.at(-1)!; }, { check } = e;
    foes[0].at = sq(1, 5);
    e.index = e.order.indexOf(foes[0]);
    e.check = (_die, _mod, dc) => { dcs.push(dc); return Degree.Failure; };
    const guarded = strikes('Guardian'), alone = strikes('Cleric');
    expect(guarded - e.order.find(u => u.name === 'Guardian')!.ac).toBe(1);
    expect(alone - e.order.find(u => u.name === 'Cleric')!.ac).toBe(0);
    e.check = check;
    e.index = e.order.indexOf(hero);
    e.sustained[0].fresh = false;
    e.actions = 3;
    expect(e.act('Sustain: Protective Wards', hero.at)).toBe(true);
    expect(hero.effects.find(x => x.name === 'Protective Wards')?.value).toBe(10);
  });
  test('a foe pushed away by Charming Push leaves the Wizard alone', () => {
    const { e, hero, foes } = wizard(1, { subclass: 'Mentalism' }, { ...WIZARD, foe0: [3, 4], Guardian: [3, 5] });
    fixDice(e, 5);
    cast(e, 'Charming Push', 3, 4);
    expect(foes[0].from('charmed', hero)).toBe(true);
    e.index = e.order.indexOf(foes[0]);
    e.actions = 3;
    e.enemyStep();
    expect(e.history.some(line => line.endsWith('→ Wizard') && line.startsWith(foes[0].name))).toBe(false);
  });
  test('Extradimensional Cover shelters its square and keeps foes out', () => {
    const { e, hero, foes } = wizard(1, { subclass: 'Nexian Spaces' });
    cast(e, 'Extradimensional Cover', 2, 4);
    const dcs: number[] = [];
    e.check = (_die, _mod, dc) => { dcs.push(dc); return Degree.Failure; };
    foes[0].at = sq(3, 4);
    e.index = e.order.indexOf(foes[0]);
    e.actions = 3;
    e.enemyStep();
    expect(dcs[0]).toBe(hero.ac + 2);
  });
  test('Circle of Weakness makes a foe take more of one energy', () => {
    const { e, foes } = wizard(1, { subclass: 'Quantic Control' });
    fixDice(e, 5);
    cast(e, 'Circle of Weakness (cold)', 4, 4);
    expect(foes[0].level('coldWeakness')).toBe(2);
  });
  test('Hand of the Apprentice throws the weapon with Intelligence', () => {
    const { e, foes } = wizard(1, { subclass: 'Unified Magical Theory' }, { ...WIZARD, foe0: [9, 4] });
    fixDice(e, 15);
    const hp = foes[0].hp;
    cast(e, 'Hand of the Apprentice', 9, 4);
    expect(foes[0].hp).toBeLessThan(hp);
  });
  test('Shifting Form grows claws that Strike', () => {
    const { e, hero, foes } = wizard(8, { subclass: 'Protean Form', feats: ['Advanced School Spell'] }, { ...WIZARD, foe0: [3, 4] });
    cast(e, 'Shifting Form (Claws)', 2, 4);
    fixDice(e, 18);
    const hp = foes[0].hp;
    cast(e, 'Shifted Claw', 3, 4);
    expect(foes[0].hp).toBeLessThan(hp);
    expect(hero.level('clawed')).toBe(1);
  });
  test('Spiral of Horrors keeps nearby foes frightened', () => {
    const { e, foes } = wizard(8, { subclass: 'The Boundary', feats: ['Advanced School Spell'] });
    cast(e, 'Spiral of Horrors', 2, 4);
    expect(foes.filter(f => f.frightened > 0).length).toBeGreaterThan(0);
    e.index = e.order.indexOf(foes[0]);
    e.endTurn();
    expect(foes[0].frightened).toBe(1);
  });
  test('Fact Check turns another hero’s failure into an answer', () => {
    const { e, foes } = wizard(1, { subclass: 'Keen Inquiry' });
    const rolls = [Degree.Failure, Degree.Success];
    e.check = () => rolls.shift() ?? Degree.Success;
    expect(recall(e, e.order.find(u => u.name === 'Guardian')!, foes[0])).toBe(Degree.Success);
    expect(focusPool(e, e.active)!.focus).toBe(0);
    expect(e.knows(foes[0])).toBe(true);
  });
  test('Interdisciplinary Incantation copies a Magus’s spell', () => {
    const { e, hero } = wizard(8, { subclass: 'Unified Magical Theory', feats: ['Advanced School Spell'] }, { ...WIZARD, Magus: [2, 5] });
    const magus = e.order.find(u => u.name === 'Magus')!, slots = [...hero.slots];
    e.index = e.order.indexOf(magus);
    e.actions = 3;
    const spell = e.options().find(o => / R4$/.test(o.name) && o.targets.length > 0)!;
    e.act(spell.name, spell.targets[0]);
    expect(e.wizard.echo?.rank).toBe(4);
    e.index = e.order.indexOf(hero);
    e.actions = 3;
    const echo = e.options().find(o => o.name.startsWith('Echo: ') && o.targets.length > 0)!;
    expect(e.act(echo.name, echo.targets[0])).toBe(true);
    expect(hero.slots[4]).toBe(slots[4] - 1);
  });
  test('Community Restoration follows a slot spell that helps an ally', () => {
    const { e, hero } = wizard(8, { subclass: 'Civic Wizardry', feats: ['Advanced School Spell'], spells: { 2: ['Resist Energy'] } }, { ...WIZARD, Guardian: [2, 5] });
    cast(e, 'Resist Energy R2', 2, 5);
    expect(hero.tempHp).toBe(4);
    expect(e.order.find(u => u.name === 'Guardian')!.tempHp).toBe(4);
  });
  test('Energy Absorption belongs to Battle Magic alone', () => {
    for (const [subclass, less] of [['Battle Magic', true], ['Mentalism', false]] as const) {
      const { e, hero, foes } = wizard(8, { subclass, feats: ['Advanced School Spell'] });
      e.index = e.order.indexOf(foes[0]);
      const before = hero.hp;
      damage(e, hero, 20, false, false);
      expect(before - hero.hp < 20, subclass).toBe(less);
    }
  });
});

describe('methodologies', () => {
  const sleuth = (level: number, subclass: string, places: Record<string, [number, number]> = { Investigator: [2, 4], foe0: [3, 4] }) => scene(level, { Investigator: { subclass, feats: [] } }, 'Investigator', places);
  test('Forensic Medicine heals more', () => {
    const healed = (subclass: string) => {
      const { e, hero } = sleuth(5, subclass);
      e.order.filter(u => u.hostile).forEach((u, i) => { u.at = sq(9, i); });
      fixDice(e, 15);
      hero.hp = 1;
      cast(e, 'Battle Medicine', hero.at.x, hero.at.y);
      return hero.hp;
    };
    expect(healed('Forensic Medicine') - healed('Empiricism')).toBe(5);
  });
  test('Empiricism recalls knowledge for free, once', () => {
    const { e } = sleuth(1, 'Empiricism');
    cast(e, 'Expeditious Inspection', 3, 4);
    expect(e.actions).toBe(3);
    expect(offered(e, 'Expeditious Inspection')).toEqual([]);
  });
  test('Pointed Question opens a foe to the stratagem, but only this turn', () => {
    const { e, hero, foes } = sleuth(1, 'Interrogation');
    e.roll = () => 15;
    if (offered(e, 'Pointed Question').length === 0) return;
    cast(e, 'Pointed Question', 3, 4);
    cast(e, 'Devise a Stratagem', 3, 4);
    const dcs: number[] = [];
    e.check = (_die, _mod, dc) => { dcs.push(dc); return Degree.Failure; };
    cast(e, 'Strike', 3, 4);
    expect(dcs[0]).toBe(foes[0].ac - 2);
    expect(offered(e, 'Pointed Question')).not.toContain(sq(3, 4));
    e.endTurn();
    expect(e.investigator.questioned).toBeNull();
    expect(hero.name).toBe('Investigator');
  });
  test('vials brew elixirs until they run out', () => {
    const { e, hero } = sleuth(5, 'Alchemical Sciences', { Investigator: [2, 4], Guardian: [2, 5], foe0: [9, 9] });
    const guardian = e.order.find(u => u.name === 'Guardian')!;
    guardian.hp = 1;
    fixDice(e, 15);
    cast(e, 'Quick Tincture: Elixir of Life', 2, 5);
    expect(guardian.hp).toBe(1 + 18 + 6);
    for (let i = 1; i < hero.int; i++) { e.actions = 3; hero.hp = 1; cast(e, 'Quick Tincture: Elixir of Life', 2, 4); }
    e.actions = 3;
    hero.hp = 1;
    expect(offered(e, 'Quick Tincture: Elixir of Life')).toEqual([]);
  });
});

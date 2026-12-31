import { describe, expect, it } from 'vitest';
import { animist, animistAura, attuned, repertoire, VESSEL_SPELLS } from '../src/rules/animist';
import { APPARITIONS, attunedIn, QUIET_SPELLS } from '../src/rules/apparitions';
import { APPARITION_SPELLS } from '../src/rules/apparitionSpells';
import { completeBuild, openChoices, resolve } from '../src/rules/character';
import { damage } from '../src/rules/combat';
import type { Combatant } from '../src/rules/combatant';
import { type Build, Encounter } from '../src/rules/encounter';
import { featsFor, validateSelection } from '../src/rules/feats';
import { sq } from '../src/rules/grid';
import { reactionsOf } from '../src/rules/reactions';
import { getPrepared, spellNamed } from '../src/rules/spells';
import { categoryOf, describeAction, prettyName, spellOf } from '../src/view/describe';
import { fixDice, offered, scene } from './support/scene';

const PARTY = ['Animist', 'Fighter', 'Cleric', 'Rogue', 'Wizard'];
const STEWARD = 'Steward of Stone and Fire', WITNESS = 'Witness to Ancient Battles', CUSTODIAN = 'Custodian of Groves and Gardens', VANGUARD = 'Vanguard of Roaring Waters', LURKER = 'Lurker in Devouring Dark', STALKER = 'Stalker in Darkened Boughs';
const REVELER = 'Reveler in Lost Glee', IMPOSTOR = 'Impostor in Hidden Places', MONARCH = 'Monarch of the Fey Courts', ECHO = 'Echo of Lost Moments';
type Places = Record<string, [number, number]>;
/** An Animist beside the first foe, attuned to these apparitions, the first of them primary. */
function rite(level: number, spirits: string[], build: Partial<Build> = {}, { places = {}, d20 = 10 }: { places?: Places; d20?: number } = {}) {
  const choices = Object.fromEntries(spirits.map((name, i) => [`apparition${i + 1}`, name]));
  const s = scene(level, { Animist: { feats: [], subclass: 'Medium', ...build, choices } }, 'Animist', { Animist: [4, 4], foe0: [5, 4], ...places }, PARTY);
  fixDice(s.e, d20);
  for (const u of s.foes) Object.assign(u, { hp: 500, maxHp: 500, reaction: false });
  return { ...s, foe: s.foes[0], lost: (t = s.foes[0]) => 500 - t.hp, state: s.e.animist };
}
const names = (e: Encounter) => e.options().map(o => o.name);
const again = (e: Encounter) => { e.actions = 3; e.attacks = 0; };
const has = (u: Combatant, name: string) => u.effects.some(x => x.name === name);
/** Begin the Animist's next turn, with everyone else standing still. */
function nextTurn(e: Encounter, hero: Combatant) { for (let i = 0; i < 40; i++) { e.endTurn(); if (e.active === hero) return; } throw new Error('no turn'); }

describe('Apparitions', () => {
  it('are two at first and three from level 7, never the same one twice', () => {
    expect(attunedIn({ apparition1: LURKER, apparition2: LURKER }, 1).map(a => a.name)).toEqual([LURKER, STEWARD]);
    expect(attunedIn({ apparition1: LURKER, apparition2: ECHO, apparition3: WITNESS }, 6)).toHaveLength(2);
    expect(attunedIn({ apparition1: LURKER, apparition2: ECHO, apparition3: WITNESS }, 7).map(a => a.name)).toEqual([LURKER, ECHO, WITNESS]);
    expect(resolve('Animist', 1, { feats: [], subclass: 'Medium', choices: { apparition1: LURKER, apparition2: LURKER } }).errors.length).toBe(1);
  });
  it('teach only spells that work here, or that say why not', () => {
    for (const a of APPARITIONS) for (const name of [...a.spells, a.vessel]) {
      const known = name === 'Shield' || VESSEL_SPELLS.some(s => s.name === name || s.name.startsWith(`${name} (`)) || spellNamed(name) !== undefined;
      expect(known !== name in QUIET_SPELLS, `${a.name}: ${name}`).toBe(true);
    }
  });
  it('give their spells to every slot, heightened, and spend apparition slots alone', () => {
    const { e, hero, foe, state, lost } = rite(5, [STEWARD, LURKER]);
    expect(repertoire(e, hero).map(s => s.name)).toEqual(expect.arrayContaining(['Exploding Earth', 'Fireball', 'Grim Tendrils', 'Acid Grip', 'Aqueous Orb']));
    expect(names(e)).toEqual(expect.arrayContaining(['Apparition: Grim Tendrils R1', 'Apparition: Grim Tendrils R3', 'Apparition: Fireball R3']));
    expect(names(e)).not.toContain('Apparition: Fireball R2');
    const own = JSON.stringify([getPrepared(e, hero), hero.slots]);
    foe.at = sq(8, 4);
    expect(e.act('Apparition: Fireball R3', foe.at)).toBe(true);
    expect(lost()).toBeGreaterThan(0);
    expect(state.slots.slice(1)).toEqual([1, 1, 0, 0, 0]);
    expect(JSON.stringify([getPrepared(e, hero), hero.slots])).toBe(own);
    again(e);
    expect(names(e).some(n => n.startsWith('Apparition: ') && n.endsWith('R3'))).toBe(false);
  });
});

describe('Practices', () => {
  it('Circle of Spirits changes the vessel spell once per round', () => {
    const { e, hero } = rite(3, [STEWARD, LURKER], { subclass: 'Liturgist' });
    expect(names(e)).toContain('Earth’s Bile');
    expect(e.act(`Circle of Spirits: ${LURKER}`, hero.at)).toBe(true);
    expect(names(e)).toContain('Devouring Dark Form');
    expect(names(e)).not.toContain('Earth’s Bile');
    expect(names(e).some(n => n.startsWith('Circle of Spirits'))).toBe(false);
  });
  it('Relinquish Control comes first in the turn and leaves few actions', () => {
    const { e, hero } = rite(3, [WITNESS, LURKER], {}, { places: { foe0: [6, 4] } });
    e.animist.fresh = true;
    expect(e.act('Relinquish Control', hero.at)).toBe(true);
    const now = names(e);
    expect(now).toEqual(expect.arrayContaining(['Step', 'Strike', 'Embodiment of Battle', 'Apparition: Grim Tendrils R1']));
    for (const name of ['Stride', 'Heal touch', 'Demoralize', 'Trip']) expect(now).not.toContain(name);
    expect(now.some(n => /^(Bless|Spiritual Armament|Heal)\b/.test(n))).toBe(false);
  });
  it('a Medium has two primary apparitions from level 9', () => {
    expect(rite(8, [WITNESS, LURKER, STEWARD]).state.primary).toEqual([WITNESS]);
    const { e, state } = rite(9, [WITNESS, LURKER, STEWARD]);
    expect(state.primary).toEqual([WITNESS, LURKER]);
    expect(names(e)).toEqual(expect.arrayContaining(['Embodiment of Battle', 'Devouring Dark Form']));
  });
  it('a Liturgist Sustains with a Step from level 9', () => {
    const { e, hero, state } = rite(9, [REVELER, LURKER, STEWARD], { subclass: 'Liturgist' }, { places: { foe0: [9, 9] } });
    e.act('Trickster’s Mirrors', hero.at);
    nextTurn(e, hero);
    e.act('Step', offered(e, 'Step')[0]);
    const left = e.actions;
    expect(e.act('Sustain: Trickster’s Mirrors', hero.at)).toBe(true);
    expect([e.actions, state.mirrors]).toEqual([left, 2]);
  });
  it('a Shaman’s familiar restores a Focus Point once', () => {
    const { e, hero, state } = rite(1, [WITNESS, LURKER], { subclass: 'Shaman' });
    expect(names(e)).not.toContain('Familiar Focus');
    e.act('Embodiment of Battle', hero.at);
    expect(state.focus).toBe(0);
    expect(e.act('Familiar Focus', hero.at)).toBe(true);
    expect(state.focus).toBe(1);
    state.focus = 0;
    expect(names(e)).not.toContain('Familiar Focus');
  });
});

describe('Vessel spells', () => {
  it('Earth’s Bile burns, and bursts again when Sustained', () => {
    const { e, hero, foe, lost } = rite(3, [STEWARD, LURKER], {}, { places: { foe0: [7, 4] }, d20: 2 });
    e.act('Earth’s Bile', foe.at);
    // Level 3 casts it at rank 2, which is still 1d4 of each. The die of 2 is a failed save.
    expect(lost()).toBeGreaterThanOrEqual(8);
    expect(foe.fireDice).toBeGreaterThan(0);
    foe.hp = 500;
    nextTurn(e, hero);
    foe.hp = 500;
    expect(e.act('Sustain: Earth’s Bile', foe.at)).toBe(true);
    expect(lost()).toBeGreaterThanOrEqual(8);
  });
  it('Embodiment of Battle helps Strikes, weakens spells and gives Reactive Strike', () => {
    const { e, hero, foe } = rite(7, [WITNESS, LURKER, STEWARD], { weapon: 'Mace' });
    const dc = hero.spellDc, bonus = () => { const from = e.history.length; e.act('Strike', foe.at); again(e); return Number(e.history.slice(from).join('\n').match(/d20 \d+ ([+-]\d+) =/)![1]); };
    const before = bonus();
    e.act('Embodiment of Battle', hero.at);
    expect([bonus() - before, hero.spellDc - dc]).toEqual([2, -2]);
    e.index = e.order.indexOf(foe);
    const from = e.history.length;
    animist.beforeEnemy!(e, foe, 'move');
    expect(e.history.slice(from)).toContain(`Animist · Reactive Strike → ${foe.name}`);
    expect(hero.reaction).toBe(false);
  });
  it('Garden of Healing mends everyone near, but nobody by two castings', () => {
    const { e, hero } = rite(5, [CUSTODIAN, LURKER], {}, { places: { Fighter: [4, 5] } }), fighter = e.order.find(u => u.name === 'Fighter')!;
    fighter.hp = hero.hp = 10;
    e.act('Garden of Healing', hero.at);
    expect([hero.hp, fighter.hp]).toEqual([22, 22]);
    expect(animistAura(e).length).toBeGreaterThan(8);
    e.sustained = [];
    hero.effects = [];
    again(e);
    e.animist.focus = 1;
    expect(offered(e, 'Garden of Healing')).toEqual([]);
  });
  it('River Carving Mountains is a Stride that leaves rough ground', () => {
    const { e, hero } = rite(1, [VANGUARD, LURKER], {}, { places: { foe0: [9, 9] } }), to = offered(e, 'River Carving Mountains').find(at => at.feet(hero.at) === 15)!;
    expect(e.act('River Carving Mountains', to)).toBe(true);
    expect(hero.at).toBe(to);
    expect(e.zones.some(z => z.name === 'River Carving Mountains' && z.squares.includes(to))).toBe(true);
    expect(hero.level('speedBonus')).toBe(10);
  });
  it('Devouring Dark Form reaches 10 feet, and grabs when Sustained', () => {
    const { e, hero, foe, lost } = rite(3, [LURKER, STEWARD], {}, { places: { foe0: [6, 4] }, d20: 19 });
    e.act('Devouring Dark Form', hero.at);
    expect(e.act('Tentacle Strike', foe.at)).toBe(true);
    expect(lost()).toBeGreaterThan(0);
    nextTurn(e, hero);
    foe.at = sq(6, 4); hero.at = sq(4, 4);
    expect(e.act('Sustain: Devouring Dark Form', foe.at)).toBe(true);
    expect(foe.from('grabbed', hero) || foe.from('restrained', hero)).toBeTruthy();
  });
  it('Darkened Forest Form takes a shape, changes it by Sustaining, and ends without', () => {
    expect(names(rite(1, [STALKER, STEWARD]).e).some(n => n.startsWith('Darkened Forest Form'))).toBe(false);
    const { e, hero } = rite(5, [STALKER, STEWARD], {}, { places: { foe0: [9, 9] } }), maxHp = hero.maxHp;
    e.act('Darkened Forest Form (Bear)', hero.at);
    expect(hero.form?.name).toBe('Bear');
    expect(names(e).some(n => n.startsWith('Apparition: ') || n === 'Heal touch')).toBe(false);
    nextTurn(e, hero);
    expect(e.act('Darkened Forest Form: Wolf', hero.at)).toBe(true);
    expect(hero.form?.name).toBe('Wolf');
    nextTurn(e, hero);
    nextTurn(e, hero);
    expect([hero.form, hero.maxHp]).toEqual([null, maxHp]);
  });
  it('Trickster’s Mirrors take blows until they break', () => {
    const { e, hero, foe, state } = rite(5, [REVELER, STEWARD], {}, { d20: 19 });
    e.act('Trickster’s Mirrors', hero.at);
    expect(state.mirrors).toBe(1);
    e.index = e.order.indexOf(foe);
    const hp = hero.hp;
    // The highest d6 means that the mirror takes the hit.
    for (let i = 0; i < 6 && state.mirrors > 0; i++) { e.actions = 3; e.enemyStep(); if (e.active !== foe) e.index = e.order.indexOf(foe); }
    expect(state.mirrors).toBe(0);
    expect(hero.hp).toBe(hp);
    expect(e.history.some(l => l.includes('A mirror breaks instead'))).toBe(true);
  });
  it('damage without an attack breaks every mirror', () => {
    const { e, hero, foe, state } = rite(5, [REVELER, STEWARD]);
    e.act('Trickster’s Mirrors', hero.at);
    state.mirrors = 3;
    e.index = e.order.indexOf(foe);
    damage(e, hero, 5, false, false);
    expect(state.mirrors).toBe(0);
  });
  it('Discomfiting Whisper makes the worse die count', () => {
    const { e, hero, foe } = rite(3, [IMPOSTOR, STEWARD], {}, { d20: 1 });
    e.act('Discomfiting Whisper', hero.at);
    e.index = (e.order.indexOf(foe) + e.order.length - 1) % e.order.length;
    e.endTurn();
    expect(e.active).toBe(foe);
    expect(foe.level('misfortune')).toBe(1);
  });
  it('Nymph’s Grace confuses foes that start beside the Animist, who is never their target', () => {
    const { e, hero, foe } = rite(9, [MONARCH, STEWARD, LURKER], {}, { d20: 1 });
    e.act('Nymph’s Grace', hero.at);
    e.index = (e.order.indexOf(foe) + e.order.length - 1) % e.order.length;
    e.endTurn();
    expect(foe.level('confused')).toBeGreaterThan(0);
    expect(foe.from('charmed', hero)).toBeTruthy();
  });
  it('Store Time pays for one of the Animist’s reactions', () => {
    const { e, hero, foe, state } = rite(5, [ECHO, STEWARD]);
    e.act('Store Time', hero.at);
    expect(state.stored).toBe(true);
    e.index = e.order.indexOf(foe);
    e.actions = 3;
    e.modes.set('Animist:Interposing Earth', 'Always React');
    for (let i = 0; i < 4 && state.stored; i++) e.enemyStep();
    expect([state.stored, hero.reaction]).toEqual([false, true]);
    expect(e.history).toContain('Animist · Interposing Earth');
  });
  it('are Sustained or end', () => {
    const { e, hero } = rite(3, [IMPOSTOR, STEWARD], {}, { places: { foe0: [9, 9] } });
    e.act('Discomfiting Whisper', hero.at);
    nextTurn(e, hero);
    e.act('Sustain: Discomfiting Whisper', hero.at);
    nextTurn(e, hero);
    expect(has(hero, 'Discomfiting Whisper')).toBe(true);
    nextTurn(e, hero);
    expect(has(hero, 'Discomfiting Whisper')).toBe(false);
  });
});

describe('Feats', () => {
  it('need the right apparition', () => {
    const legal = (spirits: string[], ...feats: string[]) => validateSelection('Animist', 6, feats, 'Medium', undefined, 0, Object.fromEntries(spirits.map((name, i) => [`apparition${i + 1}`, name]))).valid;
    expect(legal([WITNESS, LURKER], 'Grudge Strike')).toBe(true);
    expect(legal([STEWARD, LURKER], 'Grudge Strike')).toBe(false);
  });
  it('Channeler’s Stance adds the rank to energy damage', () => {
    const cast = (stance: boolean) => {
      const { e, hero, foe, lost } = rite(5, [STEWARD, LURKER], { feats: ["Channeler's Stance"] }, { places: { foe0: [8, 4] } });
      if (stance) expect(e.act("Channeler's Stance", hero.at)).toBe(true);
      again(e);
      foe.save = () => -50;
      e.act('Apparition: Fireball R3', foe.at);
      return lost();
    };
    // Doubled by the critical failure.
    expect(cast(true) - cast(false)).toBe(6);
  });
  it('Apparition’s Enhancement follows a spell and adds 1d6', () => {
    const { e, hero } = rite(4, [STEWARD, LURKER], { feats: ["Apparition's Enhancement"] });
    expect(names(e)).not.toContain("Apparition's Enhancement");
    e.act('Earth’s Bile', sq(8, 8));
    e.act('Bless R1', hero.at);
    if (!names(e).includes("Apparition's Enhancement")) { again(e); e.act('Apparition: Grim Tendrils R1', e.options().find(o => o.name === 'Apparition: Grim Tendrils R1')!.targets[0]); }
    expect(e.act("Apparition's Enhancement", hero.at)).toBe(true);
    expect(e.imbueSides).toBe(6);
    expect(names(e)).not.toContain("Apparition's Enhancement");
  });
  it('Grudge Strike hits at +2 for 2d6 more', () => {
    const { e, foe, lost } = rite(6, [WITNESS, LURKER], { feats: ['Grudge Strike'], weapon: 'Mace' }, { d20: 15 });
    const roll = (name: string) => { const from = e.history.length; foe.hp = 500; e.act(name, foe.at); again(e); return [Number(e.history.slice(from).join('\n').match(/d20 \d+ ([+-]\d+) =/)![1]), lost()]; };
    const [plain, hurt] = roll('Strike'), [spiteful, worse] = roll('Grudge Strike');
    expect(spiteful - plain).toBe(2);
    expect(worse).toBeGreaterThan(hurt);
  });
  it('Grasping Spirits Spell reaches further and pulls', () => {
    const { e, hero, foe } = rite(3, [STEWARD, IMPOSTOR], { feats: ['Grasping Spirits Spell'] }, { places: { Animist: [0, 4], foe0: [9, 4] }, d20: 2 });
    expect(offered(e, 'Apparition: Ill Omen R1')).not.toContain(foe.at);
    e.act('Grasping Spirits Spell', hero.at);
    expect(offered(e, 'Apparition: Ill Omen R1')).toContain(foe.at);
    e.act('Apparition: Ill Omen R1', foe.at);
    expect(foe.at.feet(hero.at)).toBeLessThan(45);
    again(e);
    expect(names(e)).not.toContain('Grasping Spirits Spell');
  });
  it('Apparition’s Quickening costs an apparition and saves an action', () => {
    const { e, hero, state } = rite(10, [STEWARD, IMPOSTOR, LURKER], { feats: ["Apparition's Quickening"] });
    expect(e.act(`Quickening: ${IMPOSTOR}`, hero.at)).toBe(true);
    expect(attuned(e, hero).map(a => a.name)).toEqual([STEWARD, LURKER]);
    const option = e.options().find(o => o.name === 'Apparition: Grim Tendrils R1')!;
    expect(option.cost).toBe(1);
    expect(e.options().find(o => o.name === 'Apparition: Grim Tendrils R5')!.cost).toBe(2);
    expect(state.primary).toEqual([STEWARD, LURKER]);
  });
  it('Apparition’s Reflection casts from a spent slot, and confuses', () => {
    const { e, hero, state } = rite(8, [STEWARD, IMPOSTOR, LURKER], { feats: ["Apparition's Reflection"] });
    expect(names(e).some(n => n.startsWith('Reflection: '))).toBe(false);
    state.slots[2] = 0;
    const option = e.options().find(o => o.name === 'Reflection: Grim Tendrils R2')!;
    expect(e.act(option.name, option.targets[0])).toBe(true);
    expect(hero.level('confused')).toBeGreaterThan(0);
    expect(state.slots[2]).toBe(0);
  });
  it('Blazing Spirit resists a melee hit and burns the attacker', () => {
    const { e, hero, foe } = rite(6, [WITNESS, LURKER], { feats: ['Blazing Spirit'] }, { d20: 18 });
    e.modes.set('Animist:Blazing Spirit', 'Always React');
    hero.hp = 300;
    e.index = e.order.indexOf(foe);
    for (let i = 0; i < 6 && !e.history.some(l => l.includes('Blazing Spirit')); i++) { e.actions = 3; e.enemyStep(); if (e.active !== foe) { e.index = e.order.indexOf(foe); hero.reaction = true; } }
    expect(e.history).toContain('Animist · Blazing Spirit · resists 6');
    expect(foe.fireDice).toBeGreaterThan(0);
  });
});

describe('Apparition spells', () => {
  it('Protector Tree takes blows for heroes beside it', () => {
    const { e, hero, foe } = rite(1, [CUSTODIAN, LURKER], {}, { d20: 18 }), spot = offered(e, 'Apparition: Protector Tree R1').find(at => at.feet(hero.at) === 5 && at.feet(foe.at) <= 5)!;
    e.act('Apparition: Protector Tree R1', spot);
    const hp = hero.hp;
    e.index = e.order.indexOf(foe);
    for (let i = 0; i < 6 && !e.history.some(l => l.startsWith('Protector Tree takes')); i++) { e.actions = 3; e.enemyStep(); if (e.active !== foe) e.index = e.order.indexOf(foe); }
    const line = e.history.find(l => l.startsWith('Protector Tree takes'))!;
    expect(line).toBeDefined();
    expect(hp - hero.hp).toBeLessThan(hp);
  });
  it('Charm keeps a foe off its caster until the caster acts against it', () => {
    const { e, hero, foe } = rite(1, [MONARCH, LURKER], {}, { d20: 1 });
    if (!offered(e, 'Apparition: Charm R1').includes(foe.at)) return;
    e.act('Apparition: Charm R1', foe.at);
    expect(foe.from('charmed', hero)).toBeTruthy();
    again(e);
    e.act('Strike', foe.at);
    expect(foe.from('charmed', hero)).toBeFalsy();
  });
  it('walls of ice and stone stand in the way', () => {
    for (const [spirit, wall] of [[LURKER, 'Wall of Ice'], [STEWARD, 'Wall of Stone']]) {
      const { e } = rite(9, [spirit, REVELER, IMPOSTOR], {}, { places: { foe0: [9, 9] } }), before = e.board.cells().filter(c => e.board.isOpen(c)).length;
      expect(e.act(`Apparition: ${wall} R5`, offered(e, `Apparition: ${wall} R5`)[0]), wall).toBe(true);
      expect(e.board.cells().filter(c => e.board.isOpen(c)).length, wall).toBeLessThan(before);
    }
  });
});

describe('Suggested builds', () => {
  it('are legal and complete at every level, with any primary apparition', () => {
    for (const subclass of ['Liturgist', 'Medium', 'Seer', 'Shaman']) for (const { name } of APPARITIONS) for (let level = 1; level <= 10; level++) {
      const build = completeBuild('Animist', level, { subclass, choices: { apparition1: name } }, null), where = `${subclass}, ${name}, ${level}`;
      expect(resolve('Animist', level, build).errors, where).toEqual([]);
      expect(Object.values(openChoices('Animist', level, build)), where).toEqual([0, 0, 0, 0]);
    }
  });
  it('explain every feat, action and spell, and list them where they belong', () => {
    const { e, hero } = rite(10, [WITNESS, LURKER, STEWARD]);
    for (const name of ['Circle of Spirits: x', 'Quickening: x', 'Shadowed Wings: x', 'Tentacle Strike', 'Frenzied Fangs Strike', 'Frenzied Claws Strike', 'Dismiss Form', 'Shield', 'Darkened Forest Form: Bear', 'Darkened Forest Form (Bat)', 'Apparition: Fireball R3', 'Reflection: Heal 1 R2',
      ...featsFor('Animist', 10).flatMap(f => f.effect.grantsAction ?? []), ...VESSEL_SPELLS.map(s => s.name), ...APPARITION_SPELLS.map(s => s.name)]) expect(describeAction(e, hero, name), name).not.toBe('');
    for (const name of ['Tentacle Strike', 'Grudge Strike', 'Roaring Heart', 'Frenzied Claws Strike']) expect(categoryOf(name), name).toBe('Attack');
    for (const name of ['Apparition: Fireball R3', 'Reflection: Heal 1 R2', 'Darkened Forest Form: Bear', ...VESSEL_SPELLS.map(s => s.name)]) expect(categoryOf(name), name).toBe('Spells');
    expect(spellOf('Apparition: Fireball R3')?.name).toBe('Fireball');
    expect([prettyName('Apparition: Fireball R3'), prettyName('Darkened Forest Form (Bear)')]).toEqual(['Fireball, rank 3', 'Bear']);
  });
  it('list the reactions their apparitions allow', () => {
    const list = (spirits: string[], feats: string[] = []) => reactionsOf(rite(6, spirits, { feats }).hero).map(r => r.name);
    expect(list([WITNESS, STEWARD], ['Blazing Spirit'])).toEqual(expect.arrayContaining(['Shield Block', 'Reactive Strike', 'Interposing Earth', 'Blazing Spirit']));
    expect(list([LURKER, REVELER]).filter(n => n !== 'Aid')).toEqual([]);
  });
});

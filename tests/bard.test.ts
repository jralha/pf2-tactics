import { describe, expect, it } from 'vitest';
import { ANTHEM, countered, DIRGE, isComposition, looksAway, OVERTURE, playing, RALLYING, sinkTo, STRENGTH, TRIPLE, uplift, versed, WALLS } from '../src/rules/bard';
import { resolve } from '../src/rules/character';
import { Degree } from '../src/rules/checks';
import { damage, strike } from '../src/rules/combat';
import type { Combatant } from '../src/rules/combatant';
import { afflict } from '../src/rules/effects';
import { type Build, Encounter } from '../src/rules/encounter';
import { featsFor, grantedFeats, validateSelection } from '../src/rules/feats';
import { cloneBattle } from '../src/rules/forecast';
import { sq } from '../src/rules/grid';
import { knowledgeMod, recall } from '../src/rules/knowledge';
import { demoralize, feint, proficiency, skillMod } from '../src/rules/maneuvers';
import { beforeEnemy, onMoved } from '../src/rules/hooks';
import { modeKey, reactionsOf } from '../src/rules/reactions';
import { fitRepertoire, knownSpells, museSpell, repertoire, signaturesOf } from '../src/rules/repertoire';
import { cantripChoices, getPrepared, slotsFor, spellNamed, spellsFor, validateSpells } from '../src/rules/spells';
import { ORDER_DONE } from '../src/rules/tactics';
import { SUBCLASSES } from '../src/rules/subclasses';
import { categoryOf, describeAction, spellOf } from '../src/view/describe';
import { fixDice, offered, scene } from './support/scene';

const PARTY = ['Bard', 'Fighter', 'Cleric', 'Rogue', 'Wizard'];
const COUNTER = 'Counter Performance', LINGERING = 'Lingering Composition', FORTISSIMO = 'Fortissimo Composition';
type Places = Record<string, [number, number]>;
/** A Bard with a foe to the east, and the party close by. */
function stage(level: number, feats: string[] = [], { places = {}, build = {}, d20 = 10, muse = 'Maestro' }: { places?: Places; build?: Partial<Build>; d20?: number; muse?: string } = {}) {
  const s = scene(level, { Bard: { feats, subclass: muse, ...build }, Fighter: { feats: [], weapon: 'Longsword', other: 'Steel shield' } }, 'Bard',
    { Bard: [4, 4], Fighter: [4, 5], Cleric: [3, 4], Rogue: [3, 5], Wizard: [3, 3], foe0: [5, 4], ...places }, PARTY);
  fixDice(s.e, d20);
  for (const u of s.foes) Object.assign(u, { hp: 500, maxHp: 500, reaction: false });
  for (const u of s.e.order) if (!u.hostile) u.reaction = true;
  // Everything a test offers, it takes. Counter Performance would end other compositions, so it has tests of its own.
  for (const r of reactionsOf(s.hero)) s.e.modes.set(modeKey('Bard', r.name), r.name === COUNTER ? 'Don’t React' : 'Always React');
  const who = (name: string) => s.e.order.find(u => u.name === name)!;
  return { ...s, who, foe: s.foes[0], state: s.e.bard, lost: (t = s.foes[0]) => 500 - t.hp };
}
const names = (e: Encounter) => e.options().filter(o => o.targets.length > 0).map(o => o.name);
const has = (u: Combatant, name: string) => u.effects.some(x => x.name === name);
const play = (e: Encounter, name: string, at = offered(e, name)[0]) => expect(at !== undefined && e.act(name, at), name).toBe(true);
/** Go on to the Bard's next turn, with everyone else standing still. */
function nextTurn(e: Encounter, hero: Combatant, each: () => void = () => {}) { for (let i = 0; i < 40; i++) { e.endTurn(); each(); if (e.active === hero) return; } throw new Error('no turn'); }

describe('The repertoire', () => {
  it('knows as many spells of each rank as it has slots, and one from the muse', () => {
    expect(slotsFor('Bard', 1, 'Maestro')).toEqual({ 1: 2 });
    expect(slotsFor('Bard', 2, 'Maestro')).toEqual({ 1: 3 });
    expect(slotsFor('Bard', 5, 'Maestro')).toEqual({ 1: 3, 2: 3, 3: 2 });
    expect(cantripChoices('Bard')).toBe(5);
    for (const { name: muse } of SUBCLASSES.Bard!) for (let level = 1; level <= 10; level++) {
      const known = knownSpells('Bard', level, muse, {}), extra = spellNamed(museSpell('Bard', muse)) ? 1 : 0;
      for (const [rank, slots] of Object.entries(slotsFor('Bard', level, muse))) {
        const names = known[Number(rank)];
        expect(new Set(names).size, `${muse} ${level} ${rank}`).toBe(slots + (rank === '1' ? extra : 0));
        for (const name of names) expect(spellNamed(name)!.traditions, name).toContain('occult');
      }
    }
  });
  it('casts any spell it knows with any slot of its rank', () => {
    const { e, hero, foe } = stage(1, [], { build: { spells: { 1: ['Fear', 'Biting Words'] } } });
    expect(getPrepared(e, hero).filter(p => p.rank === 1).map(p => p.spell.name).sort()).toEqual(['Biting Words', 'Fear', 'Soothe']);
    play(e, 'Fear R1', foe.at);
    expect(hero.slots[1]).toBe(1);
    e.actions = 3;
    play(e, 'Fear R1', foe.at);
    expect(hero.slots[1]).toBe(0);
    e.actions = 3;
    expect(names(e).filter(n => / R1$/.test(n))).toEqual([]);
  });
  it('heightens signature spells from level 3', () => {
    expect(signaturesOf('Bard', 2, 'Maestro', {})).toEqual({});
    const plan = { spells: { 1: ['Fear', 'Bless'] }, signatures: { 1: 'Fear' } };
    expect(signaturesOf('Bard', 5, 'Maestro', plan)[1]).toBe('Fear');
    const list = repertoire('Bard', 5, 'Maestro', plan).filter(s => s.name === 'Fear').map(s => s.rank);
    expect(list.sort()).toEqual([1, 2, 3]);
    expect(repertoire('Bard', 5, 'Maestro', plan).filter(s => s.name === 'Bless').map(s => s.rank)).toEqual([1]);
  });
  it('keeps only legal choices', () => {
    expect(validateSpells('Bard', 1, 'Maestro', [], { 1: ['Fear', 'Fear'] })).not.toEqual([]);
    expect(validateSpells('Bard', 1, 'Maestro', [], { 1: ['Soothe'] })).not.toEqual([]);
    expect(validateSpells('Bard', 1, 'Maestro', [], { 1: ['Fear', 'Bless'] })).toEqual([]);
    expect(validateSpells('Bard', 1, 'Maestro', [], { 1: ['Breathe Fire'] })).not.toEqual([]);
    expect(fitRepertoire('Bard', 5, 'Maestro', { signatures: { 1: 'Fireball' } }).errors).toHaveLength(1);
    expect(fitRepertoire('Bard', 5, 'Polymath', { studied: 'Slow', feats: [] }).kept.studied).toBeUndefined();
    expect(fitRepertoire('Bard', 5, 'Polymath', { studied: 'Slow', feats: ['Esoteric Polymath'] }).kept.studied).toBe('Slow');
    expect(resolve('Bard', 5, { feats: [], subclass: 'Maestro', signatures: { 1: 'Fireball' } }).build.signatures).toBeUndefined();
  });
  it('has enough occult spells to choose from, each with a description', () => {
    for (let rank = 1; rank <= 5; rank++) expect(spellsFor('Bard', rank).length, `rank ${rank}`).toBeGreaterThan(12);
    const { e, hero } = stage(10);
    for (const { name, rank } of repertoire('Bard', 10, 'Maestro', {})) expect(describeAction(e, hero, `${name} R${rank}`).length, name).toBeGreaterThan(20);
  });
});

describe('Muses and feats', () => {
  it('give their own feat, and a second muse opens more', () => {
    expect(grantedFeats('Bard', {}, 'Warrior', 1, [])).toEqual(['Martial Performance']);
    expect(grantedFeats('Bard', {}, 'Warrior', 2, ['Multifarious Muse (Enigma)'])).toEqual(['Martial Performance', 'Bardic Lore']);
    expect(validateSelection('Bard', 4, ['Courageous Advance'], 'Maestro').valid).toBe(false);
    expect(validateSelection('Bard', 4, ['Multifarious Muse (Warrior)', 'Courageous Advance'], 'Maestro').valid).toBe(true);
  });
  it('are all described', () => {
    expect(featsFor('Bard', 10).length).toBeGreaterThan(50);
    for (const f of featsFor('Bard', 10)) expect(f.effect.combatRule.length, f.name).toBeGreaterThan(15);
  });
  it('set the size of the focus pool', () => {
    expect(stage(1).e.bard.maxFocus).toBe(2);
    expect(stage(1, [], { muse: 'Warrior' }).e.bard.maxFocus).toBe(1);
    expect(stage(10, [FORTISSIMO, 'Ode to Ouroboros', 'Hymn of Healing']).e.bard.maxFocus).toBe(3);
  });
});

describe('Compositions', () => {
  it('Courageous Anthem helps everyone in range with attacks, damage and fear, until the next turn', () => {
    const { e, hero, who, state } = stage(1, [], { places: { Wizard: [3, 3] } });
    play(e, ANTHEM);
    for (const name of PARTY) { expect(who(name).level('attackStatus'), name).toBe(1); expect(who(name).level('damageStatus')).toBe(1); }
    expect(e.actions).toBe(2);
    expect(state.performed).toBe(true);
    // One composition a turn.
    expect(names(e).filter(isComposition)).toEqual([]);
    nextTurn(e, hero);
    expect(who('Fighter').level('attackStatus')).toBe(0);
    expect(playing(hero)).toEqual([]);
    expect(names(e)).toContain(ANTHEM);
  });
  it('adds to the damage of spells', () => {
    const plain = stage(1), sung = stage(1);
    play(sung.e, ANTHEM);
    for (const { e, foe } of [plain, sung]) play(e, 'Needle Darts', foe.at);
    expect(sung.lost()).toBeGreaterThan(plain.lost());
  });
  it('end the one before', () => {
    const { e, hero, who } = stage(6, [RALLYING]);
    play(e, ANTHEM);
    e.bard.performed = false;
    play(e, RALLYING);
    expect(playing(hero)).toEqual([RALLYING]);
    expect(has(who('Fighter'), ANTHEM)).toBe(false);
    expect([who('Fighter').level('acStatus'), who('Fighter').level('saveStatus'), who('Fighter').level('resistPhysical')]).toEqual([1, 1, 1]);
  });
  it('Lingering Composition costs a Focus Point only on a success, and lasts three or four rounds', () => {
    for (const [d20, rounds, paid] of [[2, 1, 0], [12, 3, 1], [20, 4, 1]] as const) {
      const { e, hero, state } = stage(1, [], { d20 });
      play(e, LINGERING);
      play(e, ANTHEM);
      expect(hero.effects.find(x => x.kind === 'performing')!.turns, `d20 ${d20}`).toBe(rounds);
      expect(state.maxFocus - state.focus).toBe(paid);
    }
  });
  it('Fortissimo Composition raises the bonus', () => {
    const { e, who, state } = stage(8, [FORTISSIMO], { d20: 15 });
    play(e, FORTISSIMO);
    play(e, ANTHEM);
    expect(who('Rogue').level('attackStatus')).toBeGreaterThan(1);
    expect(state.focus).toBe(state.maxFocus - 1);
  });
  it('a spellshape is wasted on anything else, and costs no Focus Point', () => {
    const { e, foe, state } = stage(1, [], { d20: 15 });
    play(e, LINGERING);
    play(e, 'Demoralize', foe.at);
    expect(e.shape).toBe('');
    expect(state.focus).toBe(state.maxFocus);
  });
  it('Dirge of Doom frightens without a save, and holds foes there', () => {
    const { e, hero, foe } = stage(6, [DIRGE]);
    play(e, DIRGE);
    expect(foe.frightened).toBe(1);
    for (let i = 0; i < 40 && e.active !== foe; i++) e.endTurn();
    e.endTurn();
    expect(foe.frightened).toBe(1);
    foe.at = sq(9, 9);
    onMoved(e, foe, sq(5, 4), false);
    expect(foe.level('dread')).toBe(0);
    for (let i = 0; i < 80 && e.active !== hero; i++) e.endTurn();
  });
  it('Song of Strength and Triple Time help with Athletics and Speed', () => {
    const { e, who } = stage(4, [STRENGTH, TRIPLE], { muse: 'Warrior' });
    const before = [skillMod(e, who('Fighter'), 'Athletics'), e.speedOf(who('Rogue'))];
    play(e, STRENGTH);
    expect(skillMod(e, who('Fighter'), 'Athletics')).toBe(before[0] + 1);
    e.bard.performed = false;
    play(e, TRIPLE);
    expect(e.speedOf(who('Rogue'))).toBe(before[1] + 10);
    expect(skillMod(e, who('Fighter'), 'Athletics')).toBe(before[0]);
  });
  it('Uplifting Overture Aids the ally’s next skill check, with the Bard’s reaction', () => {
    const { e, hero, who } = stage(2, [OVERTURE]);
    play(e, OVERTURE, who('Rogue').at);
    expect(uplift(e, who('Fighter'))).toBe(0);
    expect(uplift(e, who('Rogue'))).toBeGreaterThan(0);
    expect(hero.reaction).toBe(false);
    expect(who('Rogue').level('uplifted')).toBe(0);
  });
  it('House of Imaginary Walls stops foes and nobody else', () => {
    const { e, hero, who, foe } = stage(10, [WALLS], { places: { foe0: [9, 4] } });
    play(e, WALLS, sq(5, 4));
    const wall = e.kineticist.walls.find(w => w.name === WALLS)!;
    expect(wall.squares).toHaveLength(2);
    expect(wall.squares.every(at => e.board.isOpen(at))).toBe(true);
    e.index = e.order.indexOf(foe);
    foe.at = sq(6, 4);
    for (const at of wall.squares) expect(e.moves().has(at)).toBe(false);
    e.index = e.order.indexOf(who('Fighter'));
    expect(wall.squares.some(at => e.moves().has(at))).toBe(true);
    nextTurn(e, hero);
    expect(e.kineticist.walls).toEqual([]);
  });
  it('Hymn of Healing heals each turn while it is Sustained', () => {
    const { e, hero, who, state } = stage(5, ['Hymn of Healing']);
    who('Fighter').hp = 10;
    play(e, 'Hymn of Healing', who('Fighter').at);
    expect(state.focus).toBe(state.maxFocus - 1);
    expect(who('Fighter').tempHp).toBe(6);
    nextTurn(e, hero);
    expect(who('Fighter').hp).toBe(16);
    play(e, 'Sustain: Hymn of Healing');
    nextTurn(e, hero);
    expect(who('Fighter').hp).toBe(22);
    nextTurn(e, hero);
    expect(has(who('Fighter'), 'Hymn of Healing')).toBe(false);
  });
  it('Songbird’s Call moves with the Bard and hurts others', () => {
    const { e, hero, foe } = stage(8, ["Songbird's Call"], { muse: 'Zoophonia', places: { foe0: [5, 4] } });
    play(e, "Songbird's Call");
    const zone = e.zones.find(z => z.name === "Songbird's Call")!;
    expect(zone.squares).toContain(foe.at);
    const before = foe.hp;
    for (let i = 0; i < 40; i++) { const mine = e.active === foe; e.endTurn(); if (mine) break; }
    expect(foe.hp).toBeLessThan(before);
    hero.at = sq(0, 0);
    onMoved(e, hero, sq(4, 4), false);
    expect(zone.squares).not.toContain(foe.at);
  });
  it('Symphony of the Unfettered Heart frees an ally', () => {
    const name = 'Symphony of the Unfettered Heart', { e, who, foe } = stage(10, [name], { d20: 15 });
    expect(offered(e, name)).toEqual([]);
    afflict(e, who('Fighter'), 'grabbed', 1, 'battle', { source: foe, name: 'Grab', dc: 20 });
    play(e, name, who('Fighter').at);
    expect(who('Fighter').level('grabbed')).toBe(0);
  });
  it('Theatrical Throwdown hurts a foe that cannot perform', () => {
    const { e, foes, lost } = stage(10, ['Theatrical Throwdown'], { muse: 'Trickster', places: { foe0: [9, 9], foe1: [5, 4] } }), foe = foes[1];
    play(e, 'Theatrical Throwdown', foe.at);
    for (let i = 0; i < 40 && e.active !== foe; i++) e.endTurn();
    expect(lost(foe)).toBeGreaterThan(0);
    expect(foe.level('attackPenalty')).toBe(1);
  });
});

describe('Spellshapes for compositions', () => {
  it('In Tune sings from an ally', () => {
    const { e, hero, who } = stage(4, ['In Tune'], { places: { Wizard: [9, 9], Bard: [0, 0], Fighter: [5, 5] } });
    play(e, 'In Tune');
    expect(offered(e, ANTHEM)).toContain(who('Fighter').at);
    play(e, ANTHEM, who('Fighter').at);
    expect(hero.level('inspired')).toBe(1);
    expect(who('Wizard').level('inspired')).toBe(1);
  });
  it('Harmonize keeps two compositions going', () => {
    const { e, hero, who } = stage(6, ['Harmonize', RALLYING]);
    play(e, 'Harmonize');
    play(e, ANTHEM);
    play(e, RALLYING);
    expect(playing(hero).sort()).toEqual([ANTHEM, RALLYING]);
    expect([who('Rogue').level('attackStatus'), who('Rogue').level('acStatus')]).toEqual([1, 1]);
    nextTurn(e, hero);
    expect(playing(hero)).toEqual([]);
  });
  it('Courageous Advance and Assault give one ally a reaction', () => {
    const { e, who, foe, lost } = stage(10, ['Courageous Advance', 'Courageous Assault'], { muse: 'Warrior', places: { Fighter: [5, 5] } });
    play(e, 'Courageous Assault');
    play(e, ANTHEM);
    const orders = names(e);
    expect(orders).toContain('Order: Fighter, Strike');
    expect(orders.every(n => n.startsWith('Order: ') || n === ORDER_DONE)).toBe(true);
    play(e, 'Order: Fighter, Strike', foe.at);
    expect(lost()).toBeGreaterThan(0);
    expect(who('Fighter').reaction).toBe(false);
    expect(names(e).some(n => n.startsWith('Order: '))).toBe(false);
    e.bard.performed = false;
    e.actions = 3;
    play(e, 'Courageous Advance');
    play(e, ANTHEM);
    expect(names(e)).toContain('Order: Rogue, Stride');
    play(e, ORDER_DONE);
    expect(who('Rogue').reaction).toBe(true);
  });
  it('Call and Response lets an ally extend the song', () => {
    const { e, hero, who } = stage(8, ['Call and Response']);
    play(e, 'Call and Response');
    play(e, ANTHEM);
    for (let i = 0; i < 40 && e.active !== who('Fighter'); i++) e.endTurn();
    play(e, 'Respond');
    expect(names(e)).not.toContain('Respond');
    for (let i = 0; i < 40 && e.active !== hero; i++) e.endTurn();
    expect(who('Rogue').level('inspired')).toBe(1);
  });
  it('Directed Audience offers a cone for an ally out of reach', () => {
    const { e, who, foe } = stage(6, ['Directed Audience', DIRGE], { places: { foe0: [8, 4], foe1: [0, 9], foe2: [1, 9], Bard: [0, 4] } });
    // The foe is 40 feet away: outside the emanation, inside the cone.
    expect(offered(e, `${DIRGE} (cone)`)).toContain(sq(1, 4));
    play(e, `${DIRGE} (cone)`, sq(1, 4));
    expect(foe.frightened).toBe(1);
    expect(has(who('Fighter'), DIRGE)).toBe(false);
  });
});

describe('Other feats', () => {
  it('Martial Performance extends the Anthem once after a hit', () => {
    const { e, hero, foe } = stage(1, [], { muse: 'Warrior', d20: 18 });
    play(e, ANTHEM);
    play(e, 'Strike', foe.at);
    play(e, 'Strike', foe.at);
    expect(hero.effects.find(x => x.kind === 'performing')!.turns).toBe(2);
  });
  it('Performance stands in for other skills', () => {
    const { e, hero, foe } = stage(1, [], { muse: 'Polymath', d20: 20 });
    demoralize(e, hero, foe);
    expect(foe.frightened).toBeGreaterThan(0);
    const t = stage(1, [], { muse: 'Trickster', d20: 15 });
    expect(feint(t.e, t.hero, t.foe)).toBeGreaterThanOrEqual(Degree.Success);
  });
  it('Bardic Lore, Eclectic Skill and Assured Knowledge help with what it knows', () => {
    const plain = stage(8), lore = stage(8, ['Assured Knowledge'], { muse: 'Enigma', d20: 2 }), eclectic = stage(8, ['Eclectic Skill'], { muse: 'Polymath', build: { increases: ['Occultism', 'Performance', 'Occultism'] } });
    expect(knowledgeMod(lore.e, lore.hero, lore.foe)).toBeGreaterThanOrEqual(lore.hero.int + 10);
    expect(proficiency(eclectic.e, eclectic.hero, 'Thievery')).toBeGreaterThanOrEqual(8);
    expect(proficiency(plain.e, plain.hero, 'Survival')).toBe(0);
    // A roll of 2 would fail, but 10 plus proficiency is enough for a low-level creature.
    Object.assign(lore.foe, { monster: { ...lore.foe.monster!, level: 1 } });
    expect(recall(lore.e, lore.hero, lore.foe)).toBeGreaterThanOrEqual(Degree.Success);
  });
  it('Combat Reading shows the weakest save without its number', () => {
    const { e, foe } = stage(4, ['Combat Reading'], { muse: 'Enigma', d20: 15 });
    play(e, 'Combat Reading', foe.at);
    expect(e.history.at(-1)).toMatch(/Weakest save (Fortitude|Reflex|Will)/);
    expect(e.knows(foe)).toBe(false);
  });
  it('Bestial Snarling frightens the foes beside the Bard once', () => {
    const { e, foe } = stage(2, ['Bestial Snarling'], { muse: 'Zoophonia', d20: 18 });
    play(e, 'Bestial Snarling');
    expect(foe.frightened).toBeGreaterThan(0);
    expect(offered(e, 'Bestial Snarling')).toEqual([]);
  });
  it('Misdirecting Composition follows a composition, once', () => {
    const { e, hero, who, foe } = stage(4, ['Misdirecting Composition'], { muse: 'Trickster', d20: 15, places: { Fighter: [5, 5] } });
    expect(names(e).some(n => n.startsWith('Misdirecting'))).toBe(false);
    play(e, ANTHEM);
    play(e, 'Misdirecting Composition: Fighter', foe.at);
    expect(foe.from('offGuardMelee', who('Fighter'))).toBeTruthy();
    expect(foe.from('offGuardMelee', hero)).toBeFalsy();
    expect(names(e).some(n => n.startsWith('Misdirecting'))).toBe(false);
  });
  it('Faceless Trickster turns into an animal and back', () => {
    const { e, hero } = stage(8, ['Faceless Trickster'], { muse: 'Trickster' });
    const form = names(e).find(n => n.startsWith('Animal Form ('))!;
    play(e, form);
    expect(hero.form).not.toBeNull();
    expect(names(e)).toContain('Dismiss Form');
    play(e, 'Dismiss Form');
    expect(hero.form).toBeNull();
  });
});

describe('Reactions', () => {
  it('are listed', () => {
    const { hero } = stage(10, ['Reflexive Courage', 'Ode to Ouroboros', 'Emotional Push'], { muse: 'Warrior', build: { cantrips: ['Shield'] } });
    expect(reactionsOf(hero).map(r => r.name)).toEqual(expect.arrayContaining(['Shield Block', 'Counter Performance', 'Reflexive Courage', 'Ode to Ouroboros', 'Emotional Push']));
  });
  it('Ode to Ouroboros keeps an ally from death', () => {
    const { e, who, state } = stage(10, ['Ode to Ouroboros']);
    const fighter = who('Fighter');
    fighter.wounded = 3;
    const focus = state.focus;
    expect(sinkTo(e, fighter, 4)).toBe(fighter.deathAt - 1);
    expect(state.focus).toBe(focus - 1);
    expect(sinkTo(e, fighter, 4)).toBe(fighter.deathAt);
  });
  it('Ode to Ouroboros also works in the middle of damage', () => {
    const { e, who } = stage(10, ['Ode to Ouroboros']);
    Object.assign(who('Fighter'), { wounded: 3, hp: 5 });
    damage(e, who('Fighter'), 50, false, false);
    expect(who('Fighter').dead).toBe(false);
  });
  it('Loremaster’s Etude rolls twice for a Focus Point and no reaction', () => {
    const { e, hero, foe, state } = stage(2, ["Loremaster's Etude"], { muse: 'Enigma' });
    const focus = state.focus;
    play(e, 'Recall Knowledge', foe.at);
    expect(state.focus).toBe(focus - 1);
    expect(hero.reaction).toBe(true);
    expect(e.history.some(l => l.includes('keeps'))).toBe(true);
  });
  it('Counter Performance stands in for a failed save, and ends the composition before it', () => {
    const { e, hero, who, foe, state } = stage(9, [], { d20: 15 });
    e.modes.set(modeKey('Bard', COUNTER), 'Always React');
    play(e, ANTHEM);
    expect(countered(e, who('Fighter'), 'visual', 20, Degree.Failure)).toBe(Degree.Failure);
    e.index = e.order.indexOf(foe);
    state.performed = false;
    expect(countered(e, who('Fighter'), 'visual', 20, Degree.Failure)).toBeGreaterThanOrEqual(Degree.Success);
    expect([hero.reaction, state.focus, playing(hero).length]).toEqual([false, state.maxFocus - 1, 0]);
    // The same roll helps everyone else who saves against it.
    expect(countered(e, who('Rogue'), 'visual', 20, Degree.CriticalFailure)).toBeGreaterThanOrEqual(Degree.Success);
    expect(countered(e, who('Rogue'), 'auditory', 20, Degree.Failure)).toBe(Degree.Failure);
  });
  it('Reflexive Courage strikes a foe that moves, while inspired', () => {
    const { e, foe, lost } = stage(8, ['Reflexive Courage'], { muse: 'Warrior', d20: 15, places: { Fighter: [0, 9] } });
    beforeEnemy(e, foe, 'move');
    expect(lost()).toBe(0);
    play(e, ANTHEM);
    beforeEnemy(e, foe, 'move');
    expect(lost()).toBeGreaterThan(0);
  });
  it('Double Take puts a gaze off until the next turn', () => {
    const { e, hero, foe, state } = stage(2, ['Double Take'], { muse: 'Trickster' });
    expect(looksAway(e, hero, foe, Degree.CriticalFailure, false)).toBe(false);
    expect(looksAway(e, hero, foe, Degree.Failure, false)).toBe(true);
    expect(state.glance).not.toBeNull();
    nextTurn(e, hero);
    expect(e.afflictions.gazeSlowedRounds.get(hero.id)).toBeGreaterThan(0);
  });
  it('Emotional Push opens a foe to the next attack alone', () => {
    const { e, hero, foe } = stage(2, ['Emotional Push'], { d20: 3, build: { spells: { 1: ['Fear'] } } });
    play(e, 'Fear R1', foe.at);
    expect(foe.from('offGuardTo', hero)).toBeTruthy();
    strike(e, foe, 'Strike');
    expect(foe.from('offGuardTo', hero)).toBeFalsy();
  });
  it('Accompany pays for an ally’s spell with a higher slot', () => {
    const { e, hero, who } = stage(8, ['Accompany'], { d20: 19 });
    const wizard = who('Wizard'), own = [...wizard.slots], mine = [...hero.slots];
    e.index = e.order.indexOf(wizard);
    e.actions = 3;
    const spell = names(e).find(n => / R1$/.test(n))!;
    play(e, spell);
    expect(wizard.slots).toEqual(own);
    expect(hero.slots.reduce((a, b) => a + b, 0)).toBe(mine.reduce((a, b) => a + b, 0) - 1);
  });
  it('Just A Flesh Wound takes the edge off a critical hit', () => {
    const hurt = (feats: string[]) => {
      const { e, hero, foe } = stage(10, feats, { d20: 20, muse: 'Trickster' });
      Object.assign(hero, { hp: 400, maxHp: 400 });
      e.index = e.order.indexOf(foe);
      strike(e, hero, 'Strike', { by: foe, profile: foe.monster!.attacks[0] });
      return 400 - hero.hp;
    };
    expect(hurt(['Just A Flesh Wound'])).toBeLessThan(hurt([]));
  });
  it('Educate Allies shares Well-Versed', () => {
    const { e, hero, who } = stage(6, ['Well-Versed', 'Educate Allies']);
    expect([versed(e, hero), versed(e, who('Fighter'))]).toEqual([1, 0]);
    play(e, ANTHEM);
    expect([versed(e, who('Fighter')), versed(e, hero)]).toEqual([1, 2]);
  });
});

describe('The view', () => {
  it('sorts compositions under spells and describes every action', () => {
    const { e, hero } = stage(10, ['Courageous Advance', DIRGE, 'Call and Response', WALLS, 'Hymn of Healing'], { muse: 'Warrior', build: { cantrips: ['Shield'] } });
    expect(categoryOf(ANTHEM)).toBe('Spells');
    expect(categoryOf('Courageous Advance')).toBe('Class');
    expect(spellOf(ANTHEM)?.text).toContain('+1');
    for (const { name } of e.options().filter(o => !o.base)) expect(describeAction(e, hero, name).length, name).toBeGreaterThan(10);
  });
  it('a battle with a song in it can be copied', () => {
    const { e, who } = stage(10, [DIRGE, WALLS]);
    play(e, WALLS);
    const copy = cloneBattle(e);
    copy.bard.performed = false;
    copy.bard.used.add('x');
    play(copy, ANTHEM);
    expect(e.bard.used.size).toBe(0);
    expect(e.kineticist.walls).toHaveLength(1);
    expect(has(who('Fighter'), ANTHEM)).toBe(false);
  });
});

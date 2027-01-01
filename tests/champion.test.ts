import { describe, expect, test } from 'vitest';
import { champion, championAura } from '../src/rules/champion';
import { completeBuild, openChoices, resolve } from '../src/rules/character';
import { attack, damage, provoke, seesTarget, strike } from '../src/rules/combat';
import type { Combatant } from '../src/rules/combatant';
import { domains } from '../src/rules/domainSpells';
import { afflict, frighten } from '../src/rules/effects';
import { type Build, Encounter } from '../src/rules/encounter';
import { featsFor, validateSelection } from '../src/rules/feats';
import { saveBonus } from '../src/rules/hooks';
import { Question, reactionsOf } from '../src/rules/reactions';
import { SUBCLASSES } from '../src/rules/subclasses';
import { fixDice, offered, scene } from './support/scene';

const PARTY = ['Champion', 'Fighter', 'Cleric', 'Wizard', 'Rogue'];
const PLACES: Record<string, [number, number]> = { Champion: [4, 4], Fighter: [5, 5], foe0: [5, 4] };

/** The Champion at 4,4 with a Fighter and a foe beside them. Everyone else is far away. */
function field(level: number, build: Partial<Build>, places: Record<string, [number, number]> = PLACES, d20 = 10) {
  const { e, hero, foes } = scene(level, { Champion: { feats: [], ...build }, Fighter: { feats: [] } }, 'Champion', places, PARTY);
  fixDice(e, d20);
  const ally = e.order.find(u => u.name === 'Fighter')!, foe = foes[0];
  // Reactions of others would only get in the way.
  ally.reaction = false;
  for (const u of foes) u.reaction = false;
  foe.hp = 200;
  return { e, hero, ally, foe, foes };
}
/** Hurt a hero as a foe's own action. */
function hurt(e: Encounter, foe: Combatant, target: Combatant, amount: number, physical = true): number {
  e.index = e.order.indexOf(foe);
  e.commands.push({ round: e.round, actor: foe.id, action: 'test', at: foe.at, targets: null });
  const before = target.hp;
  damage(e, target, amount, physical, false);
  return before - target.hp;
}
const turnOf = (e: Encounter, unit: Combatant) => { e.index = e.order.indexOf(unit); };
const level = (unit: Combatant, kind: Parameters<Combatant['level']>[0]) => unit.level(kind);
const spirit = (unit: Combatant) => unit.persistent.find(p => p.kind === 'Spirit')?.flat ?? 0;

describe('the champion’s reaction', () => {
  test('Retributive Strike resists 2 + level and strikes back', () => {
    const { e, hero, ally, foe } = field(5, { subclass: 'Justice' }, PLACES, 15);
    // 2d8+4, and the d20 hits without a critical.
    expect(hurt(e, foe, ally, 20)).toBe(13);
    expect(hero.reaction).toBe(false);
    expect(foe.hp).toBe(200 - 20);
    expect(hurt(e, foe, ally, 20)).toBe(20);
  });
  test('needs the foe and the ally in the 15-foot aura', () => {
    for (const [place, amount] of [[[7, 4], 13], [[8, 4], 20]] as const) {
      const { e, ally, foe } = field(5, { subclass: 'Justice' }, { ...PLACES, foe0: [...place] });
      expect(hurt(e, foe, ally, 20)).toBe(amount);
      // Out of reach, so no Strike.
      expect(foe.hp).toBe(200);
    }
    const { e, ally, foe } = field(5, { subclass: 'Justice' }, { ...PLACES, Fighter: [4, 8] });
    expect(hurt(e, foe, ally, 20)).toBe(20);
  });
  test('does not answer harm to the Champion, or work while unconscious', () => {
    const { e, hero, ally, foe } = field(5, { subclass: 'Justice' });
    hero.blocks = false;
    expect(hurt(e, foe, hero, 20)).toBe(20);
    hero.hp = 0;
    expect(hurt(e, foe, ally, 20)).toBe(20);
    expect(championAura(e)).toEqual([]);
  });
  test('resists every part of the same blow, but not the next one', () => {
    const { e, ally, foe } = field(5, { subclass: 'Liberation' });
    e.index = e.order.indexOf(foe);
    ally.hp = 78;
    const profile = { ...foe.monster!.attacks[0], dice: 1, sides: 10, bonus: 0, effect: 'plus 2d6 fire' };
    e.roll = (sides, count = 1) => (sides === 20 ? 19 : sides * count);
    strike(e, ally, 'Strike', { profile });
    const first = 78 - ally.hp, crit = e.history.some(line => line.includes('CriticalSuccess')) ? 2 : 1;
    expect(first).toBe((10 * crit - 7) + (12 * crit - 7));
    ally.hp = 78;
    e.attacks = 0;
    strike(e, ally, 'Strike', { profile });
    expect(78 - ally.hp).toBe(22 * crit);
  });
  test('the relentless Retributive Strike burns with spirit', () => {
    const { e, hero, ally, foe } = field(9, { subclass: 'Justice' }, PLACES, 15);
    expect(hurt(e, foe, ally, 20)).toBe(9);
    expect(spirit(foe)).toBe(hero.cha);
    expect(hero.cha).toBe(2);
  });
  test('Nimble Reprisal steps closer, or shoots', () => {
    const { e, hero, ally, foe } = field(5, { subclass: 'Justice', feats: ['Nimble Reprisal'] }, { ...PLACES, foe0: [6, 4] }, 15);
    hurt(e, foe, ally, 20);
    expect(hero.at.feet(foe.at)).toBe(5);
    expect(foe.hp).toBe(180);
    const archer = field(5, { subclass: 'Justice', feats: ['Nimble Reprisal'], weapon: 'Shortbow' }, { ...PLACES, foe0: [7, 4], Fighter: [4, 6] }, 15);
    hurt(archer.e, archer.foe, archer.ally, 20);
    expect(archer.foe.hp).toBeLessThan(200);
  });
  test('Liberating Step breaks a hold and steps out of reach', () => {
    const { e, hero, ally, foe, foes } = field(9, { subclass: 'Liberation' }, { Champion: [4, 4], Fighter: [6, 5], foe0: [5, 4] }, 18);
    for (const other of foes.slice(1)) other.hp = 0;
    Object.defineProperty(foe, 'reach', { value: 5 });
    afflict(e, ally, 'immobilized', 1, 'battle', { source: foe, name: 'Chill Breath', dc: 15 });
    e.attacks = 2;
    expect(hurt(e, foe, ally, 20)).toBe(9);
    expect(ally.held).toBe(false);
    expect(e.attacks).toBe(2);
    expect(ally.at.inReach(foe.at, 5)).toBe(false);
    expect(spirit(foe)).toBe(hero.cha);
  });
  test('Unimpeded Step ignores difficult terrain', () => {
    for (const [feats, moved] of [[[], false], [['Unimpeded Step'], true]] as const) {
      const { e, ally, foe, foes } = field(5, { subclass: 'Liberation', feats: [...feats] }, { Champion: [4, 4], Fighter: [6, 5], foe0: [5, 4] });
      for (const other of foes.slice(1)) other.hp = 0;
      Object.defineProperty(foe, 'reach', { value: 5 });
      for (const cell of e.board.cells()) e.board.rough.add(cell);
      const from = ally.at;
      hurt(e, foe, ally, 20);
      expect(ally.at !== from).toBe(moved);
    }
  });
  test('Glimpse of Redemption: foes repent of a light blow and refuse after a heavy one', () => {
    const { e, ally, foe } = field(5, { subclass: 'Redemption' });
    expect(hurt(e, foe, ally, 14)).toBe(0);
    expect(level(foe, 'enfeebled')).toBe(0);
    const heavy = field(9, { subclass: 'Redemption' });
    expect(hurt(heavy.e, heavy.foe, heavy.ally, 30)).toBe(19);
    expect(level(heavy.foe, 'enfeebled')).toBe(2);
    expect(spirit(heavy.foe)).toBe(2);
    // A blow that would still fell its victim is not taken back.
    const deadly = field(5, { subclass: 'Redemption' });
    deadly.ally.hp = 3;
    hurt(deadly.e, deadly.foe, deadly.ally, 12);
    expect(deadly.ally.hp).toBe(0);
  });
  test('Weight of Guilt clouds the mind of a foe that is already weak', () => {
    const { e, hero, ally, foe } = field(5, { subclass: 'Redemption', feats: ['Weight of Guilt'] });
    hurt(e, foe, ally, 30);
    expect([level(foe, 'enfeebled'), level(foe, 'stupefied')]).toEqual([2, 0]);
    hero.reaction = true;
    hurt(e, foe, ally, 30);
    expect([level(foe, 'enfeebled'), level(foe, 'stupefied')]).toEqual([2, 2]);
  });
  test('Flash of Grandeur dazzles, reveals and, at level 9, burns until the light fades', () => {
    const { e, hero, ally, foe } = field(9, { subclass: 'Grandeur', feats: ['Brilliant Flash'] }, PLACES, 19);
    expect(hurt(e, foe, ally, 20)).toBe(9);
    expect(level(foe, 'dazzled')).toBe(1);
    expect(foe.exposed).toBe(true);
    // Mist does not hide it from anyone.
    e.zones.push({ name: 'Mist', squares: [foe.at], owner: hero.id, turns: 9, rough: 0, hides: true, rank: 1, dc: 0, when: 'end', hazard: null, crossing: false, drift: 0, center: null, radius: 0 });
    const before = e.history.length;
    expect(seesTarget(e, ally, foe)).toBe(true);
    expect(e.history.length).toBe(before);
    // Even a 19 on the flat check does not end the burning.
    e.endTurn();
    expect(spirit(foe)).toBe(2);
    foe.effects = [];
    turnOf(e, foe);
    e.endTurn();
    expect(spirit(foe)).toBe(0);
  });
  test('Iron Command: healthy foes refuse, and weak ones kneel', () => {
    const { e, hero, foe } = field(5, { subclass: 'Obedience' });
    hero.blocks = false;
    expect(hurt(e, foe, hero, 10)).toBe(10);
    expect(foe.hp).toBe(200 - 12);
    expect(foe.prone).toBe(false);
    expect(level(foe, 'wrath')).toBe(1);
    hero.reaction = true;
    foe.hp = 24;
    hurt(e, foe, hero, 10);
    expect([foe.hp, foe.prone]).toEqual([24, true]);
    // A foe that is down already has to take the pain.
    hero.reaction = true;
    hurt(e, foe, hero, 10);
    expect(foe.hp).toBe(12);
  });
  test('Iron Repercussions makes the pain last', () => {
    const { e, hero, foe } = field(9, { subclass: 'Obedience', feats: ['Iron Repercussions'] });
    hero.blocks = false;
    hurt(e, foe, hero, 10);
    expect(foe.hp).toBe(200);
    expect(foe.persistent).toEqual([{ kind: 'Mental', dice: 3, sides: 6, flat: 0 }, { kind: 'Spirit', dice: 0, sides: 0, flat: 2 }]);
  });
  test('Selfish Shield resists 2 + half level, and Strikes hurt more until the end of the next turn', () => {
    const { e, hero, foe } = field(5, { subclass: 'Desecration' }, PLACES, 15);
    hero.blocks = false;
    expect(hurt(e, foe, hero, 20)).toBe(16);
    turnOf(e, hero);
    strike(e, foe, 'Strike');
    expect(foe.hp).toBe(200 - 21);
    // Charisma +3 replaces the 2 from level 9.
    const high = field(10, { subclass: 'Desecration' });
    high.hero.blocks = false;
    expect(high.hero.cha).toBe(3);
    expect(hurt(high.e, high.foe, high.hero, 20)).toBe(12);
  });
  test('Ongoing Selfishness keeps half the resistance until the turn ends', () => {
    const { e, hero, foe, foes } = field(5, { subclass: 'Desecration', feats: ['Ongoing Selfishness'] });
    hero.blocks = false;
    expect(hurt(e, foe, hero, 20)).toBe(16);
    expect(hurt(e, foe, hero, 20)).toBe(18);
    expect(hurt(e, foes[1], hero, 20)).toBe(20);
    turnOf(e, foe);
    e.endTurn();
    expect(hurt(e, foe, hero, 20)).toBe(20);
  });
  test('Destructive Vengeance hurts both sides, and Vicious Vengeance the foe more', () => {
    const { e, hero, foe } = field(9, { subclass: 'Iniquity', feats: ['Vicious Vengeance'] });
    hero.blocks = false;
    expect(hurt(e, foe, hero, 10)).toBe(28);
    expect(foe.hp).toBe(200 - 21);
    expect([spirit(foe), level(foe, 'wrath')]).toEqual([2, 4]);
    // It is not worth falling for, unless the player insists.
    hero.reaction = true;
    hero.hp = 25;
    expect(hurt(e, foe, hero, 10)).toBe(10);
    expect(hero.reaction).toBe(true);
    e.modes.set('Champion:Destructive Vengeance', 'Always React');
    hurt(e, foe, hero, 10);
    expect(hero.hp).toBe(0);
  });
  test('the player is asked, and a foe felled on its own turn stops', () => {
    const { e, hero, ally, foe } = field(5, { subclass: 'Justice' }, PLACES, 15);
    e.asking = true;
    expect(() => hurt(e, foe, ally, 20)).toThrow(Question);
    expect(hero.reaction).toBe(true);
    e.asking = false;
    foe.hp = 10;
    e.actions = 3;
    hurt(e, foe, ally, 20);
    expect([foe.hp, e.actions]).toEqual([0, 0]);
  });
  test('every cause lists its own reaction', () => {
    const names = SUBCLASSES.Champion.map(({ name }) => reactionsOf(field(1, { subclass: name }).hero)[0].name);
    expect(names).toEqual(['Retributive Strike', 'Liberating Step', 'Glimpse of Redemption', 'Flash of Grandeur', 'Iron Command', 'Selfish Shield', 'Destructive Vengeance']);
  });
});

describe('devotion spells', () => {
  test('Lay on Hands heals 6 per rank and guards an ally', () => {
    const { e, hero, ally } = field(5, {});
    ally.hp = 10;
    hero.hp = 50;
    const { ac } = ally;
    expect(e.champion.focus).toBe(1);
    expect(e.act('Lay on Hands', ally.at)).toBe(true);
    expect([ally.hp, ally.ac, e.champion.focus, e.actions]).toEqual([28, ac + 2, 0, 2]);
    expect(offered(e, 'Lay on Hands')).toEqual([]);
    e.champion.focus = 1;
    const own = hero.ac;
    e.act('Lay on Hands', hero.at);
    expect([hero.hp, hero.ac]).toEqual([68, own]);
  });
  test('it wakes a dying ally', () => {
    const { e, ally } = field(5, {});
    ally.hp = 0;
    ally.dying = 2;
    e.act('Lay on Hands', ally.at);
    expect([ally.hp, ally.dying, ally.wounded]).toEqual([18, 0, 1]);
  });
  test('Accelerating Touch and Resilient Touch', () => {
    const { e, ally } = field(10, { feats: ['Accelerating Touch', 'Resilient Touch'] });
    ally.hp = 10;
    const speed = e.speedOf(ally), save = ally.save('will');
    e.act('Lay on Hands', ally.at);
    expect(e.speedOf(ally)).toBe(speed + 10);
    expect(ally.save('will')).toBe(save + 1);
  });
  test('Touch of the Void harms and weakens armor', () => {
    const { e, foe } = field(5, { choices: { devotion: 'Touch of the Void' } }, PLACES, 1);
    const { ac } = foe;
    e.act('Touch of the Void', foe.at);
    // A critical failure doubles 3d6.
    expect([foe.hp, foe.ac]).toEqual([200 - 36, ac - 2]);
  });
  test('Cruelty adds a condition for two actions, and Greater Cruelty a choice', () => {
    const choices = { devotion: 'Touch of the Void' };
    const { e, foe } = field(8, { choices, feats: ['Cruelty', 'Greater Cruelty'] }, PLACES, 1);
    expect(['Enfeeble', 'Clumsy', 'Stupefy'].every(word => offered(e, `Cruelty: ${word}`).length > 0)).toBe(true);
    expect(e.act('Cruelty: Clumsy', foe.at)).toBe(true);
    expect([e.actions, level(foe, 'clumsy')]).toEqual([1, 1]);
    expect(offered(field(4, { choices, feats: ['Cruelty'] }).e, 'Cruelty: Clumsy')).toEqual([]);
  });
  test('Shields of the Spirit guard allies in the aura and burn attackers', () => {
    const { e, hero, ally, foe } = field(5, { choices: { devotion: 'Shields of the Spirit' }, subclass: 'Obedience' }, PLACES, 2);
    expect(e.act('Shields of the Spirit', hero.at)).toBe(true);
    expect(hero.shield).toBe(2);
    turnOf(e, foe);
    attack(e, ally, 'Strike', foe.monster!.attacks[0]);
    expect(e.history.some(line => line.includes(`vs ${ally.ac + 1} `))).toBe(true);
    // Rank 3 deals 2d4, even on a miss.
    expect(foe.hp).toBe(192);
    // The Champion is not their own ally, and the shields fall with the real one.
    attack(e, hero, 'Strike', foe.monster!.attacks[0]);
    hero.shield = 0;
    attack(e, ally, 'Strike', foe.monster!.attacks[0]);
    expect(foe.hp).toBe(192);
  });
  test('Security leaves a shield with one ally, and Greater Security shares the real one', () => {
    const build = { choices: { devotion: 'Shields of the Spirit' }, feats: ['Security', 'Greater Security'], subclass: 'Obedience' };
    const { e, hero, ally, foe } = field(8, build, { ...PLACES, foe0: [9, 4] }, 2);
    expect(e.act('Security', ally.at)).toBe(true);
    turnOf(e, foe);
    // Far outside the aura.
    ally.at = e.board.cells().find(c => c.x === 9 && c.y === 5)!;
    attack(e, ally, 'Strike', foe.monster!.attacks[0]);
    expect(e.history.some(line => line.includes(`vs ${ally.ac + 3} `))).toBe(true);
    expect(foe.hp).toBe(200 - 8);
    // The shield has 10 Hardness.
    expect(hurt(e, foe, ally, 15)).toBe(5);
    expect(hero.shieldHp).toBe(hero.shieldMax - 5);
  });
  test('Mercy counteracts a condition', () => {
    const { e, ally } = field(5, { feats: ['Mercy (Mind)'] }, PLACES, 15);
    expect(offered(e, 'Mercy: Frightened')).toEqual([]);
    frighten(e, ally, 3);
    ally.hp = 10;
    // Bravery makes it 2.
    expect(ally.frightened).toBe(2);
    expect(e.act('Mercy: Frightened', ally.at)).toBe(true);
    expect([ally.frightened, ally.hp, e.actions]).toEqual([0, 28, 1]);
    const failed = field(5, { feats: ['Mercy (Mind)'] }, PLACES, 5);
    frighten(failed.e, failed.ally, 3);
    failed.e.act('Mercy: Frightened', failed.ally.at);
    expect(failed.ally.frightened).toBe(2);
  });
  test('Greater Mercy reaches a medusa’s slowing gaze', () => {
    const { e, ally } = field(8, { feats: ['Mercy (Body)', 'Greater Mercy'] }, PLACES, 18);
    e.afflictions.gazeSlowedRounds.set(ally.id, 5);
    e.act('Mercy: Slowed', ally.at);
    expect(e.afflictions.gazeSlowedRounds.has(ally.id)).toBe(false);
  });
  test('Oath of the Avenger turns Lay on Hands against whoever hurt an ally', () => {
    const { e, hero, ally, foe } = field(5, { feats: ['Oath of the Avenger'] }, PLACES, 1);
    expect(offered(e, 'Lay on Hands: Avenge')).toEqual([]);
    hero.reaction = false;
    hurt(e, foe, ally, 5);
    turnOf(e, hero);
    e.actions = 3;
    expect(offered(e, 'Lay on Hands: Avenge')).toEqual([foe.at]);
    e.act('Lay on Hands: Avenge', foe.at);
    expect(foe.hp).toBe(200 - 36);
    expect(level(foe, 'acPenalty')).toBe(2);
  });
  test('the healing domain: Healer’s Blessing and Rebuke Death', () => {
    const { e, hero, ally } = field(8, { feats: ["Deity's Domain (Healing)", "Advanced Deity's Domain (Healing)"] });
    expect(e.champion.maxFocus).toBe(3);
    e.act("Healer's Blessing", ally.at);
    ally.hp = 0;
    ally.dying = 1;
    hero.hp = 100;
    expect(e.act('Rebuke Death (2 actions)', ally.at)).toBe(true);
    // 3d6, and 2 per rank from the blessing. Nobody is more wounded.
    expect([ally.hp, ally.wounded, hero.hp]).toEqual([18 + 8, 0, 118]);
  });
  test('Desperate Prayer lends a point that is lost if unspent', () => {
    const { e, hero } = field(5, { feats: ['Desperate Prayer'] });
    e.champion.focus = 0;
    champion.turnStart!(e, hero);
    e.actions = 0;
    expect(e.act('Desperate Prayer', hero.at)).toBe(true);
    expect(e.champion.focus).toBe(1);
    e.endTurn();
    expect(e.champion.focus).toBe(0);
    turnOf(e, hero);
    champion.turnStart!(e, hero);
    expect(offered(e, 'Desperate Prayer')).toEqual([]);
  });
  test('Litany Against Wrath punishes each harmful action', () => {
    const { e, hero, ally, foe } = field(6, { feats: ['Litany Against Wrath'] }, PLACES, 3);
    e.act('Litany Against Wrath', foe.at);
    e.champion.focus = 1;
    expect(offered(e, 'Litany Against Wrath')).not.toContain(foe.at);
    hero.reaction = false;
    hurt(e, foe, ally, 5);
    // The same action does not count twice.
    damage(e, ally, 5, true, false);
    expect(foe.hp).toBe(200 - 18);
    hurt(e, foe, ally, 5);
    expect(foe.hp).toBe(200 - 36);
  });
  test('on a success it punishes only the first', () => {
    const { e, hero, ally, foe } = field(6, { feats: ['Litany Against Wrath'] }, PLACES, 15);
    e.act('Litany Against Wrath', foe.at);
    hero.reaction = false;
    hurt(e, foe, ally, 5);
    hurt(e, foe, ally, 5);
    expect(foe.hp).toBe(200 - 18);
  });
  test('Litany Against Sloth takes reactions and actions', () => {
    const { e, foe } = field(10, { feats: ['Litany Against Sloth'] }, PLACES, 2);
    e.act('Litany Against Sloth', foe.at);
    expect([foe.reaction, level(foe, 'noReactions'), level(foe, 'slowed')]).toEqual([false, 1, 1]);
  });
  test('Spectral Advance crosses rough ground without setting off reactions', () => {
    const { e, hero, foe, foes } = field(10, { choices: { blessing: 'Blessed Swiftness' }, feats: ['Spectral Advance'] }, { ...PLACES, foe0: [4, 9], foe1: [4, 5] });
    for (const cell of e.board.cells()) e.board.rough.add(cell);
    expect(foes[1].hp).toBeGreaterThan(0);
    const near = (name: string) => offered(e, name).filter(at => at.feet(foe.at) <= 5);
    expect(near('Stride')).toEqual([]);
    const [goal] = near('Spectral Advance (2 actions)');
    expect(e.act('Spectral Advance (2 actions)', goal)).toBe(true);
    expect(hero.at).toBe(goal);
    expect(e.history.some(line => line.includes('Reactive Strike'))).toBe(false);
  });
});

describe('blessings', () => {
  test('Blessed Armament: critical specialization and a rune', () => {
    const { e, hero, foe } = field(3, {}, PLACES, 20);
    expect(hero.weaponRunes).toEqual(['Fearsome']);
    foe.effects = [];
    strike(e, foe, 'Strike');
    // A sword leaves the foe off-guard, and the rune frightens it.
    expect([foe.exposed, foe.frightened]).toEqual([true, 1]);
    const other = field(3, { choices: { blessing: 'Blessed Shield' } }, PLACES, 20);
    strike(other.e, other.foe, 'Strike');
    expect([other.foe.exposed, other.foe.frightened]).toEqual([false, 0]);
  });
  test('the rune never repeats one the weapon has', () => {
    expect(field(5, { weapon: 'Spear', weaponRunes: ['Fearsome'] }).hero.weaponRunes).toEqual(['Fearsome', 'Returning']);
    expect(field(5, { weaponRunes: ['Fearsome'] }).hero.weaponRunes).toEqual(['Fearsome']);
    expect(field(10, { feats: ['Radiant Armament'] }).hero.weaponRunes).toEqual(['Astral']);
  });
  test('Blessed Shield', () => {
    const shield = (level: number, blessing: string) => { const { hero } = field(level, { choices: { blessing } }); return [hero.hardness, hero.shieldMax]; };
    expect(shield(3, 'Blessed Swiftness')).toEqual([5, 20]);
    expect(shield(3, 'Blessed Shield')).toEqual([8, 64]);
    expect(shield(4, 'Blessed Shield')).toEqual([9, 64]);
    expect(shield(10, 'Blessed Shield')).toEqual([14, 104]);
  });
  test('Blessed Swiftness: Speed, and cover for allies on the move', () => {
    const plain = field(5, {}), swift = field(5, { choices: { blessing: 'Blessed Swiftness' } });
    expect(swift.e.speedOf(swift.hero)).toBe(plain.e.speedOf(plain.hero) + 5);
    // It does not add to another status bonus.
    afflict(swift.e, swift.hero, 'speedBonus', 10, 'minute');
    expect(swift.e.speedOf(swift.hero)).toBe(plain.e.speedOf(plain.hero) + 10);
    const { e, ally, foe } = swift;
    foe.monster!.abilities.push({ name: 'Reactive Strike', kind: 'Reaction', description: '', dice: 0, sides: 0, bonus: 0, damageType: null, areaFeet: 0, saveDc: 0, saveType: null });
    turnOf(e, ally);
    for (const [manipulate, bonus] of [[false, 2], [true, 0]] as const) {
      foe.reaction = true;
      e.history.length = 0;
      provoke(e, ally, manipulate, false, !manipulate);
      expect(e.history.some(line => line.includes(`vs ${ally.ac + bonus} `))).toBe(true);
    }
    foe.monster!.abilities.pop();
  });
  test('a second blessing must differ from the first', () => {
    const valid = (feats: string[], blessing: string) => validateSelection('Champion', 10, feats, 'Justice', undefined, 0, { devotion: 'Lay on Hands', blessing }).valid;
    expect(valid(['Second Blessing (Shield)'], 'Blessed Armament')).toBe(true);
    expect(valid(['Second Blessing (Shield)'], 'Blessed Shield')).toBe(false);
    expect(valid(['Second Blessing (Shield)', 'Second Blessing (Swiftness)'], 'Blessed Armament')).toBe(false);
    expect(field(8, { feats: ['Second Blessing (Shield)'] }).hero.hardness).toBe(11);
  });
  test('Deific Weapon enlarges the die of a simple weapon', () => {
    const { e, foe } = field(5, { weapon: 'Mace' }, PLACES, 15);
    strike(e, foe, 'Strike');
    expect(foe.hp).toBe(200 - (2 * 8 + 4));
  });
});

describe('feats', () => {
  test('Defensive Advance raises the shield, moves and strikes', () => {
    const { e, hero, foe } = field(5, { feats: ['Defensive Advance'] }, { ...PLACES, foe0: [7, 4] }, 15);
    const goal = offered(e, 'Defensive Advance').find(at => at.feet(foe.at) <= 5)!;
    expect(e.act('Defensive Advance', goal)).toBe(true);
    expect([hero.shield, hero.at, e.actions, foe.hp]).toEqual([2, goal, 1, 180]);
    e.actions = 3;
    expect(offered(e, 'Defensive Advance')).toEqual([]);
  });
  test('Smite adds 3 damage and lasts while the foe attacks', () => {
    const { e, hero, ally, foe } = field(6, { feats: ['Smite'] }, PLACES, 15);
    hero.reaction = false;
    e.act('Smite', foe.at);
    strike(e, foe, 'Strike');
    expect(foe.hp).toBe(200 - 23);
    const smite = () => foe.effects.find(x => x.kind === 'smitten')!;
    expect([smite().owner, smite().at]).toEqual([hero.id, 'start']);
    hurt(e, foe, ally, 5);
    expect([smite().owner, smite().at, smite().turns]).toEqual([foe.id, 'end', 2]);
  });
  test('Expand Aura', () => {
    const { e, hero, ally, foe } = field(6, { feats: ['Expand Aura'], subclass: 'Justice' }, { ...PLACES, foe0: [9, 4] });
    e.act('Expand Aura', hero.at);
    expect(hurt(e, foe, ally, 20)).toBe(12);
  });
  test('Reactive Strike when a foe moves away', () => {
    const { e, hero, foe } = field(6, { feats: ['Reactive Strike'] }, PLACES, 15);
    expect(champion.beforeEnemy!(e, foe, 'move')).toBe(false);
    expect([hero.reaction, foe.hp]).toEqual([false, 180]);
  });
  test('Shield Warden and Quick Shield Block', () => {
    const { e, hero, ally, foe } = field(8, { feats: ['Shield Warden', 'Quick Shield Block'], subclass: 'Obedience' });
    champion.turnStart!(e, hero);
    hero.shield = 2;
    hero.reaction = false;
    expect(hurt(e, foe, ally, 15)).toBe(5);
    expect([e.champion.spareBlock, hero.shieldHp]).toEqual([false, 75]);
    expect(hurt(e, foe, ally, 15)).toBe(15);
    e.champion.spareBlock = true;
    expect(hurt(e, foe, hero, 15)).toBe(5);
  });
  test('Shield of Reckoning blocks and reacts for one reaction', () => {
    const { e, hero, ally, foe } = field(10, { choices: { blessing: 'Blessed Shield' }, feats: ['Shield Warden', 'Shield of Reckoning'], subclass: 'Justice' }, PLACES, 15);
    hero.shield = 2;
    // 12 resisted and 14 blocked.
    expect(hurt(e, foe, ally, 30)).toBe(4);
    expect(hero.reaction).toBe(false);
    expect(foe.hp).toBeLessThan(200);
    hero.reaction = true;
    // Once a round, so now only the usual reaction works.
    expect(hurt(e, foe, ally, 30)).toBe(18);
  });
  test('Aura of Courage', () => {
    const { e, hero, ally } = field(5, { feats: ['Aura of Courage'] });
    frighten(e, hero, 2);
    expect(hero.frightened).toBe(1);
    ally.frightened = 2;
    e.endTurn();
    expect(ally.frightened).toBe(1);
  });
  test('Aura of Despair keeps foes afraid and weakens their saves against fear', () => {
    const { e, foe, foes } = field(5, { feats: ['Aura of Despair'], subclass: 'Iniquity' });
    expect(saveBonus(e, foe, { fear: true })).toBe(-1);
    expect(saveBonus(e, foe, {})).toBe(0);
    foes[1].at = e.board.cells().find(c => c.x === 9 && c.y === 0)!;
    for (const [unit, left] of [[foe, 1], [foes[1], 0]] as const) {
      unit.frightened = 1;
      turnOf(e, unit);
      e.endTurn();
      expect(unit.frightened).toBe(left);
    }
  });
  test('Divine Health against poison', () => {
    const { e, hero, ally } = field(9, { feats: ['Divine Health'] });
    const poison = { poison: true };
    expect([saveBonus(e, hero, poison), saveBonus(e, ally, poison)]).toEqual([2, 1]);
    expect(champion.saved!(e, hero, poison, 2)).toBe(3);
    expect(champion.saved!(e, hero, poison, 0)).toBe(1);
    expect(champion.saved!(e, ally, poison, 2)).toBe(2);
    expect(champion.quench!(e, hero, 'Poison')).toBe(2);
  });
  test('Divine Grace helps once against a spell', () => {
    const { e, hero } = field(5, { feats: ['Divine Grace'] });
    expect(saveBonus(e, hero, { spell: true })).toBe(2);
    expect(hero.reaction).toBe(false);
    expect(saveBonus(e, hero, { spell: true })).toBe(0);
  });
  test('oaths against dragons', () => {
    const dragons = (feats: string[]) => {
      const set = field(8, { feats, subclass: 'Justice' }, PLACES, 15);
      expect(set.foes.some(u => u.name === 'Wyvern')).toBe(true);
      return set;
    };
    const defender = dragons(['Oath of the Defender']);
    expect(hurt(defender.e, defender.foe, defender.ally, 30)).toBe(30 - 15);
    expect(hurt(defender.e, defender.foe, defender.ally, 30)).toBe(27);
    const slayer = dragons(['Oath of the Slayer']);
    slayer.foe.hp = 200;
    strike(slayer.e, slayer.foe, 'Strike');
    const crit = slayer.e.history.some(line => line.includes('CriticalSuccess')) ? 2 : 1;
    expect(slayer.foe.hp).toBe(200 - 24 * crit);
    slayer.hero.reaction = true;
    slayer.foe.hp = 200;
    slayer.foe.effects = [];
    hurt(slayer.e, slayer.foe, slayer.ally, 30);
    // The reaction doubles the 2 extra damage before its own Strike.
    expect(200 - slayer.foe.hp).toBeGreaterThanOrEqual(26);
    expect(slayer.foe.level('sworn')).toBe(1);
  });
  test('only one oath, and causes and sides decide the rest', () => {
    const errors = (feats: string[], cause: string) => validateSelection('Champion', 10, feats, cause).errors;
    expect(errors(['Oath of the Slayer', 'Oath of the Defender'], 'Justice')).toHaveLength(1);
    expect(errors(['Aura of Courage'], 'Desecration')).toHaveLength(1);
    expect(errors(['Aura of Despair'], 'Redemption')).toHaveLength(1);
    expect(errors(['Aura of Despair', 'Vicious Vengeance'], 'Iniquity')).toEqual([]);
    expect(errors(['Ongoing Selfishness'], 'Iniquity')).toHaveLength(1);
    expect(errors(['Aura of Courage'], 'Justice')).toEqual([]);
    expect(errors(['Aura of Despair'], 'Justice')).toEqual([]);
    expect(errors(['Aura of Courage', 'Aura of Despair'], 'Justice')).toEqual(['You can be holy or unholy, not both.']);
  });
  test('each feat with a focus spell teaches one and adds a Focus Point', () => {
    for (const feat of featsFor('Champion', 10).filter(f => f.effect.kind === 'FocusSpell' && f.requiredFeats.length === 0)) {
      const { e, hero } = field(10, { feats: [feat.name] });
      expect(e.champion.maxFocus, feat.name).toBe(2);
      // Some domains teach a reaction, which is offered when it applies.
      const reaction = ['Delay Consequence', 'Practice Makes Perfect'].filter(name => reactionsOf(hero).some(r => r.name === name));
      expect(champion.spells!(e, hero).length + domains.spells!(e, hero).length + reaction.length, feat.name).toBe(2);
    }
  });
});

test('suggested Champions are legal and complete for every cause and level', () => {
  for (const { name } of SUBCLASSES.Champion)
    for (let level = 1; level <= 10; level++) {
      const build = completeBuild('Champion', level, { subclass: name }, null);
      expect(resolve('Champion', level, build).errors, `${name} ${level}`).toEqual([]);
      expect(Object.values(openChoices('Champion', level, build)), `${name} ${level}`).toEqual([0, 0, 0, 0]);
      expect(() => new Encounter(level, 1, { Champion: build }, PARTY)).not.toThrow();
    }
});

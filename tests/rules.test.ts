import { describe, expect, test } from 'vitest';
import { attackPenalty, basicSave, Degree, resolveCheck } from '../src/rules/checks';
import type { Combatant } from '../src/rules/combatant';
import { coverBonus, damage } from '../src/rules/combat';
import { resolveDefense } from '../src/rules/defenses';
import { guardianStunnedValue } from '../src/rules/guardian';
import { type Builds, Encounter } from '../src/rules/encounter';
import { forecast } from '../src/rules/forecast';
import { sq, type Square } from '../src/rules/grid';

/** A battle set up by hand: chosen units keep their places, everyone else stands far away. */
function scene(level: number, builds: Builds, active: string, places: Record<string, [number, number]>): { e: Encounter; hero: Combatant; foes: Combatant[] } {
  const e = new Encounter(level, 3, builds);
  let spare = 0;
  for (const u of e.order) {
    const place = places[u.name] ?? places[u.hostile ? `foe${e.order.filter(o => o.hostile).sort((a, b) => a.id - b.id).indexOf(u)}` : ''];
    u.at = place ? sq(...place) : sq(spare++ % 10, 9 - Math.trunc(spare / 10));
  }
  const hero = e.order.find(u => u.name === active)!;
  e.index = e.order.indexOf(hero);
  return { e, hero, foes: e.order.filter(u => u.hostile).sort((a, b) => a.id - b.id) };
}
/** Make every d20 show one face, and every other die its highest. */
const fixDice = (e: Encounter, d20: number) => { e.roll = (sides, count = 1) => (sides === 20 ? d20 : sides * count); };
const offered = (e: Encounter, name: string): Square[] => e.options().find(o => o.name === name)?.targets ?? [];
const magus = (subclass: string, ...feats: string[]): Builds => ({ Magus: { subclass, feats } });

describe('checks', () => {
  test('ten above or below the DC changes the degree, as do natural 20 and 1', () => {
    expect(resolveCheck(10, 10, 20)).toBe(Degree.Success);
    expect(resolveCheck(15, 15, 20)).toBe(Degree.CriticalSuccess);
    expect(resolveCheck(9, 10, 20)).toBe(Degree.Failure);
    expect(resolveCheck(2, 8, 20)).toBe(Degree.CriticalFailure);
    expect(resolveCheck(20, 0, 25)).toBe(Degree.Success);
    expect(resolveCheck(1, 30, 20)).toBe(Degree.Success);
  });
  test('multiple attack penalty', () => {
    expect([0, 1, 2, 3].map(n => attackPenalty(n))).toEqual([0, -5, -10, -10]);
    expect([0, 1, 2].map(n => attackPenalty(n, true))).toEqual([0, -4, -8]);
  });
  test('basic saves double, keep, halve and cancel damage', () => {
    expect([Degree.CriticalFailure, Degree.Failure, Degree.Success, Degree.CriticalSuccess].map(d => basicSave(15, d))).toEqual([30, 15, 7, 0]);
  });
  test('immunity, weakness and resistance', () => {
    expect(resolveDefense('Fire Giant', 'Fire', 20)).toBe(0);
    expect(resolveDefense('Fire Giant', 'Cold', 20)).toBe(30);
    expect(resolveDefense('Gargoyle', 'Physical', 3)).toBe(0);
  });
});

describe('the board', () => {
  test('every second diagonal costs ten feet', () => {
    const { e } = scene(1, {}, 'Magus', { Magus: [0, 0] });
    const moves = e.moves();
    expect(moves.get(sq(1, 1))?.feet).toBe(5);
    expect(moves.get(sq(2, 2))?.feet).toBe(15);
    expect(moves.get(sq(3, 3))?.feet).toBe(20);
  });
  test('walls block line of effect and creatures give lesser cover', () => {
    const { e, foes } = scene(1, {}, 'Wizard', { Wizard: [2, 2], foe0: [6, 2], Guardian: [4, 2] });
    expect(coverBonus(e, sq(2, 2), foes[0], true)).toBe(1);
    expect(offered(e, 'Frostbite')).toContain(sq(6, 2));
    e.board.walls.add(sq(5, 2));
    expect(offered(e, 'Frostbite')).not.toContain(sq(6, 2));
  });
  test('a flanked creature is off-guard', () => {
    const { e, foes } = scene(1, {}, 'Magus', { Magus: [4, 4], foe0: [5, 4], Guardian: [6, 4] });
    expect(forecast(e, 'Strike', sq(5, 4))?.dc).toBe(foes[0].ac - 2);
    e.order.find(u => u.name === 'Guardian')!.at = sq(5, 5);
    expect(forecast(e, 'Strike', sq(5, 4))?.dc).toBe(foes[0].ac);
  });
});

describe('dying', () => {
  test('a downed hero falls, starts dying and moves just before the attacker', () => {
    const { e, foes } = scene(1, {}, 'Magus', {});
    e.index = e.order.indexOf(foes[0]);
    const wizard = e.order.find(u => u.name === 'Wizard')!;
    damage(e, wizard, 500, true, true);
    expect([wizard.hp, wizard.dying, wizard.prone]).toEqual([0, 2, true]);
    expect(e.order.indexOf(wizard)).toBe(e.order.indexOf(foes[0]) - 1);
    expect(e.active).toBe(foes[0]);
  });
  test('Heal ends dying and adds wounded', () => {
    const { e } = scene(1, {}, 'Cleric', { Cleric: [4, 4], Wizard: [5, 4] });
    const wizard = e.order.find(u => u.name === 'Wizard')!;
    damage(e, wizard, 500, true, false);
    e.index = e.order.findIndex(u => u.name === 'Cleric');
    e.actions = 3;
    expect(e.act('Heal', wizard.at)).toBe(true);
    expect([wizard.dying, wizard.wounded]).toEqual([0, 1]);
    expect(wizard.hp).toBeGreaterThan(8);
  });
});

describe('hybrid studies', () => {
  test('each study has its own weapon', () => {
    const weapon = (study: string) => { const { hero } = scene(4, magus(study), 'Magus', {}); return [hero.sides, hero.reach, hero.rangeIncrement, hero.shieldMax > 0]; };
    expect(weapon('Inexorable Iron')).toEqual([12, 5, 0, false]);
    expect(weapon('Sparkling Targe')).toEqual([8, 5, 0, true]);
    expect(weapon('Starlit Span')).toEqual([6, 5, 60, false]);
    expect(weapon('Twisting Tree')).toEqual([8, 10, 0, false]);
  });
  test('Inexorable Iron gains temporary Hit Points in Arcane Cascade', () => {
    const { e, hero, foes } = scene(6, magus('Inexorable Iron'), 'Magus', { Magus: [4, 4], foe0: [8, 8] });
    e.canCascade = true;
    e.act('Arcane Cascade', hero.at);
    expect(e.magus.tempHp).toBe(3);
    e.index = e.order.indexOf(foes[0]);
    damage(e, hero, 5, true, false);
    expect(hero.hp).toBe(hero.maxHp - 2);
  });
  test('Laughing Shadow teleports beside its target', () => {
    const { e, hero } = scene(1, magus('Laughing Shadow'), 'Magus', { Magus: [2, 2], foe0: [4, 2] });
    fixDice(e, 15);
    expect(e.act('Dimensional Assault', sq(4, 2))).toBe(true);
    expect(hero.at.feet(sq(4, 2))).toBe(5);
    expect(e.magus.focus).toBe(0);
  });
  test('Starlit Span delivers a Spellstrike from range', () => {
    const { e, foes } = scene(1, magus('Starlit Span'), 'Magus', { Magus: [0, 0], foe0: [8, 0] });
    fixDice(e, 15);
    expect(offered(e, 'Spellstrike')).toContain(sq(8, 0));
    e.act('Spellstrike', sq(8, 0));
    expect(foes[0].hp).toBeLessThan(foes[0].maxHp);
  });
  test('Twofold Tine empowers the other weapon', () => {
    const { e, hero, foes } = scene(6, magus('Twofold Tine'), 'Magus', { Magus: [4, 4], foe0: [5, 4] });
    hero.cascade = true;
    fixDice(e, 17);
    foes[0].hp = 60;
    e.act('Strike', sq(5, 4));
    const before = foes[0].hp;
    e.act('Second Weapon Strike', sq(5, 4));
    // Two six-sided dice, Strength and the empowered cascade.
    expect(before - foes[0].hp).toBe(12 + hero.bonus + 2);
  });
  test('Emergency Targe turns a narrow hit into a miss', () => {
    const { e, hero, foes } = scene(4, magus('Sparkling Targe', 'Force Fang', 'Emergency Targe'), 'Magus', { Magus: [4, 4], foe0: [5, 4] });
    e.index = e.order.indexOf(foes[0]);
    fixDice(e, hero.ac - foes[0].monster!.attacks[0].attackBonus);
    e.enemyStep();
    expect(e.history.join('\n')).toContain('Emergency Targe · Failure');
    expect([hero.hp, hero.shield, hero.reaction]).toEqual([hero.maxHp, 2, false]);
  });
  test('Dazzling Block blinds the attacker', () => {
    const { e, hero, foes } = scene(10, magus('Sparkling Targe', 'Dazzling Block'), 'Magus', { Magus: [4, 4], foe0: [5, 4] });
    hero.shield = 2;
    e.index = e.order.indexOf(foes[0]);
    fixDice(e, 2);
    damage(e, hero, 20, true, false);
    expect(hero.hp).toBe(hero.maxHp - 7);
    expect(foes[0].blinded).toBe(true);
  });
  test('Split Spellstrike and Spell Swipe hit two foes', () => {
    for (const [study, feats, action] of [['Twofold Tine', ['Split Spellstrike'], 'Split Spellstrike'], ['Inexorable Iron', ['Spell Swipe'], 'Spell Swipe']] as const) {
      const { e, foes } = scene(10, magus(study, ...feats), 'Magus', { Magus: [4, 4], foe0: [5, 4], foe1: [5, 5] });
      fixDice(e, 15);
      expect(e.act(action, sq(5, 4))).toBe(true);
      expect(foes.slice(0, 2).every(f => f.hp < f.maxHp)).toBe(true);
    }
  });
  test('Cascading Ray carries a Spellstrike to a new target', () => {
    const { e, foes } = scene(10, magus('Laughing Shadow', 'Cascading Ray'), 'Magus', { Magus: [4, 4], foe0: [5, 4], foe1: [8, 4] });
    fixDice(e, 18);
    e.act('Spellstrike', sq(5, 4));
    expect(e.act('Cascading Ray', sq(8, 4))).toBe(true);
    expect(foes[1].hp).toBeLessThan(foes[1].maxHp);
  });
});

describe('doctrines', () => {
  test('a harmful font adds Harms instead of Heals', () => {
    const { hero: healing } = scene(3, {}, 'Cleric', {});
    const { e, hero } = scene(3, { Cleric: { subclass: 'Cloistered Cleric (harmful font)', feats: [] } }, 'Cleric', { Cleric: [4, 4], foe0: [6, 4] });
    expect([healing.font, hero.font]).toEqual([4, 0]);
    expect(hero.slots[2]).toBe(healing.slots[2] + 4);
    expect(offered(e, 'Harm R2')).toContain(sq(6, 4));
    expect(offered(e, 'Heal')).toEqual([]);
  });
  test('a warpriest is sturdier and blocks with a shield', () => {
    const { e, hero, foes } = scene(1, { Cleric: { subclass: 'Warpriest', feats: [] } }, 'Cleric', { Cleric: [4, 4], foe0: [5, 4] });
    const { hero: cloistered } = scene(1, {}, 'Cleric', {});
    expect(hero.ac).toBeGreaterThan(cloistered.ac);
    e.act('Raise Shield', hero.at);
    e.index = e.order.indexOf(foes[0]);
    damage(e, hero, 8, true, false);
    expect(hero.hp).toBe(hero.maxHp - 3);
  });
});

describe('repairs to the first version', () => {
  test('a Bonded Fireball can be aimed at open ground and shows its area', () => {
    const { e, hero } = scene(5, { Wizard: { feats: ['Linked Focus'] } }, 'Wizard', { Wizard: [0, 0], foe0: [7, 4], foe1: [7, 6] });
    e.act('Fireball R3', sq(7, 5));
    e.actions = 3;
    e.act('Drain Bonded Item', hero.at);
    expect(offered(e, 'Bonded: Fireball R3')).toContain(sq(7, 5));
  });
  test('Alchemist\'s Fire cannot burn a fire giant', () => {
    const { e, foes } = scene(9, { Investigator: { feats: ['Predictive Purchase'] } }, 'Investigator', { Investigator: [4, 4], foe0: [6, 4] });
    const giant = foes.find(f => f.monster!.speciesName === 'Fire Giant')!;
    giant.at = sq(4, 7);
    fixDice(e, 19);
    e.act('Predictive Purchase: Bomb', giant.at);
    expect(giant.hp).toBe(giant.maxHp);
  });
  test('a forecast changes nothing in the real battle', () => {
    const { e } = scene(5, {}, 'Magus', { Magus: [4, 4], foe0: [5, 4] });
    const before = [e.history.length, e.rng.draws, JSON.stringify(e.order.map(u => [u.hp, u.at]))];
    const odds = forecast(e, 'Spellstrike', sq(5, 4))!;
    expect(odds.odds.reduce((a, b) => a + b)).toBeCloseTo(1);
    expect([e.history.length, e.rng.draws, JSON.stringify(e.order.map(u => [u.hp, u.at]))]).toEqual(before);
  });
});

describe('guardian', () => {
  test('Ring Their Bell stuns a taunted foe that ignored the taunt', () => {
    const { e, foes } = scene(6, { Guardian: { feats: ['Ring Their Bell'] } }, 'Guardian', { Guardian: [4, 4], foe0: [5, 4] });
    expect(offered(e, 'Ring Their Bell')).toEqual([]);
    e.act('Taunt', foes[0].at);
    foes[0].exposed = true;
    // A 17 to hit, then a 2 on the foe's save.
    const d20s = [17, 2];
    e.roll = (sides, count = 1) => (sides === 20 ? d20s.shift()! : count);
    expect(e.act('Ring Their Bell', foes[0].at)).toBe(true);
    expect(guardianStunnedValue(e, foes[0])).toBeGreaterThan(0);
  });
});

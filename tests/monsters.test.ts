import { describe, expect, test } from 'vitest';
import type { Difficulty } from '../src/rules/bestiary';
import { damage, seesTarget } from '../src/rules/combat';
import { layZone } from '../src/rules/effects';
import { type Builds, Encounter } from '../src/rules/encounter';
import { sq } from '../src/rules/grid';
import { fixDice } from './support/scene';

/** A foe of one kind facing a hero, with everyone else out of the way. */
function face(level: number, species: string, at: [number, number], places: Record<string, [number, number]>, { builds = {}, party, difficulty = 'Moderate', variant = 0 }: { builds?: Builds; party?: string[]; difficulty?: Difficulty; variant?: number } = {}) {
  const e = new Encounter(level, 3, builds, party, difficulty, variant);
  const foe = e.order.find(u => u.monster?.speciesName === species)!;
  let spare = 0;
  for (const u of e.order) {
    const place = places[u.name];
    u.at = u === foe ? sq(...at) : place ? sq(...place) : u.hostile ? sq(9, spare++) : sq(spare++, 9);
    if (u.hostile && u !== foe) u.hp = 0;
  }
  e.index = e.order.indexOf(foe);
  const hero = (name: string) => e.order.find(u => u.name === name)!;
  return { e, foe, hero };
}

describe('breath weapons', () => {
  test('Chill Breath holds a hero, who can Escape, and hurts at the end of the turn', () => {
    const { e, foe, hero } = face(7, 'Frost Giant', [5, 4], { Magus: [3, 4] });
    const magus = hero('Magus');
    fixDice(e, 5);
    e.enemyStep();
    expect(e.history.some(l => l === `${foe.name} · Chill Breath`)).toBe(true);
    expect(magus.held).toBe(true);
    magus.hp = magus.maxHp;
    e.index = e.order.indexOf(magus);
    e.actions = 3;
    foe.reaction = false;
    expect(e.options().some(o => o.name === 'Stride' && o.targets.length > 0)).toBe(false);
    expect(e.options().some(o => o.name === 'Escape')).toBe(true);
    const before = magus.hp;
    e.endTurn();
    expect(magus.hp).toBeLessThan(before);
  });
  test('Pyre Breath leaves smoke that hides heroes, but not from the dragon', () => {
    const { e, foe, hero } = face(8, 'Young Cinder Dragon', [6, 4], { Magus: [3, 4], Cleric: [3, 5] });
    fixDice(e, 11);
    e.enemyStep();
    expect(e.zones.some(z => z.name === 'Smoke' && z.squares.includes(sq(3, 4)))).toBe(true);
    fixDice(e, 3);
    expect(seesTarget(e, foe, hero('Magus'))).toBe(true);
    expect(seesTarget(e, hero('Cleric'), hero('Magus'))).toBe(false);
  });
});

describe('reactions of monsters', () => {
  test('Boiling Blood burns whoever critically hits the dragon in melee', () => {
    for (const [name, action, feats] of [['Magus', 'Strike', []], ['Guardian', 'Taunting Strike', ['Taunting Strike']]] as const) {
      const { e, foe, hero } = face(8, 'Young Cinder Dragon', [5, 4], { [name]: [4, 4] }, { builds: { [name]: { feats: [...feats] } } });
      e.index = e.order.indexOf(hero(name));
      fixDice(e, 20);
      expect(e.act(action, foe.at), action).toBe(true);
      expect(e.history, action).toContain(`${foe.name} · Boiling Blood`);
      expect(foe.reaction).toBe(false);
    }
  });
  test('Swat Projectile raises a stone giant’s AC against arrows and costs it its grip', () => {
    const archers: [string, string, string][] = [['Fighter', 'Archer', 'Strike'], ['Magus', 'Starlit Span', 'Strike'], ['Magus', 'Starlit Span', 'Spellstrike']];
    for (const [name, subclass, action] of archers) {
      const { e, foe, hero } = face(10, 'Stone Giant', [7, 4], { [name]: [2, 4] }, { builds: { [name]: { subclass, feats: [] } }, party: [name, 'Guardian', 'Cleric', 'Wizard', 'Rogue'] });
      const archer = hero(name);
      e.index = e.order.indexOf(archer);
      expect(archer.rangeIncrement).toBeGreaterThan(0);
      fixDice(e, 10);
      expect(e.act(action, foe.at), `${name} ${action}`).toBe(true);
      expect(e.history, `${name} ${action}`).toContain(`${foe.name} · Swat Projectile`);
      expect(foe.gripLost).toBe(true);
      expect(foe.reaction).toBe(false);
    }
  });
  test('giants and salamanders have Reactive Strike', () => {
    for (const [level, species] of [[7, 'Frost Giant'], [9, 'Fire Giant'], [10, 'Cloud Giant'], [9, 'Salamander']] as const) {
      const { e, foe, hero } = face(level, species, [5, 4], { Magus: [4, 4] });
      e.index = e.order.indexOf(hero('Magus'));
      fixDice(e, 10);
      e.act('Stride', sq(2, 4));
      expect(e.history, species).toContain(`${foe.name} · Reactive Strike`);
    }
  });
});

describe('activities of monsters', () => {
  test('a wolf’s Knockdown is a check against Reflex', () => {
    for (const [check, falls] of [[19, true], [2, false]] as const) {
      const { e, foe, hero } = face(3, 'Wolf', [5, 4], { Magus: [4, 4] });
      const magus = hero('Magus');
      magus.reaction = false;
      // The bite rolls 17, then the Knockdown rolls its own die. Every other die shows 1.
      const dice = [17, check];
      e.roll = (sides, count = 1) => (sides === 20 ? dice.shift() ?? 1 : count);
      e.enemyStep();
      expect(e.history).toContain(`${foe.name} · Knockdown → Magus`);
      expect(magus.prone).toBe(falls);
    }
  });
  test('Flaming Stroke hits two heroes in a line', () => {
    const { e, foe, hero } = face(9, 'Fire Giant', [5, 4], { Magus: [4, 4], Wizard: [3, 4] });
    fixDice(e, 15);
    e.enemyStep();
    expect(e.history).toContain(`${foe.name} · Flaming Stroke`);
    expect(hero('Magus').hp).toBeLessThan(hero('Magus').maxHp);
    expect(hero('Wizard').hp).toBeLessThan(hero('Wizard').maxHp);
  });
  test('Wind Strike follows a heavy hit with a roar of wind', () => {
    const { e, foe, hero } = face(10, 'Cloud Giant', [5, 4], { Guardian: [3, 4], Magus: [4, 4] });
    fixDice(e, 12);
    e.enemyStep();
    expect(e.history.some(l => l.startsWith(`${foe.name} · Wind Strike → `))).toBe(true);
    expect(hero('Magus').hp + hero('Guardian').hp).toBeLessThan(hero('Magus').maxHp + hero('Guardian').maxHp);
  });
  test('a stone giant’s boulder can knock a hero down', () => {
    const { e, hero } = face(10, 'Stone Giant', [9, 4], { Wizard: [2, 4] });
    const wizard = hero('Wizard');
    for (const u of e.order) if (!u.hostile && u !== wizard) { u.hp = 0; u.dying = 4; }
    // The rock rolls 16, and the Wizard's save rolls 2.
    const dice = [16, 2];
    e.roll = (sides, count = 1) => (sides === 20 ? dice.shift() ?? 1 : count);
    e.enemyStep();
    expect(e.history.some(l => l.includes('Create Boulder'))).toBe(true);
    expect(wizard.prone).toBe(true);
  });
  test('Ice Stride ignores snow but not mud', () => {
    const { e, foe } = face(7, 'Frost Giant', [5, 4], {});
    const reach = () => e.moves().get(sq(3, 4))?.feet;
    layZone(e, { name: 'Ice Storm', owner: 0, turns: 5, rough: 5, squares: [sq(4, 3), sq(4, 4), sq(4, 5), sq(3, 3), sq(3, 4), sq(3, 5)] });
    expect(reach()).toBe(10);
    layZone(e, { name: 'Mud Pit', owner: 0, turns: 5, rough: 5, squares: [sq(4, 3), sq(4, 4), sq(4, 5), sq(3, 3), sq(3, 4), sq(3, 5)] });
    expect(reach()).toBe(20);
    expect(foe.ability('Ice Stride')).toBeTruthy();
  });
});

test('nobody stops on a downed hero, who can be healed where they fell', () => {
  const { e, hero } = face(1, 'Goblin Commando', [5, 4], { Magus: [4, 4] });
  damage(e, hero('Magus'), 500, true, false);
  expect(e.moves().has(sq(4, 4))).toBe(false);
  expect(e.moves().has(sq(3, 4))).toBe(true);
});

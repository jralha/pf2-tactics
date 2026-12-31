import { describe, expect, test } from 'vitest';
import { afflict, ignite, runHazards } from '../src/rules/effects';
import type { Encounter } from '../src/rules/encounter';
import { sq } from '../src/rules/grid';
import { GRIMOIRE } from '../src/rules/grimoire';
import { MORE_SPELLS } from '../src/rules/grimoire2';
import { costsOf, type SpellSpec } from '../src/rules/spec';
import { optionName, pushAway } from '../src/rules/spells';
import { faults } from './support/play';
import { fixDice, offered, scene } from './support/scene';

const CASTERS = { arcane: 'Wizard', divine: 'Cleric', primal: 'Druid' } as const;
const PARTY = ['Wizard', 'Cleric', 'Druid', 'Fighter', 'Magus'];
const casterOf = (spec: SpellSpec) => CASTERS[spec.traditions[0] as keyof typeof CASTERS];

/** A hero with one spell prepared, a hurt ally beside them and two foes close by. */
function ready(name: string, { rank, className, level, foe = [5, 5] }: { rank?: number; className?: string; level?: number; foe?: [number, number] } = {}) {
  const spec = GRIMOIRE.find(s => s.name === name)!, at = rank ?? spec.baseRank, caster = className ?? casterOf(spec);
  const build = spec.cantrip ? { feats: [], cantrips: [name] } : { feats: [], spells: { [at]: [name] } };
  const { e, hero, foes } = scene(level ?? at * 2 - 1, { [caster]: build }, caster, { [caster]: [4, 5], Fighter: [4, 7], foe0: foe, foe1: [6, 7] }, PARTY);
  const ally = e.order.find(u => u.name === 'Fighter')!;
  ally.hp = Math.max(1, ally.hp - 20);
  for (const f of foes) Object.assign(f, { maxHp: 500, hp: 500, reaction: false });
  const option = (cost: number) => (spec.cantrip ? name : optionName(spec, at, cost));
  /** Cast at the first foe, the ally or the caster, whichever the spell is for. */
  const cast = (cost = costsOf(spec)[0], where = foes[0].at) => {
    const squares = offered(e, option(cost)), aim = [where, ally.at, hero.at].find(s => squares.includes(s)) ?? squares[0];
    expect(squares.length, `${name} has no target`).toBeGreaterThan(0);
    expect(e.act(option(cost), aim), name).toBe(true);
  };
  return { e, hero, ally, foe: foes[0], other: foes[1], cast, spec };
}

/** Pass turns until this combatant is about to act, without letting anyone do anything. */
function passTo(e: Encounter, id: number): void {
  do e.endTurn(); while (e.active.id !== id);
}

describe('the list', () => {
  test('adds at least 60 spells over every rank and tradition', () => {
    expect(MORE_SPELLS.length).toBeGreaterThanOrEqual(60);
    for (const tradition of ['arcane', 'divine', 'primal'] as const)
      for (let rank = 1; rank <= 5; rank++) expect(MORE_SPELLS.some(s => !s.cantrip && s.baseRank === rank && s.traditions.includes(tradition)), `${tradition} ${rank}`).toBe(true);
  });

  test('names are unique and every spell is described', () => {
    expect(new Set(GRIMOIRE.map(s => s.name)).size).toBe(GRIMOIRE.length);
    for (const s of MORE_SPELLS) {
      expect(s.text, s.name).toMatch(/\.$/);
      expect(s.text, s.name).not.toContain('\u2014');
    }
  });

  test.each(MORE_SPELLS.map(s => [s.name, s] as const))('%s can be cast with every action count and roll', (name, spec) => {
    for (const cost of costsOf(spec))
      for (const die of [1, 8, 15, 20]) {
        // The hook needs some distance, and goblins never catch the pox.
        const { e, cast, hero } = ready(name, name === 'Retrieving Hook' ? { foe: [6, 5] } : name === 'Goblin Pox' ? { level: 5 } : {});
        fixDice(e, die);
        cast(cost);
        expect(faults(e)).toEqual([]);
        if (!spec.cantrip) expect(hero.slots[spec.baseRank]).toBeLessThan(5);
        // Whatever it left behind plays out for two rounds.
        for (let i = 0; i < e.order.length * 2 && !e.result; i++) {
          while (e.active.hostile && e.actions > 0 && !e.result && e.active.level('confused') > 0) e.enemyStep();
          if (!e.result) e.endTurn();
        }
        expect(faults(e)).toEqual([]);
      }
  });
});

describe('damage', () => {
  const loss = (name: string, die: number, options: Parameters<typeof ready>[1] = {}, cost?: number) => {
    const { e, foe, cast } = ready(name, options);
    const plain = foe.monster!;
    // A target with no weaknesses or resistances.
    Object.defineProperty(foe, 'monster', { value: { ...plain, speciesName: 'Nobody' } });
    Object.assign(foe, { fort: 10, reflex: 10, will: 10 });
    fixDice(e, die);
    cast(cost);
    return 500 - foe.hp;
  };
  // A natural 1 critically fails the save, and a natural 20 on an attack is a critical hit. Dice always show their highest.
  test.each([
    ['Daze', 1, {}, undefined, 12], ['Daze', 1, { level: 5 }, undefined, 24], ['Void Warp', 1, {}, undefined, 16],
    ['Telekinetic Projectile', 20, {}, undefined, 24], ['Phase Bolt', 20, {}, undefined, 24],
    ['Acidic Burst', 1, {}, undefined, 24], ['Acidic Burst', 1, { rank: 3 }, undefined, 72],
    ['Bone Spray', 1, {}, undefined, 40], ['Bone Spray', 1, { rank: 4 }, undefined, 80],
    ['Murder of Crows', 20, {}, undefined, 48], ['Ignite Fireworks', 1, { rank: 4 }, undefined, 64],
    ['Moonlight Ray', 20, {}, undefined, 60], ['Iron Rain', 1, {}, undefined, 48], ['Gravity Wave', 1, { rank: 5 }, undefined, 80],
    ['Soul Cutter', 20, {}, 1, 36], ['Soul Cutter', 20, {}, 2, 72], ['Weapon Tide', 1, { rank: 5 }, 2, 96],
    ['Force Rain', 1, {}, 1, 48], ['Force Rain', 1, {}, 2, 96], ['Force Rain', 1, { rank: 5 }, 3, 25],
    ['Blazing Fissure', 1, {}, undefined, 120], ['Calcium Rain', 1, {}, undefined, 80], ['Plasma Whirl', 1, {}, 1, 48], ['Plasma Whirl', 1, {}, 2, 120],
    ['Unravel Existence', 1, {}, undefined, 100], ['Geyser', 1, {}, undefined, 104], ['Lightning Lasso', 1, {}, undefined, 24],
  ] as const)('%s with a %i', (name, die, options, cost, expected) => {
    expect(loss(name, die, options, cost)).toBe(expected);
  });

  test('a missed Horizon Thunder Sphere still hurts with three actions', () => {
    for (const [cost, expected] of [[2, 0], [3, 9]] as const) {
      const { e, foe, hero, cast } = ready('Horizon Thunder Sphere');
      // A miss by 5.
      fixDice(e, foe.ac - (hero.spellDc - 10) - 5);
      cast(cost);
      expect(500 - foe.hp).toBe(expected);
    }
  });
});

describe('effects on creatures', () => {
  test('persistent damage carries its extra condition away with it', () => {
    const { e, foe, cast } = ready('Sticky Fire');
    fixDice(e, 20);
    cast();
    expect(foe.level('enfeebled')).toBe(1);
    expect(foe.fireDice).toBe(2);
    passTo(e, foe.id);
    e.endTurn();
    expect(foe.fireDice).toBe(0);
    expect(foe.level('enfeebled')).toBe(0);
  });

  test('sleep costs AC and actions until something hurts the sleeper', () => {
    const { e, foe, cast } = ready('Sleep', { rank: 4 });
    const ac = foe.ac;
    fixDice(e, 1);
    cast();
    // -4 while unconscious and -2 for being off-guard, which prone does not add to.
    expect(foe.ac).toBe(ac - 6);
    passTo(e, foe.id);
    expect(e.actions).toBe(0);
    ignite(e, foe, { kind: 'Bleed', dice: 0, sides: 0, flat: 1 });
    e.endTurn();
    expect(foe.level('asleep')).toBe(0);
  });

  test('the noise of battle wakes a sleeper at low rank', () => {
    const { e, foe, cast } = ready('Sleep');
    fixDice(e, 1);
    cast();
    expect(foe.level('asleep')).toBe(1);
    fixDice(e, 15);
    passTo(e, foe.id);
    expect(foe.level('asleep')).toBe(0);
    expect(e.actions).toBe(3);
  });

  test('a calmed foe wastes its turn while the spell is Sustained', () => {
    const { e, hero, foe, cast } = ready('Calm', { level: 9 });
    fixDice(e, 2);
    Object.assign(foe, { will: -20 });
    cast();
    // Incapacitation softens the critical failure of a higher-level foe, so damage would end this.
    expect(foe.effects.find(x => x.kind === 'calm')?.fragile).toBe(true);
    passTo(e, foe.id);
    expect(e.actions).toBe(0);
    passTo(e, hero.id);
    e.endTurn();
    expect(foe.effects.some(x => x.name === 'Calm')).toBe(false);
  });

  test('a confused foe attacks its own side', () => {
    const { e, foe, other, cast } = ready('Confusion');
    fixDice(e, 1);
    cast();
    expect(foe.level('confused')).toBe(1);
    expect(foe.exposed).toBe(true);
    for (const u of e.order) if (!u.hostile) u.at = sq(0, e.order.indexOf(u));
    other.at = sq(6, 5);
    passTo(e, foe.id);
    e.roll = (sides, count = 1) => (sides === 20 ? 19 : count);
    for (let i = 0; i < 6 && e.active === foe; i++) e.enemyStep();
    expect(e.history.some(line => line.includes(`→ ${other.name}`))).toBe(true);
    expect(other.hp + foe.hp).toBeLessThan(1000);
  });

  test('damage can clear a confused head', () => {
    const { e, foe, cast } = ready('Confusion');
    fixDice(e, 1);
    cast();
    fixDice(e, 11);
    ignite(e, foe, { kind: 'Bleed', dice: 0, sides: 0, flat: 1 });
    passTo(e, foe.id);
    e.endTurn();
    expect(foe.level('confused')).toBe(0);
    expect(foe.level('noReactions')).toBe(0);
  });

  test('a disease moves by stages and can be shaken off', () => {
    const { e, foe, cast } = ready('Goblin Pox', { level: 5 });
    Object.defineProperty(foe, 'monster', { value: { ...foe.monster!, speciesName: 'Nobody' } });
    fixDice(e, 1);
    cast();
    expect(foe.level('lingering')).toBe(2);
    expect(foe.level('slowed')).toBe(1);
    fixDice(e, 20);
    passTo(e, foe.id);
    e.endTurn();
    expect(foe.level('lingering')).toBe(0);
    expect(foe.level('sickened')).toBe(0);
  });

  test('Agitate only hurts a foe that stays put', () => {
    for (const moves of [true, false]) {
      const { e, foe, cast } = ready('Agitate');
      fixDice(e, 1);
      cast();
      passTo(e, foe.id);
      if (moves) foe.at = sq(9, 9);
      e.endTurn();
      expect(foe.hp).toBe(moves ? 500 : 484);
    }
  });

  test("Warrior's Regret counts the creatures its victim hurt", () => {
    const { e, foe, ally, hero, cast } = ready("Warrior's Regret");
    fixDice(e, 1);
    cast();
    passTo(e, foe.id);
    ally.hp--;
    hero.hp--;
    e.endTurn();
    expect(foe.hp).toBe(500 - 16);
    passTo(e, foe.id);
    e.endTurn();
    expect(foe.hp).toBe(500 - 16);
  });

  test('Inevitable Disaster strikes later', () => {
    const { e, foe, cast } = ready('Inevitable Disaster');
    Object.defineProperty(foe, 'monster', { value: { ...foe.monster!, speciesName: 'Nobody' } });
    e.roll = (sides, count = 1) => (sides === 20 ? 1 : sides === 4 ? 2 : sides * count);
    cast();
    passTo(e, foe.id);
    expect(foe.hp).toBe(500);
    passTo(e, foe.id);
    expect(foe.hp).toBe(500 - 110);
  });

  test('fatigue lowers AC and saves', () => {
    const { e, foe, cast } = ready("Day's Weight");
    const { ac } = foe, will = foe.save('will');
    fixDice(e, 1);
    cast();
    expect([foe.ac, foe.save('will')]).toEqual([ac - 1, will - 1]);
  });

  test('Feral Shades is harder to resist while prone', () => {
    const { spec, e, foe } = ready('Feral Shades');
    expect(spec.saveMod!(e, foe)).toBe(0);
    foe.prone = true;
    expect(spec.saveMod!(e, foe)).toBe(-2);
  });

  test('Skyglass cuts a foe that gets out', () => {
    const { e, foe, cast } = ready('Skyglass Prison');
    fixDice(e, 5);
    Object.assign(foe, { fort: -10 });
    cast();
    expect(foe.held).toBe(true);
    foe.effects = foe.effects.filter(x => x.name !== 'Skyglass Prison');
    passTo(e, foe.id);
    expect(foe.hp).toBeLessThan(500);
    expect(foe.effects.length).toBe(0);
  });
});

describe('zones', () => {
  test('Petal Storm hurts once a round', () => {
    const { e, foe, cast } = ready('Petal Storm');
    fixDice(e, 1);
    cast();
    expect(foe.hp).toBe(500);
    runHazards(e, foe, 'start');
    const after = foe.hp;
    expect(after).toBeLessThan(500);
    runHazards(e, foe, 'enter');
    expect(foe.hp).toBe(after);
  });

  test('a wall burns what walks through it but not what walks around', () => {
    const { e, foe, cast } = ready('Wall of Fire', { foe: [9, 5] });
    fixDice(e, 10);
    cast(3, sq(6, 5));
    const wall = e.zones.find(z => z.name === 'Wall of Fire')!;
    expect(wall.squares.every(c => c.x === 6)).toBe(true);
    foe.at = sq(5, 5);
    runHazards(e, foe, 'enter', sq(7, 5));
    const after = foe.hp;
    expect(after).toBeLessThan(500);
    wall.squares = [sq(6, 5)];
    runHazards(e, foe, 'enter', sq(7, 5));
    expect(foe.hp).toBe(after);
  });

  test('a Wall of Thorns stops at creatures', () => {
    const { e, cast, other } = ready('Wall of Thorns', { foe: [9, 5] });
    other.at = sq(6, 7);
    cast(3, sq(6, 5));
    expect(e.zones[0].squares.some(c => c.y >= 7)).toBe(false);
    expect(e.board.mire.get(sq(6, 5))).toBe(5);
  });

  test('a mine goes off once', () => {
    const { e, foe, cast } = ready('Instant Minefield', { foe: [7, 2] });
    fixDice(e, 1);
    cast(3, sq(7, 2));
    const field = e.zones.find(z => z.name === 'Instant Minefield')!;
    expect(field.squares.length).toBe(6);
    foe.at = field.squares[0];
    runHazards(e, foe, 'enter');
    expect(foe.hp).toBeLessThan(500);
    expect(field.squares.length).toBe(5);
  });

  test('Tree of Life heals and Tree of Death hurts', () => {
    const { e, foe, ally, cast } = ready('Tree of Life and Death', { foe: [8, 1] });
    fixDice(e, 1);
    cast(3, sq(8, 2));
    const [life, death] = ['Tree of Life', 'Tree of Death'].map(name => e.zones.find(z => z.name === name)!);
    ally.at = life.squares[0];
    const { hp } = ally;
    runHazards(e, ally, 'start');
    expect(ally.hp).toBeGreaterThan(hp);
    expect(death.squares).toContain(foe.at);
    runHazards(e, foe, 'start');
    expect(foe.hp).toBeLessThan(500);
  });

  test('Stagnate Time takes actions', () => {
    const { e, foe, cast } = ready('Stagnate Time');
    fixDice(e, 1);
    cast();
    passTo(e, foe.id);
    expect(e.actions).toBe(1);
  });
});

describe('movement', () => {
  test('a push goes straight away, as far as it says', () => {
    const push = (from: [number, number], feet: number) => {
      const { e, foes: [foe] } = scene(3, {}, 'Wizard', { Wizard: [4, 4], foe0: from });
      // Nobody else in the way.
      e.order.filter(u => u !== foe).forEach((u, i) => { u.at = sq(i, 0); });
      pushAway(e, sq(4, 4), foe, feet / 5);
      return [foe.at.x, foe.at.y];
    };
    expect([push([5, 4], 10), push([4, 5], 10), push([4, 3], 5)]).toEqual([[7, 4], [4, 7], [4, 2]]);
    // The second diagonal costs 10 feet, so 10 feet cover one diagonal and one straight square.
    expect(push([5, 5], 5)).toEqual([6, 6]);
    expect(Math.max(...push([5, 5], 10).map(n => n - 5))).toBe(2);
    expect(push([5, 5], 15)).toEqual([7, 7]);
  });
  test('Jump, Translocate and Time Jump put the caster on the chosen square', () => {
    for (const [name, to] of [['Jump', [4, 1]], ['Translocate', [0, 9]], ['Time Jump', [2, 1]]] as const) {
      const { e, hero, cast, foe } = ready(name);
      foe.at = sq(9, 5);
      for (const u of e.order) if (u !== hero && u.at === sq(to[0], to[1])) u.at = sq(9, 0);
      cast(undefined, sq(to[0], to[1]));
      expect(hero.at, name).toBe(sq(to[0], to[1]));
    }
  });

  test('Blazing Dive burns what is near the landing', () => {
    const { e, hero, foe, cast } = ready('Blazing Dive', { foe: [8, 2] });
    fixDice(e, 1);
    cast(undefined, sq(7, 2));
    expect(hero.at).toBe(sq(7, 2));
    expect(foe.hp).toBeLessThan(500);
  });

  test('Gravitational Pull drags a foe closer', () => {
    const { e, foe, cast } = ready('Gravitational Pull', { foe: [8, 5] });
    fixDice(e, 2);
    Object.assign(foe, { fort: -5 });
    cast(2);
    expect(foe.at.feet(sq(4, 5))).toBe(5);
  });

  test('Blink Charge arrives beside its target and Strikes', () => {
    const { e, hero, foe, cast } = ready('Blink Charge', { className: 'Cleric', foe: [8, 2] });
    fixDice(e, 20);
    cast();
    expect(hero.at.feet(foe.at)).toBe(5);
    expect(foe.hp).toBeLessThan(500 - 32);
  });
});

describe('help for the party', () => {
  test('Spirit Link moves Hit Points each turn', () => {
    const { e, hero, ally, cast } = ready('Spirit Link');
    const before = [hero.hp, ally.hp];
    cast(undefined, ally.at);
    expect([hero.hp, ally.hp]).toEqual([before[0] - 2, before[1] + 2]);
    passTo(e, hero.id);
    expect(hero.hp).toBe(before[0] - 4);
  });

  test('Enlarge lengthens reach and hits harder', () => {
    const { ally, cast } = ready('Enlarge', { rank: 4 });
    const { reach } = ally;
    cast(undefined, ally.at);
    expect([ally.reach, ally.level('damageStatus'), ally.level('clumsy')]).toEqual([reach + 10, 4, 1]);
  });

  test('Vital Seed drains foes to heal an ally', () => {
    const { e, ally, foe, cast } = ready('Vital Seed');
    fixDice(e, 1);
    const { hp } = ally;
    cast(undefined, ally.at);
    expect(foe.hp).toBeLessThan(500);
    expect(ally.hp).toBeGreaterThan(hp);
  });

  test('Flicker resists everything but force', () => {
    const { e, hero, cast } = ready('Flicker');
    cast(undefined, hero.at);
    expect(hero.level('resistAll')).toBe(5);
    fixDice(e, 10);
    const { at } = hero;
    e.endTurn();
    expect(hero.at.feet(at)).toBe(10);
  });

  test('Warding Aggression lasts while the foe keeps getting hurt', () => {
    const { e, hero, foe, cast } = ready('Warding Aggression', { className: 'Magus' });
    e.roll = (sides, count = 1) => (sides === 20 ? 20 : count);
    cast();
    expect(hero.level('warded')).toBe(3);
    passTo(e, hero.id);
    expect(hero.level('warded')).toBe(2);
    e.endTurn();
    expect(hero.level('warded')).toBe(0);
    expect(foe.hp).toBeLessThan(500);
  });

  test('a lingering spell can be thrown again after a turn off', () => {
    const { e, hero, foe, cast } = ready('Spectral Blade');
    fixDice(e, 1);
    cast();
    passTo(e, hero.id);
    passTo(e, hero.id);
    fixDice(e, 20);
    expect(e.act('Sustain: Spectral Blade', foe.at)).toBe(true);
    expect(foe.hp).toBeLessThan(500);
  });

  test('Benediction and Malediction move AC by one', () => {
    const a = ready('Benediction'), ac = a.hero.ac;
    a.cast();
    expect(a.hero.ac).toBe(ac + 1);
    const b = ready('Malediction'), foeAc = b.foe.ac;
    fixDice(b.e, 1);
    b.cast();
    expect(b.foe.ac).toBe(foeAc - 1);
    afflict(b.e, b.foe, 'clumsy', 1, 'minute');
    expect(b.foe.ac).toBe(foeAc - 1);
  });
});

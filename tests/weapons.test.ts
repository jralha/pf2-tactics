import { describe, expect, test } from 'vitest';
import { resolve } from '../src/rules/character';
import { sq } from '../src/rules/grid';
import { fixDice, offered, scene } from './support/scene';

const FIGHT = { Fighter: [4, 4], foe0: [5, 4] } as Record<string, [number, number]>;
const PARTY = ['Fighter', 'Guardian', 'Cleric', 'Druid', 'Wizard'];
const fighter = (other: string, feats: string[] = [], level = 1, weapon = 'Longsword') => scene(level, { Fighter: { feats, weapon, other } }, 'Fighter', FIGHT, PARTY);

describe('two weapons in hand', () => {
  test('a carried shield is a weapon, and works with haste', () => {
    const { e, hero, foes } = fighter('Steel shield');
    expect(offered(e, 'Strike')).toEqual([sq(5, 4)]);
    expect(offered(e, 'Strike with Shield Bash')).toEqual([sq(5, 4)]);
    fixDice(e, 15);
    Object.assign(e, { actions: 0, extraAction: true });
    const before = foes[0].hp;
    expect(e.act('Strike with Shield Bash', sq(5, 4))).toBe(true);
    expect(before - foes[0].hp).toBe(4 + hero.str);
    expect([e.actions, e.extraAction, e.grip]).toEqual([0, false, 'main']);
    expect(e.history).toContain(`Fighter · Shield Bash Strike → ${foes[0].name}`);
  });
  test('there is nothing to choose with one weapon, two alike or a broken shield', () => {
    const names = (e: ReturnType<typeof fighter>['e']) => e.options().filter(o => o.base).map(o => o.name);
    expect(names(fighter('Free hand').e)).toEqual([]);
    expect(names(fighter('Shortsword', [], 1, 'Shortsword').e)).toEqual([]);
    const { e, hero } = fighter('Steel shield');
    hero.shieldHp = Math.trunc(hero.shieldMax / 2);
    expect(names(e)).toEqual([]);
  });
  test('feats of one Strike take either weapon', () => {
    const { e, hero, foes } = fighter('Shortsword', ['Vicious Swing']);
    fixDice(e, 15);
    const before = foes[0].hp = 90;
    expect(e.act('Vicious Swing with Shortsword', sq(5, 4))).toBe(true);
    expect(before - foes[0].hp).toBe(12 + hero.str);
    expect(e.attacks).toBe(2);
  });
  test('a shield needs martial training to swing well', () => {
    const bash = (name: string, general: string[] = []) => { const { sheet } = resolve(name, 3, { feats: [], weapon: 'Mace', other: 'Steel shield', general }); return sheet.attack - sheet.offhandAttack; };
    expect(bash('Fighter')).toBe(0);
    // Level 3 and trained: 5 less.
    expect(bash('Druid')).toBe(5);
    expect(bash('Druid', ['Weapon Proficiency'])).toBe(0);
  });
  test('Shield Warfare improves the shield and nothing else', () => {
    const { e, hero, foes } = scene(1, { Guardian: { feats: ['Shield Warfare'], weapon: 'Longsword', other: 'Steel shield' } }, 'Guardian', { Guardian: [4, 4], foe0: [5, 4] }, PARTY);
    fixDice(e, 12);
    foes[0].hp = 90;
    e.act('Strike', sq(5, 4));
    expect(foes[0].hp).toBe(90 - 8 - hero.bonus);
    e.attacks = 0;
    e.act('Strike with Shield Bash', sq(5, 4));
    expect(foes[0].hp).toBe(90 - 8 - hero.bonus - 6 - hero.str);
  });
});

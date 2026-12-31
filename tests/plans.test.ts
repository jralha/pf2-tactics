import { describe, expect, test } from 'vitest';
import { resolve } from '../src/rules/character';
import { amend, buildAt, buildsAt, forget, planAt, type Plans, plansFrom, sourceLevel, spread } from '../src/rules/plans';
import { CLASS_NAMES } from '../src/rules/types';

describe('builds for every level', () => {
  test('a level follows the nearest one below, then above, until it gets its own', () => {
    const plans: Plans = {};
    expect(sourceLevel(plans, 'Fighter', 5)).toBeNull();
    amend(plans, 'Fighter', 4, p => { p.weapon = 'Maul'; });
    expect([1, 4, 10].map(at => buildAt(plans, 'Fighter', at).weapon)).toEqual(['Maul', 'Maul', 'Maul']);
    amend(plans, 'Fighter', 8, p => { p.weapon = 'Glaive'; });
    expect([1, 4, 7, 8, 10].map(at => buildAt(plans, 'Fighter', at).weapon)).toEqual(['Maul', 'Maul', 'Maul', 'Glaive', 'Glaive']);
    forget(plans, 'Fighter', 4);
    expect(sourceLevel(plans, 'Fighter', 1)).toBe(8);
  });

  test('changing one level leaves the choices of the others alone', () => {
    const plans: Plans = {}, high = ['Vicious Swing', 'Intimidating Strike', 'Slam Down', 'Furious Focus'];
    amend(plans, 'Fighter', 6, p => { p.subclass = 'Greatsword'; p.feats = high; });
    // Level 2 starts from the level 6 build, and keeps what is legal there.
    expect(buildAt(plans, 'Fighter', 2).feats).toEqual(['Vicious Swing', 'Intimidating Strike']);
    amend(plans, 'Fighter', 2, p => { p.feats = ['Sudden Charge']; p.subclass = 'Polearm'; });
    expect(planAt(plans, 'Fighter', 6)).toMatchObject({ subclass: 'Greatsword', feats: high });
    expect(buildAt(plans, 'Fighter', 2)).toMatchObject({ subclass: 'Polearm', feats: ['Sudden Charge'] });
  });

  test('one build can be copied to every level', () => {
    const plans: Plans = {};
    amend(plans, 'Wizard', 3, p => { p.weapon = 'Dagger'; });
    amend(plans, 'Wizard', 9, p => { p.weapon = 'Club'; });
    amend(plans, 'Druid', 9, p => { p.subclass = 'Stone'; });
    spread(plans, 'Wizard', 3);
    expect([1, 3, 9].map(at => buildAt(plans, 'Wizard', at).weapon)).toEqual(['Dagger', 'Dagger', 'Dagger']);
    expect(planAt(plans, 'Druid', 9)).toEqual({ subclass: 'Stone' });
  });

  test('older saves keep their builds', () => {
    const plans = plansFrom({ level: 7, builds: { Fighter: { subclass: 'Archer', feats: ['Point Blank Stance'] }, Rogue: { subclass: 'Ruffian', feats: ['Nimble Dodge'] }, Wizard: { spells: { 5: ['Cone of Cold'] } } }, custom: ['Fighter'] });
    expect(plans).toEqual({ 7: { Fighter: { subclass: 'Archer', feats: ['Point Blank Stance'] }, Rogue: { subclass: 'Ruffian' }, Wizard: { spells: { 5: ['Howling Blizzard'] } } } });
    expect(plansFrom({ level: 3 })).toEqual({});
    expect(plansFrom({ plans })).toBe(plans);
  });

  test('every class is legal at every level, wherever its choices were made', () => {
    const plans: Plans = {};
    for (const name of CLASS_NAMES) amend(plans, name, 5, p => { p.general = ['Toughness', 'Fleet']; });
    for (let level = 1; level <= 10; level++) for (const [name, build] of Object.entries(buildsAt(plans, level))) expect(resolve(name, level, build).errors, `${name} ${level}`).toEqual([]);
  });
});

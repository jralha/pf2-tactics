import { Degree } from './checks';
import type { Combatant } from './combatant';
import { grantTempHp } from './effects';
import type { Encounter } from './encounter';

type Save = 'fort' | 'reflex' | 'will';

/** Levels at which a class turns a success on a save into a critical success. */
const RESOLVE: Record<string, Partial<Record<Save, number>>> = {
  Guardian: { fort: 9 }, Cleric: { will: 9 }, Magus: { will: 9 }, Fighter: { fort: 9 }, Rogue: { reflex: 7, fort: 9 }, Kineticist: { fort: 7, reflex: 11 }, Champion: { fort: 9, will: 11 }, Ranger: { reflex: 7, fort: 11 }, Animist: { will: 13 }, Commander: { will: 11 }, Bard: { will: 9 },
};

/** The save a Monk perfects at level 7. */
const PATHS: Record<string, Save> = { Fortitude: 'fort', Reflex: 'reflex', Will: 'will' };

/** Apply class features that improve a hero's saving throw, and what follows from a very good one. */
export function settleSave(e: Encounter, unit: Combatant, which: Save, degree: Degree, fear = false): Degree {
  if (unit.hostile) return degree;
  const brave = unit.name === 'Fighter' && e.level >= 3 && fear;
  if (degree === Degree.Success && (e.level >= (RESOLVE[unit.name]?.[which] ?? 99) || brave || PATHS[unit.choice('path')] === which)) {
    degree = Degree.CriticalSuccess;
    e.history.push(`${unit.name} · Improves the save to a critical success`);
  }
  if (degree === Degree.CriticalSuccess && which === 'will' && unit.has('Resounding Bravery') && unit.level('saveStatus') < (fear ? 2 : 1)) {
    const scale = fear ? 2 : 1;
    unit.effects.push({ kind: 'saveStatus', value: scale, name: 'Resounding Bravery', source: unit.id, owner: unit.id, at: 'start', turns: 10, dc: 0 });
    grantTempHp(e, unit, Math.trunc(e.level / 2) * scale);
  }
  return degree;
}

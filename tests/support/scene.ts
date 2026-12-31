import type { Combatant } from '../../src/rules/combatant';
import { type Builds, Encounter } from '../../src/rules/encounter';
import { sq, type Square } from '../../src/rules/grid';

/** A battle set up by hand: chosen units keep their places, everyone else stands far away. */
export function scene(level: number, builds: Builds, active: string, places: Record<string, [number, number]>, party?: readonly string[]): { e: Encounter; hero: Combatant; foes: Combatant[] } {
  const e = new Encounter(level, 3, builds, party);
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
export const fixDice = (e: Encounter, d20: number) => { e.roll = (sides, count = 1) => (sides === 20 ? d20 : sides * count); };
export const offered = (e: Encounter, name: string): Square[] => e.options().find(o => o.name === name)?.targets ?? [];

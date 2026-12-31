import bestiary from '../data/bestiary.json';
import encounters from '../data/encounters.json';
import type { Enemy, EncounterRoster } from './types';

export const MIN_LEVEL = 1;
export const MAX_LEVEL = 10;
export const DIFFICULTIES = ['Moderate', 'Severe', 'Extreme'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];
/** The XP budget of each threat for a party of five. GM Core pg. 75. */
export const BUDGETS: Record<Difficulty, number> = { Moderate: 100, Severe: 150, Extreme: 200 };
/** XP for a creature by its level minus the party's, from −4 to +4. */
const CREATURE_XP = [10, 15, 20, 30, 40, 60, 80, 120, 160];

const CREATURES = new Map((bestiary as Omit<Enemy, 'name'>[]).map(c => [c.speciesName, c]));
const ROSTERS = (encounters as unknown as { level: number; difficulty: Difficulty; title: string; creatures: Record<string, number> }[]).map((e): EncounterRoster => ({
  partyLevel: e.level, title: e.title, difficulty: e.difficulty,
  totalXp: Object.entries(e.creatures).reduce((sum, [species, count]) => sum + count * CREATURE_XP[CREATURES.get(species)!.level - e.level + 4], 0),
  enemies: Object.entries(e.creatures).flatMap(([species, count]) =>
    Array.from({ length: count }, (_, i) => ({ ...CREATURES.get(species)!, name: count > 1 ? `${species} ${i + 1}` : species }))),
}));

/** Every encounter of one level and difficulty. */
export const rostersFor = (level: number, difficulty: Difficulty): EncounterRoster[] => ROSTERS.filter(r => r.partyLevel === level && r.difficulty === difficulty);

/** The enemies a party of five faces. */
export function rosterFor(level: number, difficulty: Difficulty = 'Moderate', index = 0): EncounterRoster {
  const roster = rostersFor(level, difficulty)[index];
  if (!roster) throw new RangeError(`No ${difficulty.toLowerCase()} encounter ${index} for level ${level}.`);
  return roster;
}

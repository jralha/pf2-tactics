import rosters from '../data/encounters.json';
import type { EncounterRoster } from './types';

export const MIN_LEVEL = 1;
export const MAX_LEVEL = 10;

/** The enemies a party of five faces at this level. */
export function rosterFor(level: number): EncounterRoster {
  const roster = (rosters as EncounterRoster[]).find(r => r.partyLevel === level);
  if (!roster) throw new RangeError(`No encounter for level ${level}.`);
  return roster;
}

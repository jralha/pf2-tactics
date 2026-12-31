import { weaponPotency } from './arms';
import { canStrike } from './combat';
import type { Combatant } from './combatant';
import type { Encounter } from './encounter';
import { reacts } from './reactions';

const AID_DC = 15;

/** Whether a hero is a master with their weapon. */
const master = (e: Encounter, a: Combatant): boolean => a.mainAttack - a.swing - weaponPotency(e.level) - e.level >= 6;

/**
 * An ally who prepared to help distracts the foe with an attack roll as a reaction. Returns the circumstance
 * bonus to the hero's check, which is −1 when the help gets in the way. Player Core pg. 416.
 */
export function aid(e: Encounter, a: Combatant, t: Combatant): number {
  for (const [id, ally] of e.aiding) {
    const helper = e.order.find(u => u.id === id)!;
    if (ally !== a.id || helper === a || helper.hp <= 0 || !helper.reaction || !t.hostile || !canStrike(e, helper, t)) continue;
    const kind = helper.has('Cooperative Nature') ? 4 : 0;
    if (!reacts(e, helper, 'Aid', `${a.name} is about to act against ${t.name}. +1 on a success, more on a critical success.`)) continue;
    helper.reaction = false;
    e.aiding.delete(id);
    e.history.push(`${helper.name} · Aid → ${a.name}`);
    return [-1, 0, 1, master(e, helper) ? 3 : 2][e.check(e.roll(20), helper.toHit + kind, AID_DC)];
  }
  return 0;
}

/** Whether any ally stands ready to help a hero. */
export const isAided = (e: Encounter, a: Combatant): boolean => [...e.aiding.values()].includes(a.id);

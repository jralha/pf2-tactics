import type { Build } from './character';
import { chassisFor } from './chassis';
import { curriculumFor, schoolRanks } from './schools';
import { cantripsFor, spellsFor } from './spells';

// The Wizard's arcane theses. Player Core pg. 195.

/** The choices that change a caster's slots. */
export type Preparation = Partial<Pick<Build, 'choices' | 'school' | 'blend' | 'staff' | 'feats'>>;

export const BLENDING = 'Spell Blending', ATTUNEMENT = 'Improved Familiar Attunement', NEXUS = 'Staff Nexus';
const thesisOf = (className: string, plan: Preparation): string => (className === 'Wizard' ? plan.choices?.thesis ?? BLENDING : '');
const topRank = (level: number): number => Math.trunc((level + 1) / 2);

/** Why a trade of two slots for a higher one is not possible, or null when it is. `slots` are the ones left to trade. */
function tradeProblem([from, to]: readonly [number, number], slots: Record<number, number>, taken: ReadonlySet<number>, top: number): string | null {
  if (!Number.isInteger(from) || !Number.isInteger(to) || to <= from || to > from + 2 || from < 1) return 'Two slots of one rank make one slot up to two ranks higher.';
  if (to > top) return `Rank ${to} is too high to cast.`;
  if (taken.has(to)) return 'Each blended slot has a different rank.';
  return (slots[from] ?? 0) < 2 ? `Not enough slots of rank ${from} are left to trade.` : null;
}

/** The trades of Spell Blending that are legal, and what is wrong with the others. */
export function blendsOf(className: string, level: number, subclass: string, plan: Preparation): { kept: [number, number][]; errors: string[] } {
  const kept: [number, number][] = [], errors: string[] = [], top = topRank(level);
  if (thesisOf(className, plan) !== BLENDING) return { kept, errors: plan.blend?.length ? ['Only Spell Blending trades slots.'] : errors };
  const slots = { ...chassisFor(className, level, subclass).spellSlots }, taken = new Set<number>();
  for (const trade of plan.blend ?? (top >= 3 ? [[top - 2, top] as [number, number]] : [])) {
    const problem = tradeProblem(trade, slots, taken, top);
    if (problem) { errors.push(problem); continue; }
    slots[trade[0]] -= 2;
    taken.add(trade[1]);
    kept.push([trade[0], trade[1]]);
  }
  return { kept, errors };
}

/** Trades that could still be added. */
export function openBlends(className: string, level: number, subclass: string, plan: Preparation): [number, number][] {
  const { kept } = blendsOf(className, level, subclass, plan), slots = { ...chassisFor(className, level, subclass).spellSlots }, top = topRank(level);
  for (const [from] of kept) slots[from] -= 2;
  const taken = new Set(kept.map(([, to]) => to)), found: [number, number][] = [];
  for (let from = top - 1; from >= 1; from--) for (const to of [from + 2, from + 1]) if (!tradeProblem([from, to], slots, taken, top)) found.push([from, to]);
  return found;
}

/** What a Staff Nexus staff holds, and the slots spent to charge it. */
export interface Staff { spell: string; cantrip: string; charge: number[] }

/** How many slots can charge the staff. */
export const staffCharges = (level: number): number => (level >= 8 ? 2 : 1);

const STAFF_CANTRIPS = ['Telekinetic Projectile', 'Phase Bolt', 'Void Warp', 'Daze'];

/** The staff of a Wizard with Staff Nexus, or null, and what is wrong with the choices for it. */
export function staffOf(className: string, level: number, plan: Preparation & Pick<Build, 'cantrips'>): { staff: Staff | null; errors: string[] } {
  const errors: string[] = [], chosen = plan.staff;
  if (thesisOf(className, plan) !== NEXUS) return { staff: null, errors: chosen ? ['Only Staff Nexus gives a staff of its own.'] : errors };
  const top = topRank(level), spells = spellsFor(className, 1).map(s => s.name), cantrips = cantripsFor(className).map(s => s.name);
  if (chosen?.spell && !spells.includes(chosen.spell)) errors.push(`The staff cannot hold '${chosen.spell}'.`);
  if (chosen?.cantrip && !cantrips.includes(chosen.cantrip)) errors.push(`The staff cannot hold the cantrip '${chosen.cantrip}'.`);
  const charge = chosen?.charge ?? [Math.max(1, top - 1), Math.max(1, top - 2)].slice(0, staffCharges(level)), legal = charge.filter(rank => Number.isInteger(rank) && rank >= 1 && rank <= top).slice(0, staffCharges(level));
  if (legal.length < charge.length) errors.push(`Up to ${staffCharges(level)} slots of a rank you can cast charge the staff.`);
  const spare = STAFF_CANTRIPS.find(name => !plan.cantrips?.includes(name)) ?? STAFF_CANTRIPS[0];
  return { staff: { spell: chosen?.spell && spells.includes(chosen.spell) ? chosen.spell : 'Force Barrage', cantrip: chosen?.cantrip && cantrips.includes(chosen.cantrip) ? chosen.cantrip : spare, charge: legal }, errors };
}

/** Slots of each rank that a caster fills freely, after what the thesis adds and takes away. */
export function ordinarySlots(className: string, level: number, subclass: string, plan: Preparation = {}): Record<number, number> {
  const slots = { ...chassisFor(className, level, subclass).spellSlots }, top = topRank(level);
  if (className !== 'Wizard') return slots;
  for (const [from, to] of blendsOf(className, level, subclass, plan).kept) { slots[from] -= 2; slots[to]++; }
  // Spell Battery, one of the familiar's abilities, takes a master who casts 4th-rank spells.
  if (thesisOf(className, plan) === ATTUNEMENT && top >= 4) slots[top - 3]++;
  for (const rank of staffOf(className, level, plan).staff?.charge ?? []) slots[rank] = Math.max(0, slots[rank] - 1);
  return slots;
}

/** Every slot of a caster, with the Wizard's extra ones for the curriculum. */
export function allSlots(className: string, level: number, subclass: string, plan: Preparation = {}): Record<number, number> {
  const slots = ordinarySlots(className, level, subclass, plan), ranks = schoolRanks(className, subclass, level);
  // Past rank 5 the game has no spells, but the slots still count.
  if (className === 'Wizard') for (const key of Object.keys(slots)) { const rank = Number(key); if (ranks.includes(rank) || (rank > 5 && rank < 10 && ranks.includes(5))) slots[rank]++; }
  return slots;
}

/** Cantrips beyond the usual five. Cantrip Connection comes with the attuned familiar, and a Bard chooses those of Cantrip Expansion freely. */
export const extraCantrips = (className: string, plan: Preparation = {}): number => (thesisOf(className, plan) === ATTUNEMENT ? 1 : className === 'Bard' && plan.feats?.includes('Cantrip Expansion') ? 2 : 0);

/** The curriculum spells chosen that are legal, and what is wrong with the others. */
export function schoolChoices(className: string, level: number, subclass: string, plan: Preparation): { kept: Record<string, string>; errors: string[] } {
  const kept: Record<string, string> = {}, errors: string[] = [], ranks = schoolRanks(className, subclass, level);
  for (const [rank, name] of Object.entries(plan.school ?? {})) {
    if (ranks.includes(Number(rank)) && curriculumFor(subclass, Number(rank)).some(s => s.name === name)) kept[rank] = name;
    else errors.push(`The ${subclass} curriculum has no '${name}' for rank ${rank}.`);
  }
  return { kept, errors };
}

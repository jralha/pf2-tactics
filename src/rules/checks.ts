/** Ordered outcomes of a Pathfinder check. */
export enum Degree { CriticalFailure, Failure, Success, CriticalSuccess }

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Compare totals, then apply the natural 1 and natural 20 shifts. AoN Rules 2286. */
export function resolveCheck(die: number, bonus: number, dc: number): Degree {
  if (die < 1 || die > 20) throw new RangeError(`d20 result out of range: ${die}`);
  const margin = die + bonus - dc;
  const degree = margin >= 10 ? 3 : margin >= 0 ? 2 : margin <= -10 ? 0 : 1;
  return clamp(degree + (die === 1 ? -1 : die === 20 ? 1 : 0), 0, 3);
}

/** Multiple attack penalty from the attacks already attempted this turn (zero or negative). */
export function attackPenalty(previous: number, agile = false, grace = false): number {
  const steps = clamp(previous, 0, 2);
  return steps === 0 ? 0 : -steps * (agile ? (grace ? 3 : 4) : 5);
}

/** Basic save damage, rounding fractions down. */
export function basicSave(damage: number, outcome: Degree): number {
  switch (outcome) {
    case Degree.CriticalFailure: return damage * 2;
    case Degree.Failure: return damage;
    case Degree.Success: return Math.trunc(damage / 2);
    default: return 0;
  }
}

/** For one modifier type, combine the highest bonus and the worst penalty. */
export function stack(...modifiers: number[]): number {
  return Math.max(0, ...modifiers) + Math.min(0, ...modifiers);
}

/** Format a modifier with its sign: +3, -2 or 0. */
export const signed = (value: number) => (value > 0 ? `+${value}` : `${value}`);

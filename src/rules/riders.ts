import { basicSave, Degree } from './checks';
import { adjust, damage } from './combat';
import type { Combatant } from './combatant';
import type { DamageKind } from './defenses';
import { afflict, type Condition, ignite, type Span } from './effects';
import type { Encounter } from './encounter';
import type { Square } from './grid';
import { settleSave } from './saves';
import type { Cast, SpellSpec, Tradition } from './spec';
import { pushAway } from './spells';

// Building blocks shared by the spell lists.

export const A: Tradition[] = ['arcane'], D: Tradition[] = ['divine'], P: Tradition[] = ['primal'];
export const AP: Tradition[] = ['arcane', 'primal'], AD: Tradition[] = ['arcane', 'divine'], DP: Tradition[] = ['divine', 'primal'];
export const ADP: Tradition[] = ['arcane', 'divine', 'primal'];

export const { CriticalSuccess, Success, Failure, CriticalFailure } = Degree;
/** Give the victim a condition by save result: [critical failure, failure, success] as value and span. */
export const byDegree = (kind: Condition, table: [number, Span][], name: string) => (c: Cast, victim: Combatant, save: Degree) => {
  const entry = table[save];
  if (entry) afflict(c.e, victim, kind, entry[0], entry[1], { source: c.caster, name });
};
export const shove = (failure: number, critical: number) => ({ e, caster }: Cast, victim: Combatant, save: Degree) => {
  if (save <= Failure) pushAway(e, caster.at, victim, save === CriticalFailure ? critical : failure);
};
export const burn = (e: Encounter, victim: Combatant, kind: DamageKind, dice: number, sides: number, flat = 0) => ignite(e, victim, { kind, dice, sides, flat });
/** Put a bonus on every target of a harmless spell. */
export const grant = (kind: Condition, value: number | ((c: Cast) => number), span: Span, name: string) => (c: Cast) => {
  for (const t of c.targets) afflict(c.e, t, kind, typeof value === 'number' ? value : value(c), span, { source: c.caster, name });
};
export const lacks = (kind: Condition) => (_e: Encounter, _a: Combatant, t: Combatant) => t.level(kind) === 0;
export const allies = (e: Encounter) => e.order.filter(u => !u.hostile && u.hp > 0);
/** Every open square within a burst that the spell can reach. */
export const burst = (e: Encounter, at: Square, feet: number): Square[] => e.board.cells().filter(c => c.feet(at) <= feet && e.board.lineOfEffect(at, c));
/** The four squares of a patch, from its near corner. */
export const patch = (e: Encounter, at: Square): Square[] => e.board.cells().filter(c => c.x >= at.x && c.x <= at.x + 1 && c.y >= at.y && c.y <= at.y + 1);
export function topple(e: Encounter, t: Combatant): void {
  if (t.hp <= 0 || t.prone) return;
  t.prone = true;
  e.history.push(`${t.name} · Prone`);
}
/** Drained costs Hit Points equal to the creature's level for each step. */
export function drain(e: Encounter, victim: Combatant, value: number, caster: Combatant, name: string): void {
  const before = victim.level('drained');
  if (value <= before) return;
  afflict(e, victim, 'drained', value, 'battle', { source: caster, name });
  damage(e, victim, Math.max(1, victim.monster?.level ?? e.level) * (value - before), false, false);
}
/** A saving throw against an area that is already on the board. */
export function resist(e: Encounter, unit: Combatant, which: 'fort' | 'reflex' | 'will', dc: number): Degree {
  return settleSave(e, unit, which, e.check(e.roll(20), unit.save(which), dc, unit, which, true));
}
/** Name the creature a lasting area is about to affect. */
export const inside = (e: Encounter, unit: Combatant, name: string) => e.history.push(`${name} · ${unit.name}`);

export const single = { area: 'Single', areaFeet: 0 } as const;
export const none = { dice: 0, sides: 0 } as const;
/** A harmless spell on one willing creature within reach, or yourself. */
export const boon = { ...single, ...none, defense: 'None', aim: 'ally', rangeFeet: 5 } as const;
export const self = { ...boon, aim: 'self', rangeFeet: 0 } as const;
export const cantrip = { cantrip: true, baseRank: 1 } as const;

/** A sustained spell attacks one foe again. */
export function repeatAttack(c: Cast, then?: SpellSpec['rider']): void {
  const { e, caster, spec, up, targets } = c;
  for (const t of targets) {
    const degree = e.check(e.roll(20), caster.spellDc - 10 + caster.level('attackStatus') - 5 * Math.min(2, e.attacks), t.ac, t);
    e.attacks++;
    if (degree < Success) continue;
    const crit = degree === CriticalSuccess;
    damage(e, t, adjust(e, t, spec.kind, e.roll(spec.sides, spec.dice + up * spec.heightenDice) * (crit ? 2 : 1)), false, crit);
    if (t.hp > 0) then?.(c, t, degree);
  }
}

/** A sustained spell damages the creatures in its area again. */
export function strikeArea(c: Cast, kind: DamageKind, dice: number, sides: number, which: 'fort' | 'reflex' | 'will', then?: (t: Combatant, save: Degree) => void): void {
  const { e, caster, targets } = c;
  const amount = e.roll(sides, dice);
  for (const t of targets) {
    const save = resist(e, t, which, caster.spellDc);
    damage(e, t, adjust(e, t, kind, basicSave(amount, save)), false, save === CriticalFailure);
    if (t.hp > 0) then?.(t, save);
  }
}

/** Move a creature towards a square, stopping at obstacles. */
export function drag(e: Encounter, t: Combatant, to: Square, steps: number): void {
  const from = t.at, taken = new Set(e.order.filter(u => u !== t && (!u.hostile || u.hp > 0)).map(u => u.at));
  const best = [...e.board.moves(t.at, steps * 5, false, taken, new Set(), true).keys()].sort((p, q) => p.feet(to) - q.feet(to) || p.feet(from) - q.feet(from))[0];
  if (!best || best === from || best.feet(to) >= from.feet(to)) return;
  t.at = best;
  e.history.push(`${t.name} · Pulled ${from.feet(best)} ft`);
}

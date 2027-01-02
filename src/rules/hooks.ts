import { animist } from './animist';
import { bard } from './bard';
import type { Degree } from './checks';
import { champion } from './champion';
import { clericFocusPoints } from './cleric';
import type { Combatant } from './combatant';
import { commander } from './commander';
import type { DamageKind } from './defenses';
import { domains } from './domainSpells';
import type { Encounter } from './encounter';
import { fighterBeforeEnemy } from './fighter';
import type { Weapon } from './gear';
import type { Square } from './grid';
import { magusBeforeEnemyMove, magusBeforeEnemyRanged, magusFocusPoints } from './magus';
import type { Maneuver } from './maneuvers';
import { methodology } from './methodologies';
import { monk } from './monk';
import { ranger } from './ranger';
import { school } from './schools';
import type { Skill } from './skills';
import type { SpellSpec } from './spec';
import type { FreeSpell } from './spells';
import type { EnemyAttack, Option } from './types';
import { wizardFocusPoints } from './wizard';

/** How an attack is made, as class rules see it. */
export interface Blow {
  /** A weapon or unarmed Strike, not a spell. */
  weapon: boolean; ranged: boolean; profile: EnemyAttack | null;
  /** Made on the attacker's own turn, not as a reaction. */
  own: boolean;
  /** A reaction to the target's movement. */
  moving?: boolean;
  /** The target is off-guard. Only known once the attack has been rolled. */
  offGuard?: boolean; crit?: boolean;
}

/** What a foe is about to do when a hero may react. */
export type Cause = 'move' | 'ranged' | 'cast' | 'handle';
/** What a saving throw is against, where a class cares. */
export interface Against { spell?: boolean; fear?: boolean; poison?: boolean }

/**
 * Where a class's own rules plug into a battle. Every hook runs for every class and creature, so each one
 * first checks whether it applies. Numbers from several classes add up unless noted.
 */
export interface ClassRules {
  /** Once, before the first turn. */
  setup?(e: Encounter): void;
  /** The active hero's own actions. Free ones are also offered when no actions are left. */
  options?(e: Encounter, a: Combatant): Iterable<Option>;
  /** Resolve one of those actions. Returns false for anything else. */
  act?(e: Encounter, name: string, at: Square): boolean;
  /** Focus spells and innate spells a hero knows. */
  spells?(e: Encounter, unit: Combatant): FreeSpell[];
  /** The hero's Focus Points, or null for other classes. */
  focus?(e: Encounter, unit: Combatant): Pool | null;
  turnStart?(e: Encounter, unit: Combatant): void;
  /** Also runs for the last turn before a battle ends. */
  turnEnd?(e: Encounter, unit: Combatant): void;
  /** A foe is about to act within reach of a reaction. Returns true when that action is lost. */
  beforeEnemy?(e: Encounter, foe: Combatant, cause: Cause): boolean;
  /** After any creature moves by itself. A Step does not trigger reactions. */
  moved?(e: Encounter, unit: Combatant, from: Square, step: boolean): void;
  /** Change to Speed. */
  speed?(e: Encounter, unit: Combatant): number;
  /** Whether difficult terrain does not slow a creature, everywhere or only in some squares. */
  surefooted?(e: Encounter, unit: Combatant): Footing;
  /** Circumstance bonus to an Athletics maneuver or a Feint. */
  maneuver?(e: Encounter, a: Combatant, kind: Maneuver | 'Feint'): number;
  /** Circumstance bonus to a save. It can spend a reaction, so ask once. */
  saveGuard?(e: Encounter, unit: Combatant, which: 'fort' | 'reflex'): number;
  /** Circumstance bonus to the DC to Trip a creature. */
  braced?(e: Encounter, unit: Combatant): number;
  /** Circumstance bonus to an attack roll. The best one counts, together with those of other rules. */
  attackBonus?(e: Encounter, a: Combatant, t: Combatant, blow: Blow): number;
  /** The multiple attack penalty as a negative number, or null for the usual one. The mildest counts. */
  attackPenalty?(e: Encounter, a: Combatant, t: Combatant, agile: boolean, attacks: number): number | null;
  /** Whether an attacker shoots into the second range increment without a penalty. */
  steady?(e: Encounter, a: Combatant, t: Combatant): boolean;
  /** Whether an attacker sees through what conceals a creature. */
  sees?(e: Encounter, a: Combatant, t: Combatant): boolean;
  /** Circumstance bonus to a skill check against a creature, or to Recall Knowledge about it. The best one counts. */
  skillBonus?(e: Encounter, a: Combatant, t: Combatant, use: Skill | 'Recall Knowledge'): number;
  /** Whether a Recall Knowledge check rolls twice and keeps the better result. */
  lucky?(e: Encounter, a: Combatant): boolean;
  /** After a Recall Knowledge check. */
  recalled?(e: Encounter, a: Combatant, t: Combatant, degree: Degree): void;
  /** Circumstance bonus to AC against this attack. The best one counts. */
  defend?(e: Encounter, a: Combatant, t: Combatant, blow: Blow): number;
  /** Status bonus to AC against this attack. The best one counts, together with those of other rules. */
  guard?(e: Encounter, a: Combatant, t: Combatant, blow: Blow): number;
  /** Whether a creature is off-guard to this attacker for a reason of the class's own. */
  opening?(e: Encounter, a: Combatant, t: Combatant, melee: boolean): boolean;
  /** Sides of a Strike's damage dice. */
  dieSides?(e: Encounter, a: Combatant, blow: Blow, sides: number): number;
  /** Change the result of an attack roll before it counts. Runs once for every attack, hit or miss. */
  rolled?(e: Encounter, a: Combatant, t: Combatant, blow: Blow, degree: Degree): Degree;
  /** Extra Strike damage, doubled on a critical hit. */
  damage?(e: Encounter, a: Combatant, t: Combatant, blow: Blow): number;
  /** Whether an attacker gets a weapon's critical specialization effect. */
  specializes?(e: Encounter, a: Combatant, t: Combatant, w: Weapon): boolean;
  /** After every attack roll, hit or miss, once its damage is dealt. */
  attacked?(e: Encounter, a: Combatant, t: Combatant, blow: Blow, degree: Degree, dealt: number): void;
  /** Reduce damage on its way to a target. Returns what is left. */
  mitigate?(e: Encounter, target: Combatant, amount: number, physical: boolean): number;
  /** After a target has taken damage. */
  harmed?(e: Encounter, target: Combatant, amount: number): void;
  /** After damage to a target has been worked out, even if none got through. */
  settled?(e: Encounter, target: Combatant): void;
  /** Bonus to a saving throw against a spell, fear or poison. */
  saveBonus?(e: Encounter, unit: Combatant, against: Against): number;
  /** Improve the result of a save against poison. */
  saved?(e: Encounter, unit: Combatant, against: Against, degree: Degree): Degree;
  /** After a creature's save against a spell, by whoever cast it. */
  resisted?(e: Encounter, victim: Combatant, spec: SpellSpec, save: Degree): void;
  /** Bonus to the flat check that ends persistent damage. */
  quench?(e: Encounter, unit: Combatant, kind: DamageKind): number;
}

export interface Pool { focus: number; maxFocus: number }
/** Where a creature ignores difficult terrain: everywhere, nowhere, or in some squares. */
export type Footing = boolean | ((at: Square) => boolean);

/** Read when called, because these files import each other. */
const rules = (): ClassRules[] => [champion, monk, ranger, school, methodology, animist, commander, bard, domains];

export const onSetup = (e: Encounter): void => { for (const r of rules()) r.setup?.(e); };
export function* classOptions(e: Encounter, a: Combatant): Generator<Option> { for (const r of rules()) if (r.options) yield* r.options(e, a); }
export const classAct = (e: Encounter, name: string, at: Square): boolean => rules().some(r => r.act?.(e, name, at));
export const classSpells = (e: Encounter, unit: Combatant): FreeSpell[] => rules().flatMap(r => r.spells?.(e, unit) ?? []);
export const onTurnStart = (e: Encounter, unit: Combatant): void => { for (const r of rules()) r.turnStart?.(e, unit); };
export const onTurnEnd = (e: Encounter, unit: Combatant): void => { for (const r of rules()) r.turnEnd?.(e, unit); };
export const onMoved = (e: Encounter, unit: Combatant, from: Square, step: boolean): void => { for (const r of rules()) r.moved?.(e, unit, from, step); };
export const speedChange = (e: Encounter, unit: Combatant): number => rules().reduce((sum, r) => sum + (r.speed?.(e, unit) ?? 0), 0);
/** Where a creature ignores difficult terrain, with `usual` worked out by other rules. */
export function surefooted(e: Encounter, unit: Combatant, usual: Footing): Footing {
  const all = [usual, ...rules().map(r => r.surefooted?.(e, unit) ?? false)].filter(f => f !== false);
  return all.length === 0 ? false : all.includes(true) || (at => all.some(f => f === true || f(at)));
}
export const steadied = (e: Encounter, a: Combatant, t: Combatant): boolean => rules().some(r => r.steady?.(e, a, t));
export const seesClearly = (e: Encounter, a: Combatant, t: Combatant): boolean => rules().some(r => r.sees?.(e, a, t));
export const skillBonus = (e: Encounter, a: Combatant, t: Combatant, use: Skill | 'Recall Knowledge'): number => Math.max(0, ...rules().map(r => r.skillBonus?.(e, a, t, use) ?? 0));
export const isLucky = (e: Encounter, a: Combatant): boolean => rules().some(r => r.lucky?.(e, a));
export const onRecalled = (e: Encounter, a: Combatant, t: Combatant, degree: Degree): void => { for (const r of rules()) r.recalled?.(e, a, t, degree); };
export const maneuverBonus = (e: Encounter, a: Combatant, kind: Maneuver | 'Feint'): number => Math.max(0, ...rules().map(r => r.maneuver?.(e, a, kind) ?? 0));
export const saveGuard = (e: Encounter, unit: Combatant, which: 'fort' | 'reflex'): number => Math.max(0, ...rules().map(r => r.saveGuard?.(e, unit, which) ?? 0));
export const braced = (e: Encounter, unit: Combatant): number => Math.max(0, ...rules().map(r => r.braced?.(e, unit) ?? 0));
export const attackBonus = (e: Encounter, a: Combatant, t: Combatant, blow: Blow): number => Math.max(0, ...rules().map(r => r.attackBonus?.(e, a, t, blow) ?? 0));
export const defended = (e: Encounter, a: Combatant, t: Combatant, blow: Blow): number => Math.max(0, ...rules().map(r => r.defend?.(e, a, t, blow) ?? 0));
export const guarded = (e: Encounter, a: Combatant, t: Combatant, blow: Blow): number => Math.max(0, ...rules().map(r => r.guard?.(e, a, t, blow) ?? 0));
export const hasClassOpening = (e: Encounter, a: Combatant, t: Combatant, melee: boolean): boolean => rules().some(r => r.opening?.(e, a, t, melee));
export const classSides = (e: Encounter, a: Combatant, blow: Blow, sides: number): number => rules().reduce((n, r) => r.dieSides?.(e, a, blow, n) ?? n, sides);
export const settledAttack = (e: Encounter, a: Combatant, t: Combatant, blow: Blow, degree: Degree): Degree => rules().reduce((d, r) => r.rolled?.(e, a, t, blow, d) ?? d, degree);
export const classDamage = (e: Encounter, a: Combatant, t: Combatant, blow: Blow): number => rules().reduce((sum, r) => sum + (r.damage?.(e, a, t, blow) ?? 0), 0);
export const classSpecializes = (e: Encounter, a: Combatant, t: Combatant, w: Weapon): boolean => rules().some(r => r.specializes?.(e, a, t, w));
export const onAttacked = (e: Encounter, a: Combatant, t: Combatant, blow: Blow, degree: Degree, dealt: number): void => { for (const r of rules()) r.attacked?.(e, a, t, blow, degree, dealt); };
export const classMitigate = (e: Encounter, target: Combatant, amount: number, physical: boolean): number => rules().reduce((n, r) => (n > 0 && r.mitigate ? Math.max(0, r.mitigate(e, target, n, physical)) : n), amount);
export const onHarmed = (e: Encounter, target: Combatant, amount: number): void => { for (const r of rules()) r.harmed?.(e, target, amount); };
export const onSettled = (e: Encounter, target: Combatant): void => { for (const r of rules()) r.settled?.(e, target); };
export const saveBonus = (e: Encounter, unit: Combatant, against: Against): number => rules().reduce((sum, r) => sum + (r.saveBonus?.(e, unit, against) ?? 0), 0);
export const classSaved = (e: Encounter, unit: Combatant, against: Against, degree: Degree): Degree => rules().reduce((d, r) => r.saved?.(e, unit, against, d) ?? d, degree);
export const onResisted = (e: Encounter, victim: Combatant, spec: SpellSpec, save: Degree): void => { for (const r of rules()) r.resisted?.(e, victim, spec, save); };
export const quenchBonus = (e: Encounter, unit: Combatant, kind: DamageKind): number => rules().reduce((sum, r) => sum + (r.quench?.(e, unit, kind) ?? 0), 0);

/** The mildest multiple attack penalty a class allows, or the usual one. */
export function classPenalty(e: Encounter, a: Combatant, t: Combatant, agile: boolean, usual: number, attacks = e.attacks): number {
  return usual === 0 ? 0 : Math.max(usual, ...rules().map(r => r.attackPenalty?.(e, a, t, agile, attacks) ?? -Infinity));
}

/** Let heroes react before a foe acts. Returns true when its action is lost. */
export function beforeEnemy(e: Encounter, foe: Combatant, cause: Cause): boolean {
  if (cause === 'move' && magusBeforeEnemyMove(e, foe)) return true;
  if (cause === 'ranged' && magusBeforeEnemyRanged(e, foe)) return true;
  if (fighterBeforeEnemy(e, foe, cause)) return true;
  return rules().some(r => foe.hp > 0 && r.beforeEnemy?.(e, foe, cause));
}

/** A hero's Focus Points, whatever their class. */
export function focusPool(e: Encounter, unit: Combatant): Pool | null {
  switch (unit.hostile ? '' : unit.name) {
    case 'Cleric': clericFocusPoints(e); return e.cleric;
    case 'Magus': magusFocusPoints(e); return e.magus;
    case 'Wizard': wizardFocusPoints(e); return e.wizard;
    case 'Druid': return e.druid;
  }
  for (const r of rules()) { const pool = r.focus?.(e, unit); if (pool) return pool; }
  return null;
}

/** Whoever is dealing the damage a creature takes now: the attacker behind a Strike, or else whoever is acting. */
export function culprit(e: Encounter, target: Combatant): Combatant | null {
  const by = e.kineticist.blow ? e.order.find(u => u.id === e.kineticist.blow!.by) ?? null : e.active;
  return by && by.hostile !== target.hostile ? by : null;
}

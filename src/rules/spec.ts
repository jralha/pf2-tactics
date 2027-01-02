import type { Combatant } from './combatant';
import type { Degree } from './checks';
import type { DamageKind } from './defenses';
import type { Encounter } from './encounter';
import type { Square } from './grid';

/** `None` spells need no roll: they buff, heal or change the ground. */
export type SpellDefense = 'AutoHit' | 'SpellAttack' | 'Reflex' | 'Fortitude' | 'Will' | 'ReflexOrWill' | 'None';
/** A `Patch` is a block of four squares. A `Wall` is a straight line across the caster's view. */
export type SpellArea = 'Single' | 'TwoTargets' | 'Burst' | 'Cone' | 'Line' | 'Emanation' | 'Patch' | 'Wall';
/** Who a spell without an area can be aimed at. A `space` spell moves its caster to an open square. */
export type SpellAim = 'foe' | 'ally' | 'self' | 'space';
export type Tradition = 'arcane' | 'divine' | 'primal' | 'occult';

/** One casting of a spell, as its special effects see it. */
export interface Cast {
  e: Encounter; caster: Combatant; spec: SpellSpec; rank: number;
  /** Heightening steps above the base rank. */
  up: number;
  /** Actions spent. */
  cost: number;
  at: Square; targets: Combatant[];
  /** Damage dealt so far. */
  dealt: number;
}

/** One spell. "Heighten" values apply per step above the base rank. */
export interface SpellSpec {
  readonly name: string;
  readonly baseRank: number;
  readonly rangeFeet: number;
  readonly area: SpellArea;
  readonly areaFeet: number;
  readonly defense: SpellDefense;
  readonly dice: number;
  readonly sides: number;
  readonly heightenDice: number;
  readonly extraDice: number;
  readonly extraSides: number;
  readonly extraHeightenDice: number;
  /** Cast with one to three actions. */
  readonly variableActions: boolean;
  /** Critical failures take double damage. */
  readonly basicSaveDoubleCrit: boolean;
  readonly persistentFireDice: number;
  readonly persistentFireHeightenDice: number;
  readonly frightenedSuccess: number;
  readonly frightenedFailure: number;
  readonly frightenedCritFailure: number;
  /** Uses the caster's weapon damage die. */
  readonly useWeaponDie: boolean;
  readonly chromaticRay: boolean;
  readonly knockback: boolean;
  readonly exposeOnCritFail: boolean;

  readonly traditions: readonly Tradition[];
  readonly kind: DamageKind;
  /** Damage type of the extra dice, when it differs. */
  readonly extraKind: DamageKind | null;
  readonly actions: 1 | 2 | 3;
  readonly aim: SpellAim;
  /** Ranks per heightening step. */
  readonly step: number;
  /** Flat damage on top of the dice. */
  readonly flat: number;
  /** Creatures of a level above twice the spell's rank improve their save by one degree. */
  readonly incapacitation: boolean;
  /** Spares allies in the area. */
  readonly selective: boolean;
  readonly traits: readonly string[];
  /** What players read. Older spells describe themselves from their numbers. */
  readonly text: string;
  readonly cantrip: boolean;
  /** An order spell cast with a Focus Point. */
  readonly focus: boolean;
  /** Runs for each creature after its save or the attack roll. */
  readonly rider: ((c: Cast, victim: Combatant, degree: Degree) => void) | null;
  /** Runs once, after every creature is resolved. */
  readonly after: ((c: Cast) => void) | null;
  /** Replaces the usual resolution of a `None` spell. */
  readonly effect: ((c: Cast) => void) | null;
  /** What Sustaining does. The spell lasts up to a minute while Sustained every turn. */
  readonly sustain: ((c: Cast) => void) | null;
  /** Sustaining picks a new target rather than repeating on its own. */
  readonly sustainAims: boolean;
  /** How far from its last spot a Sustained spell can be aimed, or 0 for its full range. */
  readonly sustainFeet: number;
  /** Sustaining moves the spell, so the next aim is measured from its new spot. */
  readonly roams: boolean;
  /** Keeps going on turns when it is not Sustained. */
  readonly lingers: boolean;
  /** How often it can be Sustained before it ends, or 0 for no limit. */
  readonly uses: number;
  /** Turns the spell can last, counting the one it is cast on. */
  readonly turns: number;
  /** What changes with the actions spent. */
  readonly byCost: Readonly<Partial<Record<1 | 2 | 3, Partial<SpellSpec>>>> | null;
  /** What changes with the rank of the slot. */
  readonly byRank: ((rank: number) => Partial<SpellSpec>) | null;
  /** The most creatures it affects, nearest first, or 0 for no limit. */
  readonly most: number;
  /** Must be aimed at an empty square. A wall also stops at creatures. */
  readonly clear: boolean;
  /** Circumstance bonus to AC that a spell attack ignores. */
  readonly pierce: number;
  /** The save whose DC a spell attack is rolled against, instead of AC. */
  readonly against: 'fort' | 'reflex' | 'will' | null;
  /** Changes one creature's save against the spell. */
  readonly saveMod: ((e: Encounter, victim: Combatant) => number) | null;
  /** Where a `space` spell can take its caster. */
  readonly spaces: ((e: Encounter, caster: Combatant) => Square[]) | null;
  /** Whether a target is worth offering. */
  readonly fits: ((e: Encounter, caster: Combatant, target: Combatant) => boolean) | null;
  /** Finds the squares to aim at, instead of the usual rules. Such a spell can be aimed at empty ground. */
  readonly aims: ((e: Encounter, caster: Combatant, spec: SpellSpec) => Square[]) | null;
  /** Finds the squares inside an area with an unusual shape. */
  readonly squares: ((e: Encounter, caster: Combatant, spec: SpellSpec, at: Square) => Square[]) | null;
  /** Finds the creatures affected, instead of the usual rules. */
  readonly gather: ((e: Encounter, caster: Combatant, spec: SpellSpec, at: Square) => Combatant[]) | null;
}

type RequiredSpell = 'name' | 'baseRank' | 'rangeFeet' | 'area' | 'areaFeet' | 'defense' | 'dice' | 'sides';

/** Fill in the defaults of a spell definition. */
export const spell = (spec: Pick<SpellSpec, RequiredSpell> & Partial<SpellSpec>): SpellSpec => Object.freeze({
  heightenDice: 0, extraDice: 0, extraSides: 0, extraHeightenDice: 0, variableActions: false, basicSaveDoubleCrit: true,
  persistentFireDice: 0, persistentFireHeightenDice: 0, frightenedSuccess: 0, frightenedFailure: 0, frightenedCritFailure: 0,
  useWeaponDie: false, chromaticRay: false, knockback: false, exposeOnCritFail: false,
  traditions: [], kind: 'Other', extraKind: null, actions: 2, aim: 'foe', step: 1, flat: 0, incapacitation: false, selective: false,
  traits: [], text: '', cantrip: false, focus: false, rider: null, after: null, effect: null, sustain: null, sustainAims: false, sustainFeet: 0, byCost: null, fits: null,
  roams: false, lingers: false, uses: 0, turns: 10, byRank: null, most: 0, clear: false, pierce: 0, against: null, saveMod: null, spaces: null, aims: null, squares: null, gather: null, ...spec,
});

// Parts shared by the spell lists. They are here because this file loads before all of those.

export const A: Tradition[] = ['arcane'], D: Tradition[] = ['divine'], P: Tradition[] = ['primal'];
export const AP: Tradition[] = ['arcane', 'primal'], AD: Tradition[] = ['arcane', 'divine'], DP: Tradition[] = ['divine', 'primal'];
export const ADP: Tradition[] = ['arcane', 'divine', 'primal'], O: Tradition[] = ['occult'];
export const AO: Tradition[] = ['arcane', 'occult'], DO: Tradition[] = ['divine', 'occult'], PO: Tradition[] = ['primal', 'occult'];
export const APO: Tradition[] = ['arcane', 'primal', 'occult'], ADO: Tradition[] = ['arcane', 'divine', 'occult'], DPO: Tradition[] = ['divine', 'primal', 'occult'];
export const ALL: Tradition[] = ['arcane', 'divine', 'primal', 'occult'];

export const single = { area: 'Single', areaFeet: 0 } as const;
export const none = { dice: 0, sides: 0 } as const;
/** A harmless spell on one willing creature within reach, or yourself. */
export const boon = { ...single, ...none, defense: 'None', aim: 'ally', rangeFeet: 5 } as const;
export const self = { ...boon, aim: 'self', rangeFeet: 0 } as const;
export const cantrip = { cantrip: true, baseRank: 1 } as const;

/** Action counts a spell can be cast with. */
export const costsOf = (spec: SpellSpec): number[] => (spec.byCost ? Object.keys(spec.byCost).map(Number) : spec.variableActions ? [1, 2, 3] : [spec.actions]);

/** A spell as cast with this many actions from a slot of this rank. */
export const atCost = (spec: SpellSpec, cost: number, rank: number): SpellSpec =>
  (spec.byCost || spec.byRank ? { ...spec, ...spec.byCost?.[cost as 1 | 2 | 3], ...spec.byRank?.(rank) } : spec);

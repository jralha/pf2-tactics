import type { Weapon } from './gear';
import type { Square } from './grid';

/** One entry in the current turn's action palette. */
export interface Option {
  name: string; cost: number; targets: Square[];
  /** The same action with the main weapon, when this one uses the weapon in the other hand. */
  base?: string;
}

/** A reaction removed an action's target or path before it could resolve. */
export class ActionLost extends Error {}

export const CLASS_NAMES = ['Guardian', 'Investigator', 'Cleric', 'Magus', 'Wizard', 'Fighter', 'Rogue', 'Druid', 'Kineticist', 'Champion', 'Monk', 'Ranger', 'Animist', 'Commander', 'Bard'] as const;
export type ClassName = (typeof CLASS_NAMES)[number];

/** Heroes in a battle, at most one of each class. */
export const PARTY_SIZE = 5;
export const DEFAULT_PARTY: readonly ClassName[] = ['Guardian', 'Investigator', 'Cleric', 'Magus', 'Wizard'];

export type FeatActionCost = 'Passive' | 'Free' | 'Reaction' | 'OneAction' | 'TwoActions' | 'ThreeActions';
export type FeatEffectKind =
  'PassiveModifier' | 'ActionGrant' | 'ReactionGrant' | 'Spellshape' | 'Stance' | 'FocusSpell' | 'TriggerModifier';

/** One Strike in a creature's stat block. */
export interface EnemyAttack {
  name: string; attackBonus: number; dice: number; sides: number; bonus: number; damageType: string;
  /** Melee reach in feet, or 0 for a ranged attack. */
  reach: number;
  /** Range increment in feet, or 0 for a melee attack. */
  rangeIncrement: number;
  isAgile: boolean; actionCost: number;
  /** On-hit rider or extra damage, such as "Knockdown" or "plus 2d6 fire". */
  effect: string | null;
  /** The hero's weapon behind the Strike, if it is one. */
  weapon?: Weapon;
}

/** One special ability in a creature's stat block. */
export interface EnemyAbility {
  name: string; kind: string; description: string;
  dice: number; sides: number; bonus: number; damageType: string | null;
  areaFeet: number; saveDc: number; saveType: string | null;
}

/** A creature from the bestiary. */
export interface Enemy {
  name: string; speciesName: string; level: number; maxHp: number; ac: number;
  fort: number; reflex: number; will: number; attack: number; perception: number; speed: number;
  /** Fly Speed, for creatures that have one. */
  fly?: number;
  dice: number; sides: number; bonus: number; reach: number;
  attackName: string; damageType: string; sourceUrl: string;
  attacks: EnemyAttack[]; abilities: EnemyAbility[];
  /** Athletics modifier, for creatures that Trip. */
  athletics?: number;
}

/** The enemies for one party level. */
export interface EncounterRoster {
  partyLevel: number; title: string; difficulty: string; totalXp: number; enemies: Enemy[];
}

import type { FeatLoadout } from './feats';
import type { Square } from './grid';
import type { Enemy, EnemyAbility } from './types';

/** The fixed statistics a combatant enters battle with. */
export interface CombatantStats {
  id: number; name: string; hostile: boolean; at: Square; maxHp: number; initiative: number;
  baseAc: number; fort: number; reflex: number; will: number; attack: number; speed: number;
  dice: number; sides: number; bonus: number; reach?: number; rangeIncrement?: number;
  dc?: number; int?: number; dex?: number; cha?: number;
  shieldMax?: number; hardness?: number; font?: number;
  build?: FeatLoadout; monster?: Enemy;
}

/** One hero or creature. Conditions last for the encounter. */
export class Combatant {
  readonly id: number;
  /** Class or creature name. */
  readonly name: string;
  readonly hostile: boolean;
  /** Validated feat choices, for heroes. */
  readonly build?: FeatLoadout;
  /** Stat block, for creatures. */
  readonly monster?: Enemy;
  readonly maxHp: number;
  readonly initiative: number;
  readonly shieldMax: number;
  readonly hardness: number;
  readonly baseAc: number;
  readonly fort: number;
  readonly reflex: number;
  readonly will: number;
  readonly attack: number;
  readonly speed: number;
  readonly dice: number;
  readonly sides: number;
  readonly bonus: number;
  readonly reach: number;
  /** Range increment of a hero's weapon, or 0 for a melee weapon. */
  readonly rangeIncrement: number;
  /** Spell or class DC. */
  readonly dc: number;
  readonly int: number;
  readonly dex: number;
  readonly cha: number;

  at: Square;
  hp: number;
  /** Circumstance bonus to AC from a raised shield. */
  shield = 0;
  shieldHp: number;
  frightened = 0;
  dying = 0;
  wounded = 0;
  prone = false;
  /** Where the combatant took cover. Moving ends the benefit. */
  coverSquare: Square | null = null;
  /** Remaining spell slots by rank. Index 0 is unused. */
  slots: number[] = new Array(11).fill(0);
  /** Remaining divine font uses. */
  font: number;
  /** Spellstrike is ready. */
  charged = true;
  /** In Arcane Cascade. */
  cascade = false;
  /** Off-guard. */
  exposed = false;
  reaction = true;
  taunted = false;
  /** Persistent fire damage. */
  fireDice = 0;
  fireSides = 0;
  battleCry = 0;
  nextBreath = 0;
  screeched = false;
  heroic = false;
  raisedSymbol = false;
  quickenedUsed = false;
  dazed = false;
  castDaze = false;
  blinded = false;
  /** Rounds of dazzled left. */
  dazzled = 0;
  readonly demoralizedBy = new Set<number>();

  constructor(stats: CombatantStats) {
    this.id = stats.id;
    this.name = stats.name;
    this.hostile = stats.hostile;
    this.at = stats.at;
    this.build = stats.build;
    this.monster = stats.monster;
    this.maxHp = this.hp = stats.maxHp;
    this.initiative = stats.initiative;
    this.baseAc = stats.baseAc;
    this.fort = stats.fort;
    this.reflex = stats.reflex;
    this.will = stats.will;
    this.attack = stats.attack;
    this.speed = stats.speed;
    this.dice = stats.dice;
    this.sides = stats.sides;
    this.bonus = stats.bonus;
    this.reach = stats.reach ?? 5;
    this.rangeIncrement = stats.rangeIncrement ?? 0;
    this.dc = stats.dc ?? 0;
    this.int = stats.int ?? 0;
    this.dex = stats.dex ?? 0;
    this.cha = stats.cha ?? 0;
    this.shieldMax = this.shieldHp = stats.shieldMax ?? 0;
    this.hardness = stats.hardness ?? 0;
    this.font = stats.font ?? 0;
  }

  /** Armor Class with current modifiers. */
  get ac(): number {
    return this.baseAc + this.shield - this.frightened - (this.exposed || this.prone ? 2 : 0);
  }

  /** Attack modifier before the multiple attack penalty. */
  get toHit(): number {
    return this.attack - this.frightened - (this.prone ? 2 : 0) + (this.heroic ? 1 : 0);
  }

  get takingCover(): boolean { return this.coverSquare === this.at; }

  /** A hero's subclass, or an empty string. */
  get subclass(): string { return this.build?.subclass ?? ''; }

  /** Whether this build includes a feat. */
  has(feat: string): boolean {
    return this.build?.selectedFeats.some(f => f.name === feat) ?? false;
  }

  /** A special ability from the stat block, if the creature has it. */
  ability(name: string): EnemyAbility | undefined {
    return this.monster?.abilities.find(a => a.name === name);
  }
}

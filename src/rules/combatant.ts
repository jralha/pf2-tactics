import type { Condition, Effect, Persistent } from './effects';
import type { FeatLoadout } from './feats';
import type { Square } from './grid';
import type { Weapon } from './subclasses';
import type { Enemy, EnemyAbility, EnemyAttack } from './types';

/** A battle form from a polymorph spell. It replaces the hero's own Armor Class, Speed and Strikes. */
export interface BattleForm { readonly name: string; readonly ac: number; readonly speed: number; readonly flying: boolean; readonly strikes: readonly EnemyAttack[];
  /** Status bonus to attack rolls for using the hero's own attack modifier. */
  readonly status: number }

/** The fixed statistics a combatant enters battle with. */
export interface CombatantStats {
  id: number; name: string; hostile: boolean; at: Square; maxHp: number; initiative: number;
  baseAc: number; fort: number; reflex: number; will: number; attack: number; speed: number;
  dice: number; sides: number; bonus: number; reach?: number; rangeIncrement?: number;
  dc?: number; str?: number; dex?: number; con?: number; int?: number; wis?: number; cha?: number;
  /** Class DC, for heroes. */
  classDc?: number;
  shieldMax?: number; hardness?: number; font?: number;
  /** A hero's weapon, and the one in the other hand. */
  weapon?: Weapon; offhand?: Weapon | null;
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
  readonly fort: number;
  readonly reflex: number;
  readonly will: number;
  /** Spell or class DC. */
  readonly dc: number;
  readonly classDc: number;
  readonly str: number;
  readonly con: number;
  readonly wis: number;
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
  /** Off-guard from a source without a timer of its own. */
  private open = false;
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
  /** Let go of its two-handed weapon with one hand, so it can't Strike with it. */
  gripLost = false;
  blinded = false;
  /** Rounds of dazzled left. */
  dazzled = 0;
  /** Timed conditions and bonuses. */
  effects: Effect[] = [];
  /** Persistent damage other than fire. */
  persistent: Persistent[] = [];
  /** Temporary Hit Points from spells and shared feats. */
  tempHp = 0;
  form: BattleForm | null = null;
  /** Spells the player prepared, by rank, and extra cantrips. */
  chosenSpells: Readonly<Record<string, string[]>> = {};
  chosenCantrips: readonly string[] | null = null;
  readonly demoralizedBy = new Set<number>();

  private readonly own: Readonly<CombatantStats>;

  constructor(stats: CombatantStats) {
    this.own = Object.freeze({ ...stats });
    this.id = stats.id;
    this.name = stats.name;
    this.hostile = stats.hostile;
    this.at = stats.at;
    this.build = stats.build;
    this.monster = stats.monster;
    this.maxHp = this.hp = stats.maxHp;
    this.initiative = stats.initiative;
    this.fort = stats.fort;
    this.reflex = stats.reflex;
    this.will = stats.will;
    this.dc = stats.dc ?? 0;
    this.classDc = stats.classDc ?? 0;
    this.str = stats.str ?? 0;
    this.con = stats.con ?? 0;
    this.wis = stats.wis ?? 0;
    this.int = stats.int ?? 0;
    this.dex = stats.dex ?? 0;
    this.cha = stats.cha ?? 0;
    this.shieldMax = this.shieldHp = stats.shieldMax ?? 0;
    this.hardness = stats.hardness ?? 0;
    this.font = stats.font ?? 0;
  }

  // Statistics a battle form replaces.
  get baseAc(): number { return this.form?.ac ?? this.own.baseAc; }
  get speed(): number { return this.form?.speed ?? this.own.speed; }
  /** Weapon attack modifier. */
  get attack(): number { return this.form?.strikes[0].attackBonus ?? this.own.attack + (this.level('runic') > 1 ? 1 : 0); }
  get dice(): number { return this.form?.strikes[0].dice ?? (this.level('runic') > 0 ? Math.max(2, this.own.dice) : this.own.dice); }
  get sides(): number { return this.form?.strikes[0].sides ?? this.own.sides; }
  /** Flat weapon damage. */
  get bonus(): number { return this.form?.strikes[0].bonus ?? this.own.bonus; }
  get reach(): number { return this.form?.strikes[0].reach ?? (this.own.reach ?? 5) + this.level('longReach'); }
  /** Range increment of a hero's weapon, or 0 for a melee weapon. */
  get rangeIncrement(): number { return this.form ? 0 : this.own.rangeIncrement ?? 0; }
  get weapon(): Weapon | null { return this.form ? null : this.own.weapon ?? null; }
  get offhand(): Weapon | null { return this.form ? null : this.own.offhand ?? null; }
  /** The main weapon has the agile trait. */
  get agile(): boolean { return this.form?.strikes[0].isAgile ?? this.own.weapon?.agile ?? false; }
  /** Holds a one-handed weapon and nothing else. */
  get freeHand(): boolean { return !this.form && this.own.weapon?.hands === 1 && !this.own.weapon.shield && !this.own.offhand; }

  /** The highest value of a timed condition or bonus, or 0. */
  level(kind: Condition): number {
    let best = 0;
    for (const x of this.effects) if (x.kind === kind && x.value > best) best = x.value;
    return best;
  }
  /** Whether one combatant caused a condition on this one. */
  from(kind: Condition, source: Combatant): boolean { return this.effects.some(x => x.kind === kind && x.source === source.id); }

  /** Off-guard to everyone, apart from being prone. */
  get exposed(): boolean { return this.open || this.effects.some(x => x.kind === 'offGuard' || x.kind === 'grabbed' || x.kind === 'paralyzed' || x.kind === 'blinded'); }
  set exposed(value: boolean) { this.open = value; }

  /** Grabbed or immobilized, so unable to use move actions. */
  get held(): boolean { return this.effects.some(x => x.kind === 'grabbed' || x.kind === 'immobilized'); }

  /** Status penalty that applies to every check and DC. */
  get shaken(): number { return Math.max(this.frightened, this.level('sickened')); }

  /** A saving throw modifier with status bonuses and penalties. */
  save(which: 'fort' | 'reflex' | 'will'): number {
    const worst = Math.max(this.shaken, this.level(which === 'fort' ? 'drained' : which === 'reflex' ? 'clumsy' : 'stupefied'));
    return this[which] + this.level('saveStatus') - worst - (which === 'reflex' ? this.level('reflexPenalty') - (this.has('Reflexive Shield') ? this.shield : 0) : 0);
  }

  /** Armor Class with current modifiers. */
  get ac(): number {
    return this.baseAc + Math.max(this.shield, this.level('acCircumstance')) + this.level('acStatus') - Math.max(this.shaken, this.level('clumsy')) -
      (this.exposed || this.prone ? 2 : 0);
  }

  /** Attack modifier before the multiple attack penalty. */
  get toHit(): number {
    const weak = this.rangeIncrement > 0 ? this.level('clumsy') : this.level('enfeebled');
    return this.attack - Math.max(this.shaken, weak, this.level('attackPenalty')) - (this.prone ? 2 : 0) + Math.max(this.heroic ? 1 : 0, this.level('attackStatus'), this.level('guided'), this.form?.status ?? 0);
  }

  /** Spell DC with penalties. */
  get spellDc(): number { return this.dc - Math.max(this.shaken, this.level('stupefied')); }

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

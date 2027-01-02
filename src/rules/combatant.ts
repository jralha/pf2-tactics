import { type Condition, type Effect, type Persistent, TIRING } from './effects';
import type { FeatLoadout } from './feats';
import type { Square } from './grid';
import { aimOf, driveOf, type Weapon } from './gear';
import type { Ranks } from './skills';
import type { Enemy, EnemyAbility, EnemyAttack } from './types';

/** A battle form from a polymorph spell. It replaces the hero's own Armor Class, Speed and Strikes. */
export interface BattleForm { readonly name: string; readonly ac: number; readonly speed: number; readonly flying: boolean; readonly strikes: readonly EnemyAttack[];
  /** Status bonus to attack rolls for using the hero's own attack modifier. */
  readonly status: number }

/** A stance that comes with its own attack or guard. */
export interface Stance { readonly name: string;
  /** The attack that takes the main weapon's place, or null to fight with what is in hand. */
  readonly weapon: Weapon | null;
  /** The only attacks it allows are its own. */
  readonly only: boolean;
  /** Change to Armor Class. */
  readonly ac: number }

/** Worn armor. `ac` counts Dexterity and `speed` is how much it slows. */
export interface Suit { name: string; ac: number; speed: number }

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
  perception?: number;
  /** Attribute modifier in the main weapon's attacks. */
  swing?: number;
  offhandAttack?: number; offhandBonus?: number;
  suit?: Suit; weaponRunes?: readonly string[]; armorRunes?: readonly string[];
  /** Class choices beside the subclass, by key. */
  choices?: Readonly<Record<string, string>>;
  /** Skill proficiency ranks and item bonuses, and the penalty from heavy armor. */
  ranks?: Ranks; skillItem?: Ranks; checkPenalty?: number;
  /** Skill, general and ancestry feats. */
  extras?: readonly string[];
  /** Has the Shield Block reaction. */
  blocks?: boolean;
  /** Holds something that is no weapon in the other hand. */
  carries?: boolean;
  /** Full plate: +3 instead of Dexterity against damage. */
  bulwark?: boolean;
}

const EXPOSING = new Set<Condition>(['offGuard', 'grabbed', 'restrained', 'paralyzed', 'blinded', 'asleep', 'confused']);
const HOLDING = new Set<Condition>(['grabbed', 'restrained', 'immobilized']);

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
  initiative: number;
  shieldMax: number;
  hardness: number;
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
  readonly perception: number;
  readonly offhandAttack: number;
  readonly offhandBonus: number;
  readonly weaponRunes: readonly string[];
  readonly armorRunes: readonly string[];
  readonly suit: Suit;
  readonly ranks: Ranks;
  readonly skillItem: Ranks;
  readonly checkPenalty: number;
  blocks: boolean;
  /** The other hand holds something that is no weapon, such as a banner on a pole. */
  carries: boolean;
  /** Extra Reflex bonus against damage from bulwark armor. */
  readonly bulwark: number;
  private readonly extras: ReadonlySet<string>;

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
  /** The stance whose attack and guard are used now. */
  stance: Stance | null = null;
  /** Spells the player prepared, by rank, and extra cantrips. */
  chosenSpells: Readonly<Record<string, string[]>> = {};
  chosenCantrips: readonly string[] | null = null;
  /** Curriculum spells the player chose, by rank. */
  chosenSchool: Readonly<Record<string, string>> = {};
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
    this.perception = stats.perception ?? stats.monster?.perception ?? 0;
    this.offhandAttack = stats.offhandAttack ?? 0;
    this.offhandBonus = stats.offhandBonus ?? 0;
    this.weaponRunes = stats.weaponRunes ?? [];
    this.armorRunes = stats.armorRunes ?? [];
    this.suit = stats.suit ?? { name: '', ac: 0, speed: 0 };
    this.ranks = stats.ranks ?? {};
    this.skillItem = stats.skillItem ?? {};
    this.checkPenalty = stats.checkPenalty ?? 0;
    this.blocks = stats.blocks ?? false;
    this.carries = stats.carries ?? false;
    this.bulwark = stats.bulwark ? Math.max(0, 3 - this.dex) : 0;
    this.extras = new Set(stats.extras);
    this.shieldMax = this.shieldHp = stats.shieldMax ?? 0;
    this.hardness = stats.hardness ?? 0;
    this.font = stats.font ?? 0;
  }

  // Statistics a battle form replaces.
  get baseAc(): number { return this.form?.ac ?? this.own.baseAc + (this.stance?.ac ?? 0); }
  get speed(): number { return this.form?.speed ?? this.own.speed; }
  /** Weapon attack modifier. */
  get attack(): number { return this.form?.strikes[0].attackBonus ?? this.mainAttack + (this.level('runic') > 1 ? 1 : 0); }
  /** Attack modifier with the main weapon before spells and forms. */
  get mainAttack(): number { return this.own.attack + this.shift; }
  /** Attribute modifier in the main weapon's attacks. */
  get swing(): number { return (this.own.swing ?? 0) + this.shift; }
  /** What a stance's attack gains or loses by using another attribute. */
  private get shift(): number { return this.stance?.weapon ? aimOf(this.stance.weapon, this) - aimOf(this.own.weapon!, this) : 0; }
  /** What the main attack is made with, unless in a battle form. */
  private get arm(): Weapon | undefined { return this.stance?.weapon ?? this.own.weapon; }
  /** The weapon in the main hand, whatever stance the hero fights in. */
  get inHand(): Weapon | null { return this.form ? null : this.own.weapon ?? null; }
  get dice(): number { return this.form?.strikes[0].dice ?? (this.level('runic') > 0 ? Math.max(2, this.own.dice) : this.own.dice); }
  get sides(): number { return this.form?.strikes[0].sides ?? this.stance?.weapon?.sides ?? this.own.sides; }
  /** Flat weapon damage. */
  get bonus(): number { return this.form?.strikes[0].bonus ?? this.own.bonus + (this.stance?.weapon ? driveOf(this.stance.weapon, this) - driveOf(this.own.weapon!, this) : 0); }
  get reach(): number { return this.form?.strikes[0].reach ?? (this.stance?.weapon?.reach ?? this.own.reach ?? 5) + this.level('longReach'); }
  /** Reach of the melee weapon in hand, or 0 with a bow. */
  get meleeReach(): number { return this.rangeIncrement > 0 ? 0 : this.reach; }
  /** Far Shot doubles every range increment. */
  get farther(): number { return this.has('Far Shot') ? 2 : 1; }
  /** Range increment of a hero's weapon, or 0 for a melee weapon. */
  get rangeIncrement(): number { return this.form ? 0 : (this.stance?.weapon?.rangeIncrement ?? this.own.rangeIncrement ?? 0) * this.farther; }
  get weapon(): Weapon | null { return this.form ? null : this.arm ?? null; }
  get offhand(): Weapon | null {
    const held = this.own.offhand ?? null;
    return this.form || this.stance?.only || (held?.group === 'shield' && this.shieldMax > 0 && this.shieldHp <= Math.trunc(this.shieldMax / 2)) ? null : held;
  }
  /** Moves through the air, over difficult terrain. */
  get flies(): boolean { return (this.form?.flying ?? false) || this.level('flying') > 0 || (this.monster?.fly ?? 0) > 0; }
  /** The main weapon has the agile trait. */
  get agile(): boolean { return this.form?.strikes[0].isAgile ?? this.arm?.agile ?? false; }
  /** Has a hand to grab with. A bow only needs both hands to shoot. */
  get handFree(): boolean { return this.freeHand || (!this.form && this.own.weapon?.group === 'bow'); }
  /** The general feats, ancestry feats and skill feats of a hero. */
  get otherFeats(): string[] { return [...this.extras]; }
  /** Holds a one-handed weapon and nothing else. */
  get freeHand(): boolean { return !this.form && this.own.weapon?.hands === 1 && !this.own.weapon.shield && !this.own.offhand && !this.carries; }

  /** The highest value of a timed condition or bonus, or 0. */
  level(kind: Condition): number {
    let best = 0;
    if (this.relieved(kind)) return best;
    for (const x of this.effects) if (x.kind === kind && x.value > best) best = x.value;
    return best;
  }
  /** Whether Tireless Worker suppresses a condition for now. */
  relieved(kind: Condition): boolean { return TIRING.includes(kind) && this.effects.some(x => x.kind === 'tireless' && TIRING[x.value - 1] === kind); }
  /** Whether one combatant caused a condition on this one. */
  from(kind: Condition, source: Combatant): boolean { return this.effects.some(x => x.kind === kind && x.source === source.id); }

  /** Off-guard to everyone, apart from being prone. */
  get exposed(): boolean { return this.open || this.effects.some(x => EXPOSING.has(x.kind)); }
  set exposed(value: boolean) { this.open = value; }

  /** Grabbed, restrained or immobilized, so unable to use move actions. */
  get held(): boolean { return this.effects.some(x => HOLDING.has(x.kind)); }
  /** What holds the combatant, hardest to Escape first. */
  get holds(): Effect[] { return this.effects.filter(x => x.dc > 0 && HOLDING.has(x.kind)).sort((x, y) => y.dc - x.dc); }

  /** The dying value that kills. */
  get deathAt(): number { return this.has('Diehard') ? 5 : 4; }
  get dead(): boolean { return this.dying >= this.deathAt; }

  /** Status penalty that applies to every check and DC. */
  get shaken(): number { return Math.max(this.frightened, this.level('sickened')); }

  /** A saving throw modifier with status bonuses and penalties. */
  save(which: 'fort' | 'reflex' | 'will'): number {
    const worst = Math.max(this.shaken, this.level('fatigued'), this.level(which === 'fort' ? 'drained' : which === 'reflex' ? 'clumsy' : 'stupefied'), which === 'will' ? this.level('willPenalty') : 0);
    return this[which] + Math.max(this.level('saveStatus'), which === 'reflex' ? this.level('reflexStatus') : 0) - worst - (which === 'reflex' ? this.level('reflexPenalty') - (this.has('Reflexive Shield') ? this.shield : 0) : 0);
  }

  /** Armor Class with current modifiers. */
  get ac(): number {
    return this.baseAc + Math.max(this.shield, this.level('acCircumstance')) + this.level('acStatus') + this.level('armor') - Math.max(this.shaken, this.level('clumsy'), this.level('acPenalty'), this.level('fatigued'), this.level('rusted')) -
      (this.exposed || this.prone ? 2 : 0);
  }

  /** Attack modifier before the multiple attack penalty. */
  get toHit(): number {
    const weak = this.rangeIncrement > 0 ? this.level('clumsy') : this.level('enfeebled');
    return this.attack - Math.max(this.shaken, weak, this.level('attackPenalty')) - (this.prone ? 2 : 0) + Math.max(this.heroic ? 1 : 0, this.level('attackStatus'), this.level('weaponStatus'), this.level('guided'), this.form?.status ?? 0);
  }

  /** Spell DC with penalties. A Kineticist uses their class DC, which rests on Constitution. */
  get spellDc(): number { return this.dc - Math.max(this.shaken, this.level(this.name === 'Kineticist' ? 'drained' : 'stupefied'), this.level('spellPenalty')); }

  get takingCover(): boolean { return this.coverSquare === this.at; }

  /** A hero's subclass, or an empty string. */
  get subclass(): string { return this.build?.subclass ?? ''; }

  /** A class choice beside the subclass, or an empty string. */
  choice(key: string): string { return this.own.choices?.[key] ?? ''; }

  /** Whether this build includes a feat. */
  has(feat: string): boolean {
    return this.extras.has(feat) || (this.build?.selectedFeats.some(f => f.name === feat) ?? false);
  }

  /** A special ability from the stat block, if the creature has it. */
  ability(name: string): EnemyAbility | undefined {
    return this.monster?.abilities.find(a => a.name === name);
  }
}

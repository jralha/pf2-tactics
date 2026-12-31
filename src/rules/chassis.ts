import type { ArmorType } from './gear';
import { type Attribute } from './skills';
import { baseSubclass, defaultSubclass } from './subclasses';


/** A class's statistics at one level, before feats. */
export interface Chassis {
  className: string;
  level: number;
  maxHp: number;
  /** Includes armor, Dexterity and the armor potency rune. */
  ac: number;
  /** Saving throws include the resilient rune. */
  fort: number;
  reflex: number;
  will: number;
  /** Weapon attack modifier. The Investigator uses Dexterity here; a stratagem swaps in Intelligence. */
  attack: number;
  /** The attack modifier without an attribute, for weapons that use another one. */
  weaponBase: number;
  /** 0 for classes without spells. */
  spellDc: number;
  spellAttack: number;
  classDc: number;
  perception: number;
  speed: number;
  str: number;
  dex: number;
  con: number;
  int: number;
  wis: number;
  cha: number;
  /** Cantrips prepared each day. */
  cantrips: number;
  /** Focus Points from level 1 class features. */
  focusPoints: number;
  /** Class features gained so far. Tiered features report their current tier. */
  features: string[];
  /** Daily spell slots by rank. */
  spellSlots: Record<number, number>;
  /** Restricted slots by rank: the Cleric's divine font and the Wizard's curriculum. */
  bonusSpellSlots: Record<number, number>;
}

const MAX_LEVEL = 20;
const ANCESTRY_HP = 8;
const BASE_SPEED_FEET = 25;
const HEAVY_ARMOR_SPEED_PENALTY_FEET = 5;
const BASE_DC = 10;
const APEX_ITEM_LEVEL = 17;
const CASTER_CANTRIPS = 5;
const MAX_NORMAL_SPELL_RANK = 9;
/** From this level the top normal rank is complete, and full casters gain a 10th-rank slot. */
const TENTH_RANK_LEVEL = 19;

const PROFICIENCY_BONUS = { trained: 2, expert: 4, master: 6, legendary: 8 };
/** The level at which each proficiency rank is gained. An empty track is untrained. */
type Track = Partial<Record<keyof typeof PROFICIENCY_BONUS, number>>;
type Statistic = 'perception' | 'fort' | 'reflex' | 'will' | 'weapon' | 'armor' | 'classDc' | 'spell';

/** Features gained at a level. A function describes one whose tier grows. */
type FeatureRow = [level: number, ...features: (string | ((level: number) => string))[]];

interface ClassSpec {
  hpPerLevel: number;
  /** Key attribute first. They start at +4, +3, +1 and +1, and all four take every later boost. */
  attributes: [Attribute, Attribute, Attribute, Attribute];
  weaponAttribute: Attribute;
  armorType: ArmorType;
  proficiencies: Record<Statistic, Track>;
  /** Slots per rank, fewer at a rank gained this level. */
  casting: { attribute: Attribute; slotsPerRank: number; tenthRank: boolean } | null;
  focusPoints: number;
  bonusSlots?: (level: number) => Record<number, number>;
  features: FeatureRow[];
}

/** The value of the highest threshold reached, or 0. Thresholds are listed from highest to lowest. */
const reached = (level: number, steps: [level: number, value: number][]) => steps.find(([at]) => level >= at)?.[1] ?? 0;

const weaponPotency = (level: number) => reached(level, [[16, 3], [10, 2], [2, 1]]);
const armorPotency = (level: number) => reached(level, [[18, 3], [11, 2], [5, 1]]);
/** Perception potency from Automatic Bonus Progression, GM Core pg. 83. */
const perceptionPotency = (level: number) => reached(level, [[19, 3], [13, 2], [7, 1]]);
const resilientBonus = (level: number) => reached(level, [[20, 3], [14, 2], [8, 1]]);
/** Everything a level grants from Automatic Bonus Progression, apart from skills. */
export const automaticBonuses = (level: number) => ({
  attack: weaponPotency(level), dice: reached(level, [[19, 4], [12, 3], [4, 2], [1, 1]]), armor: armorPotency(level), saves: resilientBonus(level), perception: perceptionPotency(level),
});
const divineFontSlots = (level: number) => reached(level, [[15, 6], [5, 5], [1, 4]]);
const strategicStrikeDice = (level: number) => 1 + Math.trunc((level - 1) / 4);
export const sneakAttackDice = (level: number) => reached(level, [[17, 4], [11, 3], [5, 2], [1, 1]]);
const highestRank = (level: number) => Math.trunc((level + 1) / 2);

/**
 * Class progressions from Archives of Nethys: Guardian (Battlecry! pg. 37), Investigator (Player Core 2 pg. 100),
 * Cloistered Cleric (Player Core pg. 108), Magus (Impossible Magic pg. 9), Wizard (Player Core pg. 192),
 * Fighter (Player Core pg. 136), Rogue (Player Core pg. 164) and Druid (Player Core pg. 122).
 */
const CLASSES: Record<string, ClassSpec> = {
  Guardian: {
    hpPerLevel: 12,
    attributes: ['str', 'con', 'dex', 'wis'],
    weaponAttribute: 'str',
    armorType: 'heavy',
    proficiencies: {
      perception: { trained: 1, expert: 7 },
      fort: { expert: 1, master: 9 },
      reflex: { trained: 1, expert: 7 },
      will: { expert: 1, master: 17 },
      weapon: { trained: 1, expert: 5, master: 13 },
      armor: { trained: 1, expert: 5, master: 11, legendary: 15 },
      classDc: { trained: 1, expert: 9, master: 19 },
      spell: {},
    },
    casting: null,
    focusPoints: 0,
    features: [
      [1, "Guardian's Armor", 'Shield Block', 'Taunt', 'Ever Ready', 'Intercept Attack'],
      [3, 'Tough to Kill'],
      [5, 'Unbreakable Expertise', 'Weapon Expertise'],
      [7, 'Reaction Time', 'Reflex Expertise'],
      [9, 'Battle Hardened', 'Guardian Expertise'],
      [11, 'Unbreakable Mastery', 'Weapon Specialization'],
      [13, 'Weapon Mastery'],
      [15, 'Unbreakable Legend'],
      [17, 'Greater Weapon Specialization', 'Unyielding Resolve'],
      [19, 'Guardian Mastery'],
    ],
  },
  Investigator: {
    hpPerLevel: 8,
    attributes: ['int', 'dex', 'con', 'wis'],
    weaponAttribute: 'dex',
    armorType: 'light',
    proficiencies: {
      perception: { expert: 1, master: 7, legendary: 13 },
      fort: { trained: 1, expert: 9 },
      reflex: { expert: 1, master: 15 },
      will: { expert: 1, master: 11, legendary: 17 },
      weapon: { trained: 1, expert: 5, master: 13 },
      armor: { trained: 1, expert: 13, master: 19 },
      classDc: { trained: 1, expert: 9, master: 19 },
      spell: {},
    },
    casting: null,
    focusPoints: 0,
    features: [
      [1, 'On the Case', 'Devise a Stratagem', 'Methodology', 'Forensic Medicine Methodology',
        level => `Strategic Strike (${strategicStrikeDice(level)}d6)`],
      [3, 'Keen Recollection', 'Skillful Lessons'],
      [5, 'Weapon Expertise'],
      [7, 'Vigilant Senses', 'Weapon Specialization'],
      [9, 'Fortitude Expertise', 'Investigator Expertise'],
      [11, 'Deductive Improvisation', 'Dogged Will'],
      [13, 'Incredible Senses', 'Light Armor Expertise', 'Weapon Mastery'],
      [15, 'Greater Weapon Specialization', 'Savvy Reflexes'],
      [17, 'Greater Dogged Will'],
      [19, 'Light Armor Mastery', 'Master Detective'],
    ],
  },
  Cleric: {
    hpPerLevel: 8,
    attributes: ['wis', 'dex', 'con', 'cha'],
    weaponAttribute: 'dex',
    armorType: 'unarmored',
    proficiencies: {
      perception: { trained: 1, expert: 5 },
      fort: { trained: 1, expert: 3 },
      reflex: { trained: 1, expert: 11 },
      will: { expert: 1, master: 9 },
      weapon: { trained: 1, expert: 11 },
      armor: { trained: 1, expert: 13 },
      classDc: { trained: 1 },
      spell: { trained: 1, expert: 7, master: 15, legendary: 19 },
    },
    casting: { attribute: 'wis', slotsPerRank: 3, tenthRank: true },
    focusPoints: 1,
    bonusSlots: level => ({ [highestRank(level)]: divineFontSlots(level) }),
    features: [
      [1, 'Deity', 'Cleric Spellcasting', level => `Divine Font (${divineFontSlots(level)})`, 'Cloistered Cleric', 'Domain Initiate'],
      [3, 'Second Doctrine (Fortitude Expertise)'],
      [5, 'Perception Expertise'],
      [7, 'Third Doctrine (Expert Spellcaster)'],
      [9, 'Resolute Faith'],
      [11, 'Fourth Doctrine (Weapon Expertise)', 'Reflex Expertise'],
      [13, 'Divine Defense', 'Weapon Specialization'],
      [15, 'Fifth Doctrine (Master Spellcaster)'],
      [19, 'Final Doctrine (Legendary Spellcaster)', 'Miraculous Spell'],
    ],
  },
  Magus: {
    hpPerLevel: 8,
    attributes: ['str', 'int', 'con', 'dex'],
    weaponAttribute: 'str',
    armorType: 'medium',
    proficiencies: {
      perception: { trained: 1, expert: 9 },
      fort: { expert: 1, master: 15 },
      reflex: { trained: 1, expert: 5 },
      will: { expert: 1, master: 9 },
      weapon: { trained: 1, expert: 5, master: 13 },
      armor: { trained: 1, expert: 11, master: 17 },
      classDc: { trained: 1 },
      spell: { trained: 1, expert: 9, master: 17 },
    },
    casting: { attribute: 'int', slotsPerRank: 2, tenthRank: false },
    focusPoints: 1,
    features: [
      [1, 'Magus Spellcasting', 'Spellstrike', 'Arcane Cascade', 'Hybrid Study', 'Conflux Spells'],
      [5, 'Reflex Expertise', 'Weapon Expertise'],
      [7, 'Studious Spell', 'Weapon Specialization'],
      [9, 'Expert Spellcaster', 'Perception Expertise', 'Twofold Will'],
      [11, 'Medium Armor Expertise'],
      [13, 'Weapon Mastery'],
      [15, 'Greater Weapon Specialization', 'Spell-Tempered Body'],
      [17, 'Master Spellcaster', 'Medium Armor Mastery'],
      [19, 'Double Spellstrike'],
    ],
  },
  Wizard: {
    hpPerLevel: 6,
    attributes: ['int', 'dex', 'con', 'wis'],
    weaponAttribute: 'dex',
    armorType: 'unarmored',
    proficiencies: {
      perception: { trained: 1, expert: 11 },
      fort: { trained: 1, expert: 9 },
      reflex: { trained: 1, expert: 5 },
      will: { expert: 1, master: 17 },
      weapon: { trained: 1, expert: 11 },
      armor: { trained: 1, expert: 13 },
      classDc: { trained: 1 },
      spell: { trained: 1, expert: 7, master: 15, legendary: 19 },
    },
    casting: { attribute: 'int', slotsPerRank: 3, tenthRank: true },
    focusPoints: 1,
    bonusSlots: level => slotsByRank(level, () => 1),
    features: [
      [1, 'Wizard Spellcasting', 'Arcane Thesis', 'Arcane School', 'Arcane Bond', 'Drain Bonded Item'],
      [5, 'Reflex Expertise'],
      [7, 'Expert Spellcaster'],
      [9, 'Magical Fortitude'],
      [11, 'Perception Expertise', 'Wizard Weapon Expertise'],
      [13, 'Defensive Robes', 'Weapon Specialization'],
      [15, 'Master Spellcaster'],
      [17, 'Prodigious Will'],
      [19, "Archwizard's Spellcraft", 'Legendary Spellcaster'],
    ],
  },
  Kineticist: {
    hpPerLevel: 8,
    attributes: ['con', 'dex', 'wis', 'str'],
    weaponAttribute: 'dex',
    armorType: 'light',
    proficiencies: {
      perception: { trained: 1, expert: 9 },
      fort: { expert: 1, master: 7, legendary: 15 },
      reflex: { expert: 1, master: 11 },
      will: { trained: 1, expert: 3 },
      weapon: { trained: 1, expert: 11 },
      armor: { trained: 1, expert: 13, master: 19 },
      classDc: { trained: 1, expert: 7, master: 15, legendary: 19 },
      spell: {},
    },
    casting: null,
    focusPoints: 0,
    features: [
      [1, 'Kinetic Gate', 'Kinetic Aura', 'Impulses'],
      [3, 'Extract Element', 'Will Expertise'],
      [5, "Gate's Threshold"],
      [7, 'Kinetic Durability', 'Kinetic Expertise'],
      [9, 'Perception Expertise'],
      [11, 'Kinetic Quickness', 'Reflow Elements', 'Weapon Expertise'],
      [13, 'Light Armor Expertise', 'Weapon Specialization'],
      [15, 'Greater Kinetic Durability', 'Kinetic Mastery'],
      [17, 'Double Reflow'],
      [19, 'Final Gate', 'Kinetic Legend', 'Light Armor Mastery'],
    ],
  },
  Fighter: {
    hpPerLevel: 10,
    attributes: ['str', 'con', 'dex', 'wis'],
    weaponAttribute: 'str',
    armorType: 'heavy',
    proficiencies: {
      perception: { expert: 1, master: 7 },
      fort: { expert: 1, master: 9 },
      reflex: { expert: 1, master: 15 },
      will: { trained: 1, expert: 3 },
      weapon: { expert: 1, master: 5, legendary: 13 },
      armor: { trained: 1, expert: 11, master: 17 },
      classDc: { trained: 1, expert: 11, master: 19 },
      spell: {},
    },
    casting: null,
    focusPoints: 0,
    features: [
      [1, 'Reactive Strike', 'Shield Block'],
      [3, 'Bravery'],
      [5, 'Fighter Weapon Mastery'],
      [7, 'Battlefield Surveyor', 'Weapon Specialization'],
      [9, 'Battle Hardened', 'Combat Flexibility'],
      [11, 'Armor Expertise', 'Fighter Expertise'],
      [13, 'Weapon Legend'],
      [15, 'Greater Weapon Specialization', 'Improved Flexibility', 'Tempered Reflexes'],
      [17, 'Armor Mastery'],
      [19, 'Versatile Legend'],
    ],
  },
  Rogue: {
    hpPerLevel: 8,
    attributes: ['dex', 'con', 'str', 'wis'],
    weaponAttribute: 'dex',
    armorType: 'light',
    proficiencies: {
      perception: { expert: 1, master: 7, legendary: 13 },
      fort: { trained: 1, expert: 9 },
      reflex: { expert: 1, master: 7, legendary: 13 },
      will: { expert: 1, master: 17 },
      weapon: { trained: 1, expert: 5, master: 13 },
      armor: { trained: 1, expert: 13, master: 19 },
      classDc: { trained: 1, expert: 11, master: 19 },
      spell: {},
    },
    casting: null,
    focusPoints: 0,
    features: [
      [1, "Rogue's Racket", level => `Sneak Attack (${sneakAttackDice(level)}d6)`, 'Surprise Attack'],
      [3, 'Deny Advantage'],
      [5, 'Weapon Tricks'],
      [7, 'Evasive Reflexes', 'Perception Mastery', 'Weapon Specialization'],
      [9, 'Debilitating Strike', 'Rogue Resilience'],
      [11, 'Rogue Expertise'],
      [13, 'Greater Rogue Reflexes', 'Light Armor Expertise', 'Master Tricks', 'Perception Legend'],
      [15, 'Double Debilitation', 'Greater Weapon Specialization'],
      [17, 'Agile Mind'],
      [19, 'Light Armor Mastery', 'Master Strike'],
    ],
  },
  Druid: {
    hpPerLevel: 8,
    attributes: ['wis', 'dex', 'con', 'str'],
    weaponAttribute: 'str',
    armorType: 'medium',
    proficiencies: {
      perception: { trained: 1, expert: 3 },
      fort: { trained: 1, expert: 3 },
      reflex: { trained: 1, expert: 5 },
      will: { expert: 1, master: 11 },
      weapon: { trained: 1, expert: 11 },
      armor: { trained: 1, expert: 13 },
      classDc: { trained: 1 },
      spell: { trained: 1, expert: 7, master: 15, legendary: 19 },
    },
    casting: { attribute: 'wis', slotsPerRank: 3, tenthRank: true },
    focusPoints: 1,
    features: [
      [1, 'Anathema', 'Druid Spellcasting', 'Druidic Order', 'Shield Block', 'Voice of Nature', 'Wildsong'],
      [3, 'Fortitude Expertise', 'Perception Expertise'],
      [5, 'Reflex Expertise'],
      [7, 'Expert Spellcaster'],
      [11, 'Druid Weapon Expertise', 'Wild Willpower'],
      [13, 'Medium Armor Expertise', 'Weapon Specialization'],
      [15, 'Master Spellcaster'],
      [19, 'Legendary Spellcaster', 'Primal Hierophant'],
    ],
  },
};

/** Statistics a subclass changes. */
const VARIANTS: Record<string, (base: ClassSpec) => ClassSpec> = {
  Warpriest: base => ({
    ...base,
    attributes: ['wis', 'str', 'con', 'dex'],
    weaponAttribute: 'str',
    armorType: 'medium',
    focusPoints: 0,
    proficiencies: {
      ...base.proficiencies,
      fort: { expert: 1, master: 15 },
      weapon: { trained: 1, expert: 7, master: 19 },
      spell: { trained: 1, expert: 11, master: 19 },
    },
    features: [
      [1, 'Deity', 'Cleric Spellcasting', level => `Divine Font (${divineFontSlots(level)})`, 'Warpriest', 'Shield Block', 'Deadly Simplicity'],
      [3, 'Second Doctrine (Martial Weapons)'],
      [5, 'Perception Expertise'],
      [7, 'Third Doctrine (Weapon Expertise)'],
      [9, 'Resolute Faith'],
      [11, 'Fourth Doctrine (Expert Spellcaster)', 'Reflex Expertise'],
      [13, 'Divine Defense', 'Weapon Specialization'],
      [15, 'Fifth Doctrine (Fortitude Mastery)'],
      [19, 'Final Doctrine (Weapon and Spell Mastery)', 'Miraculous Spell'],
    ],
  }),
  'Starlit Span': base => ({ ...base, attributes: ['dex', 'int', 'con', 'str'], weaponAttribute: 'dex' }),
  Archer: base => ({ ...base, attributes: ['dex', 'str', 'con', 'wis'], weaponAttribute: 'dex' }),
  Scoundrel: base => ({ ...base, attributes: ['dex', 'cha', 'con', 'wis'] }),
  Mastermind: base => ({ ...base, attributes: ['dex', 'int', 'con', 'wis'] }),
  Ruffian: base => ({ ...base, attributes: ['str', 'con', 'cha', 'dex'], weaponAttribute: 'str', armorType: 'medium' }),
  Untamed: base => ({ ...base, attributes: ['wis', 'str', 'con', 'dex'], focusPoints: 2 }),
};

const cache = new Map<string, Chassis>();
const specOf = (className: string, subclass: string): ClassSpec => {
  const base = CLASSES[className];
  return VARIANTS[baseSubclass(subclass)]?.(base) ?? base;
};

/** Attribute modifiers, armor and trained statistics a player chose instead of the usual ones. */
export interface Custom { attributes: Record<Attribute, number>; armor: { ac: number; speed: number }; expert?: readonly ('fort' | 'reflex' | 'will' | 'perception')[] }

/** The attributes a class boosts, most important first, and its heaviest armor. */
export const classShape = (className: string, subclass = defaultSubclass(className)): Pick<ClassSpec, 'attributes' | 'armorType'> => specOf(className, subclass);

/** The statistics of a class at a level from 1 to 20. */
export function chassisFor(className: string, level: number, subclass = defaultSubclass(className), custom?: Custom): Chassis {
  const key = `${className} ${subclass} ${level}`;
  const known = cache.get(key);
  if (known && !custom) return known;
  if (!Number.isInteger(level) || level < 1 || level > MAX_LEVEL)
    throw new RangeError(`Level must be between 1 and ${MAX_LEVEL}, not ${level}.`);
  if (!Object.hasOwn(CLASSES, className))
    throw new Error(`Unknown class '${className}'. Expected one of: ${Object.keys(CLASSES).join(', ')}.`);
  const chassis = build(className, specOf(className, subclass), level, custom);
  if (!custom) cache.set(key, chassis);
  return chassis;
}

function build(className: string, spec: ClassSpec, level: number, custom?: Custom): Chassis {
  const attributes = custom?.attributes ?? attributesAt(spec.attributes, level);
  const { dex, con, wis } = attributes;
  const proficiency = (statistic: Statistic) => {
    const bonus = proficiencyBonus(spec.proficiencies[statistic], level);
    return (custom?.expert as readonly string[] | undefined)?.includes(statistic) ? Math.max(bonus, PROFICIENCY_BONUS.expert + level) : bonus;
  };
  const weaponBase = proficiency('weapon') + weaponPotency(level);
  const resilient = resilientBonus(level);
  const spellAttack = spec.casting ? proficiency('spell') + attributes[spec.casting.attribute] : 0;
  return {
    className,
    level,
    maxHp: ANCESTRY_HP + level * (spec.hpPerLevel + con),
    ac: BASE_DC + proficiency('armor') + (custom?.armor.ac ?? armorAndDex(spec.armorType, dex)) + armorPotency(level),
    fort: proficiency('fort') + con + resilient,
    reflex: proficiency('reflex') + dex + resilient,
    will: proficiency('will') + wis + resilient,
    attack: weaponBase + attributes[spec.weaponAttribute],
    weaponBase,
    spellDc: spec.casting ? BASE_DC + spellAttack : 0,
    spellAttack,
    classDc: BASE_DC + proficiency('classDc') + attributes[spec.attributes[0]],
    perception: proficiency('perception') + wis + perceptionPotency(level),
    speed: BASE_SPEED_FEET - (custom?.armor.speed ?? (spec.armorType === 'heavy' ? HEAVY_ARMOR_SPEED_PENALTY_FEET : 0)),
    ...attributes,
    cantrips: spec.casting ? CASTER_CANTRIPS : 0,
    focusPoints: spec.focusPoints,
    features: spec.features.flatMap(([gained, ...features]) =>
      level < gained ? [] : features.map(f => (typeof f === 'string' ? f : f(level)))),
    spellSlots: spellSlots(spec, level),
    bonusSpellSlots: spec.bonusSlots?.(level) ?? {},
  };
}

/** Proficiency rank plus level, or 0 while untrained. */
function proficiencyBonus(track: Track, level: number): number {
  for (const rank of ['legendary', 'master', 'expert', 'trained'] as const) {
    const gained = track[rank];
    if (gained !== undefined && level >= gained) return PROFICIENCY_BONUS[rank] + level;
  }
  return 0;
}

/** Item bonus of the best standard armor, plus Dexterity up to its cap. */
function armorAndDex(armor: ClassSpec['armorType'], dex: number): number {
  switch (armor) {
    case 'heavy': return 6;
    case 'medium': return 4 + Math.min(dex, 1);
    case 'light': return Math.min(5, 2 + dex);
    case 'unarmored': return Math.min(dex, 5);
  }
}

/**
 * Attribute modifiers after the boosts at levels 5, 10, 15 and 20. From +4 upwards a modifier needs
 * two boosts to rise. The key attribute also gains an apex item at level 17.
 */
export function attributesAt(boosted: ClassSpec['attributes'], level: number): Record<Attribute, number> {
  const [key, secondary, tertiary, quaternary] = boosted;
  const modifiers: Record<Attribute, number> = { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 };
  modifiers[key] = 4;
  modifiers[secondary] = 3;
  modifiers[tertiary] = 1;
  modifiers[quaternary] = 1;
  const partial = new Set<Attribute>();
  for (let boostLevel = 5; boostLevel <= level; boostLevel += 5) {
    for (const attribute of boosted) {
      if (modifiers[attribute] >= 4 && !partial.has(attribute)) {
        partial.add(attribute);
      } else {
        modifiers[attribute]++;
        partial.delete(attribute);
      }
    }
  }
  if (level >= APEX_ITEM_LEVEL) modifiers[key]++;
  return modifiers;
}

function slotsByRank(level: number, count: (rank: number) => number): Record<number, number> {
  const slots: Record<number, number> = {};
  for (let rank = 1; rank <= Math.min(MAX_NORMAL_SPELL_RANK, highestRank(level)); rank++) slots[rank] = count(rank);
  return slots;
}

/** Daily slots. A rank gained this level has one slot fewer. */
function spellSlots({ casting }: ClassSpec, level: number): Record<number, number> {
  if (!casting) return {};
  const newRank = level < TENTH_RANK_LEVEL && level % 2 === 1 ? highestRank(level) : 0;
  const slots = slotsByRank(level, rank => casting.slotsPerRank - (rank === newRank ? 1 : 0));
  if (casting.tenthRank && level >= TENTH_RANK_LEVEL) slots[10] = 1;
  return slots;
}

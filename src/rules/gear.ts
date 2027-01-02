import type { DamageKind } from './defenses';

/** The weapon a hero fights with. */
export interface Weapon {
  name: string; sides: number;
  /** Melee reach in feet. */
  reach: number;
  /** Range increment in feet, or 0 for a melee weapon. */
  rangeIncrement: number;
  /** A steel shield is in the other hand. */
  shield: boolean;
  hands: 1 | 2;
  /** Weapon group, which decides the critical specialization effect. */
  group: 'sword' | 'knife' | 'club' | 'bow' | 'polearm' | 'spear' | 'hammer' | 'axe' | 'pick' | 'flail' | 'shield' | 'brawling' | 'dart';
  agile: boolean; finesse: boolean;
  /** Sides of the deadly die, or 0. */
  deadly: number;
  /** Can be used to Trip, Shove, Disarm or Grapple. */
  trip: boolean; shove: boolean; disarm: boolean; grapple: boolean;
  /** Bludgeoning, piercing or slashing. A versatile weapon lists both. */
  type: string;
  simple: boolean;
  /** Part of the body, which only a Monk trains to use as a weapon. */
  unarmed: boolean;
  /** Sides of every die on a critical hit, or 0. */
  fatal: number;
  sweep: boolean; forceful: boolean; backswing: boolean; parry: boolean; propulsive: boolean;
  /** Within this many feet the bow is awkward to aim. */
  volley: number;
  /** Range increment when thrown, or 0. */
  thrown: number;
  /** Sides when held in both hands, or 0. */
  twoHand: number;
  /** Part of another weapon, so it shares only that weapon's potency and striking runes. */
  plain?: boolean;
  /** Has the monk trait, for Monastic Weaponry. */
  monk: boolean;
  /** Needs special access. */
  uncommon: boolean;
  /** Extra precision damage against an off-guard target. */
  backstabber: boolean;
  /** Ignores concealment and cover. */
  seeking: boolean;
  /** Never reaches beyond its first range increment. */
  short: boolean;
  /** Damage that is not physical. */
  kind: DamageKind | null;
}

export const arm = (name: string, sides: number, group: Weapon['group'], more: Partial<Weapon> = {}): Weapon => ({
  name, sides, group, reach: 5, rangeIncrement: 0, shield: false, hands: 1, agile: false, finesse: false, deadly: 0, trip: false, shove: false, disarm: false,
  type: 'S', simple: false, unarmed: false, fatal: 0, sweep: false, forceful: false, backswing: false, parry: false, propulsive: false, volley: 0, thrown: 0, twoHand: 0,
  grapple: false, monk: false, uncommon: false, backstabber: false, seeking: false, short: false, kind: null, ...more,
});

type Row = [name: string, sides: number, type: string, group: Weapon['group'], traits: string];
/** Player Core pg. 277 to 281. "2h" needs both hands, and a number after a colon is a die or a distance. */
const ROWS: Row[] = [
  // Simple. The fist is a Monk's Powerful Fist.
  ['Fist', 6, 'B', 'brawling', 'simple agile finesse unarmed'],
  ['Club', 6, 'B', 'club', 'simple thrown:10'],
  ['Dagger', 4, 'PS', 'knife', 'simple agile finesse thrown:10'],
  ['Light Mace', 4, 'B', 'club', 'simple agile finesse shove'],
  ['Longspear', 8, 'P', 'spear', 'simple 2h reach:10'],
  ['Mace', 6, 'B', 'club', 'simple shove'],
  ['Morningstar', 6, 'BP', 'club', 'simple'],
  ['Spear', 6, 'P', 'spear', 'simple monk thrown:20'],
  ['Staff', 4, 'B', 'club', 'simple monk twoHand:8'],
  ['Katar', 4, 'P', 'knife', 'simple uncommon monk agile deadly:6'],
  // Martial, one hand
  ['Bastard Sword', 8, 'S', 'sword', 'twoHand:12'],
  ['Battle Axe', 8, 'S', 'axe', 'sweep'],
  ['Flail', 6, 'B', 'flail', 'disarm sweep trip'],
  ['Hatchet', 6, 'S', 'axe', 'agile sweep thrown:10'],
  ['Kama', 6, 'S', 'knife', 'uncommon monk agile trip'],
  ['Khakkhara', 6, 'BP', 'club', 'uncommon monk shove twoHand:10'],
  ['Light Hammer', 6, 'B', 'hammer', 'agile thrown:20'],
  ['Light Pick', 4, 'P', 'pick', 'agile fatal:8'],
  ['Longsword', 8, 'SP', 'sword', ''],
  ['Main-gauche', 4, 'PS', 'knife', 'agile disarm finesse parry'],
  ['Nunchaku', 6, 'B', 'club', 'uncommon monk backswing disarm finesse'],
  ['Pick', 6, 'P', 'pick', 'fatal:10'],
  ['Rapier', 6, 'P', 'sword', 'deadly:8 disarm finesse'],
  ['Sai', 4, 'PB', 'knife', 'uncommon monk agile disarm finesse'],
  ['Scimitar', 6, 'S', 'sword', 'forceful sweep'],
  ['Shortsword', 6, 'PS', 'sword', 'agile finesse'],
  ['Temple Sword', 8, 'S', 'sword', 'uncommon monk trip'],
  ['Trident', 8, 'P', 'spear', 'thrown:20'],
  ['Warhammer', 8, 'B', 'hammer', 'shove'],
  ['Whip', 4, 'S', 'flail', 'disarm finesse reach:10 trip'],
  // Thrown stars are drawn and thrown as one motion.
  ['Shuriken', 4, 'P', 'dart', 'uncommon monk agile range:20'],
  // Martial, two hands
  ['Bo Staff', 8, 'B', 'club', '2h monk parry reach:10 trip'],
  ['Falchion', 10, 'S', 'sword', '2h forceful sweep'],
  ['Glaive', 8, 'S', 'polearm', '2h deadly:8 forceful reach:10'],
  ['Greataxe', 12, 'S', 'axe', '2h sweep'],
  ['Greatclub', 10, 'B', 'club', '2h backswing shove'],
  ['Greatpick', 10, 'P', 'pick', '2h fatal:12'],
  ['Greatsword', 12, 'SP', 'sword', '2h'],
  ['Guisarme', 10, 'S', 'polearm', '2h reach:10 trip'],
  ['Halberd', 10, 'PS', 'polearm', '2h reach:10'],
  ['Maul', 12, 'B', 'hammer', '2h shove'],
  ['Ranseur', 10, 'P', 'polearm', '2h disarm reach:10'],
  ['Scythe', 10, 'S', 'polearm', '2h deadly:10 trip'],
  ['War Flail', 10, 'B', 'flail', '2h disarm sweep trip'],
  // Bows
  ['Shortbow', 6, 'P', 'bow', '2h deadly:10 range:60'],
  ['Longbow', 8, 'P', 'bow', '2h deadly:10 volley:30 range:100'],
  ['Composite Shortbow', 6, 'P', 'bow', '2h deadly:10 propulsive range:60'],
  ['Composite Longbow', 8, 'P', 'bow', '2h deadly:10 propulsive volley:30 range:100'],
];

const FIELD: Record<string, keyof Weapon> = { range: 'rangeIncrement' };
export const WEAPONS: Record<string, Weapon> = Object.fromEntries(ROWS.map(([name, sides, type, group, traits]) => {
  const more: Record<string, unknown> = { type };
  for (const trait of traits.split(' ').filter(Boolean)) {
    const [key, value] = trait.split(':');
    if (key === '2h') more.hands = 2; else more[FIELD[key] ?? key] = value === undefined ? true : Number(value);
  }
  return [name, arm(name, sides, group, more as Partial<Weapon>)];
}));

/** A boss bolted to a steel shield. It needs no hand of its own. */
const SHIELD_BOSS = arm('Shield Boss', 6, 'shield', { type: 'B' });
/** Any shield is a martial weapon, but only a boss or spikes can hold runes. Player Core pg. 274. */
const SHIELD_BASH = arm('Shield Bash', 4, 'shield', { type: 'B', plain: true });

export const FREE_HAND = 'Free hand', BOTH_HANDS = 'Both hands', STEEL_SHIELD = 'Steel shield', BOSS = 'Shield boss', BANNER = 'Banner';

/** Weapons favored by a deity of Golarion, which that deity's clerics are trained in. */
const FAVORED = new Set(['Bastard Sword', 'Battle Axe', 'Flail', 'Light Hammer', 'Light Pick', 'Longsword', 'Pick', 'Rapier', 'Scimitar', 'Shortsword', 'Trident', 'Warhammer', 'Whip', 'Falchion',
  'Glaive', 'Greataxe', 'Greatclub', 'Greatpick', 'Greatsword', 'Halberd', 'Maul', 'Ranseur', 'Scythe', 'War Flail', 'Shortbow', 'Longbow']);
const MARTIAL_CLASSES = new Set(['Guardian', 'Investigator', 'Magus', 'Fighter', 'Rogue', 'Champion', 'Ranger', 'Commander', 'Bard']);

/** The bows of Monastic Archer Stance. */
export const STANCE_BOWS = new Set(['Longbow', 'Shortbow']);

/** Weapon and the other hand, for each class or subclass. */
const DEFAULTS: Record<string, [weapon: string, other: string]> = {
  Guardian: ['Longsword', STEEL_SHIELD],
  Investigator: ['Rapier', FREE_HAND],
  Cleric: ['Mace', FREE_HAND],
  Warpriest: ['Mace', STEEL_SHIELD],
  Wizard: ['Staff', BOTH_HANDS],
  Druid: ['Spear', STEEL_SHIELD],
  Kineticist: ['Dagger', FREE_HAND],
  'Laughing Shadow': ['Longsword', FREE_HAND],
  'Inexorable Iron': ['Greatsword', BOTH_HANDS],
  'Sparkling Targe': ['Longsword', STEEL_SHIELD],
  'Starlit Span': ['Shortbow', BOTH_HANDS],
  'Twisting Tree': ['Staff', BOTH_HANDS],
  'Twofold Tine': ['Longsword', 'Shortsword'],
  'Sword and shield': ['Longsword', STEEL_SHIELD],
  Greatsword: ['Greatsword', BOTH_HANDS],
  'Twin blades': ['Longsword', 'Shortsword'],
  'Free hand': ['Longsword', FREE_HAND],
  Polearm: ['Guisarme', BOTH_HANDS],
  Archer: ['Composite Shortbow', BOTH_HANDS],
  Thief: ['Shortsword', 'Shortsword'],
  Scoundrel: ['Rapier', 'Dagger'],
  Ruffian: ['Mace', FREE_HAND],
  Mastermind: ['Shortbow', BOTH_HANDS],
  Champion: ['Longsword', STEEL_SHIELD],
  Monk: ['Fist', FREE_HAND],
  'Monastic Weapons': ['Staff', BOTH_HANDS],
  Ranger: ['Shortsword', 'Shortsword'],
  Precision: ['Composite Shortbow', BOTH_HANDS],
  Animist: ['Spear', STEEL_SHIELD],
  Commander: ['Longsword', STEEL_SHIELD],
  Bard: ['Rapier', FREE_HAND],
  Warrior: ['Rapier', STEEL_SHIELD],
};

type Body = { str: number; dex: number };
/** The attribute modifier a weapon attacks with, and the one that adds to its damage. */
export const aimOf = (w: Weapon, { str, dex }: Body): number => (w.rangeIncrement > 0 ? dex : w.finesse ? Math.max(str, dex) : str);
export const driveOf = (w: Weapon, { str }: Body): number => (w.rangeIncrement === 0 || w.group === 'dart' ? str : w.propulsive ? (str > 0 ? Math.trunc(str / 2) : str) : 0);

/** What a hero holds. */
export interface Loadout { weapon: Weapon; offhand: Weapon | null; other: string }

/** The subclass name without the Cleric's font. */
const root = (subclass: string) => subclass.replace(/ \(.*\)$/, '');
const defaultsFor = (className: string, subclass: string): [string, string] => DEFAULTS[root(subclass)] ?? DEFAULTS[className] ?? ['Dagger', FREE_HAND];

/** Whether a hero is trained in every martial weapon, shields included. */
export const martiallyTrained = (className: string, level: number, subclass: string, general: readonly string[] = []): boolean =>
  MARTIAL_CLASSES.has(className) || general.includes('Weapon Proficiency') || (root(subclass) === 'Warpriest' && level >= 3);

/** Weapons a hero can pick. `general` can also name the class feats that open more. */
export function weaponChoices(className: string, level: number, subclass: string, general: readonly string[] = []): string[] {
  const style = root(subclass);
  const martial = martiallyTrained(className, level, subclass, general);
  const monastic = general.includes('Monastic Weaponry'), archer = general.includes('Monastic Archer Stance');
  return Object.values(WEAPONS).filter(w => {
    if (w.monk && monastic) return true;
    if (w.uncommon) return false;
    if (archer && STANCE_BOWS.has(w.name)) return true;
    if (!w.simple && !martial && !(className === 'Cleric' && FAVORED.has(w.name))) return false;
    if (w.unarmed) return className === 'Monk';
    const melee = w.rangeIncrement === 0;
    switch (style) {
      case 'Laughing Shadow': case 'Sparkling Targe': case 'Twofold Tine': return melee && w.hands === 1;
      case 'Inexorable Iron': return melee && (w.hands === 2 || w.twoHand > 0);
      case 'Starlit Span': return !melee;
      case 'Twisting Tree': return w.name === 'Staff';
      // A Ruffian can sneak attack with dice up to d8, or d6 for a martial weapon.
      case 'Ruffian': return !melee || w.finesse || w.agile || w.sides <= (w.simple ? 8 : 6);
    }
    if (className === 'Kineticist') return melee && w.hands === 1;
    // These classes rely on precise strikes.
    if (className === 'Rogue' || className === 'Investigator') return !melee || w.finesse || w.agile;
    return true;
  }).map(w => w.name);
}

/** What the other hand can do beside a weapon. */
export function otherHandChoices(className: string, subclass: string, weapon: string, trained: readonly string[]): string[] {
  const w = WEAPONS[weapon], style = root(subclass);
  if (!w || w.hands === 2) return [BOTH_HANDS];
  if (w.unarmed) return [FREE_HAND];
  // Impulses need a free hand.
  if (className === 'Kineticist') return [FREE_HAND];
  switch (style) {
    case 'Laughing Shadow': return [FREE_HAND];
    case 'Inexorable Iron': case 'Twisting Tree': return [BOTH_HANDS];
    case 'Sparkling Targe': return [STEEL_SHIELD, BOSS];
  }
  const second = trained.filter(name => WEAPONS[name].hands === 1 && WEAPONS[name].rangeIncrement === 0 && !WEAPONS[name].unarmed);
  if (style === 'Twofold Tine') return second;
  // A deity's favored weapon, a monk's weapons and a stance's bow say nothing about shields.
  const boss = MARTIAL_CLASSES.has(className) || trained.map(name => WEAPONS[name]).some(x => !x.simple && !x.monk && !x.uncommon && x.group !== 'bow' && !x.unarmed && !FAVORED.has(x.name));
  return [FREE_HAND, ...(w.twoHand > 0 ? [BOTH_HANDS] : []), ...(className === 'Commander' ? [BANNER] : []), STEEL_SHIELD, ...(boss ? [BOSS] : []), ...second];
}

/** The gear a hero fights with. Choices that do not fit fall back to the usual ones. */
export function loadoutFor(className: string, level: number, subclass: string, chosen: { weapon?: string; other?: string; general?: readonly string[] } = {}): Loadout {
  const trained = weaponChoices(className, level, subclass, chosen.general), usual = defaultsFor(className, subclass);
  const name = chosen.weapon && trained.includes(chosen.weapon) ? chosen.weapon : usual[0];
  const hands = otherHandChoices(className, subclass, name, trained);
  const other = chosen.other && hands.includes(chosen.other) ? chosen.other : hands.includes(usual[1]) ? usual[1] : hands[0];
  const base = WEAPONS[name];
  const weapon: Weapon = { ...base, shield: other === STEEL_SHIELD || other === BOSS };
  if (other === BOTH_HANDS) { weapon.hands = 2; weapon.sides = Math.max(base.sides, base.twoHand); }
  // The hybrid study gives the staff more reach.
  if (root(subclass) === 'Twisting Tree') weapon.reach = 10;
  return { weapon, other, offhand: other === BOSS ? SHIELD_BOSS : other === STEEL_SHIELD ? SHIELD_BASH : WEAPONS[other] ?? null };
}

/** A few words on a weapon, for the party window. */
export function describeWeapon(w: Weapon, dice = 1): string {
  const kinds: Record<string, string> = { B: 'bludgeoning', P: 'piercing', S: 'slashing' };
  const traits = [
    w.hands === 2 && 'two hands', w.reach > 5 && `reach ${w.reach} feet`, w.rangeIncrement > 0 && `range ${w.rangeIncrement} feet`, w.volley > 0 && `−2 within ${w.volley} feet`,
    w.agile && 'agile', w.finesse && 'finesse', w.thrown > 0 && `thrown ${w.thrown} feet`, w.twoHand > 0 && w.hands === 1 && `d${w.twoHand} in both hands`,
    w.deadly > 0 && `deadly d${w.deadly}`, w.fatal > 0 && `fatal d${w.fatal}`, w.trip && 'trip', w.shove && 'shove', w.disarm && 'disarm', w.grapple && 'grapple',
    w.sweep && 'sweep', w.forceful && 'forceful', w.backswing && 'backswing', w.parry && 'parry', w.propulsive && 'propulsive', w.backstabber && 'backstabber', w.monk && 'monk', w.unarmed && 'unarmed',
  ].filter(Boolean);
  return `${dice}d${w.sides} ${[...w.type].map(t => kinds[t]).join(' or ')}, ${w.group}${traits.length > 0 ? `. ${traits.join(', ')}` : ''}.`;
}

// --- Armor --------------------------------------------------------------------------------------

export type ArmorType = 'unarmored' | 'light' | 'medium' | 'heavy';
const ARMOR_ORDER: ArmorType[] = ['unarmored', 'light', 'medium', 'heavy'];
export interface Armor {
  name: string; type: ArmorType; level: number; ac: number; dexCap: number;
  /** Penalty to Strength and Dexterity skill checks without enough Strength. */
  check: number;
  speed: number; strength: number;
  /** Uses +3 instead of Dexterity on Reflex saves against damage. */
  bulwark: boolean;
}
const wear = (name: string, type: ArmorType, ac: number, dexCap: number, check = 0, speed = 0, strength = 0, level = 0, bulwark = false): Armor => ({ name, type, ac, dexCap, check, speed, strength, level, bulwark });
/** Player Core pg. 273. */
export const ARMORS: Armor[] = [
  wear('Explorer’s Clothing', 'unarmored', 0, 5),
  wear('Padded Armor', 'light', 1, 3),
  wear('Leather Armor', 'light', 1, 4, 1),
  wear('Studded Leather', 'light', 2, 3, 1, 0, 1),
  wear('Chain Shirt', 'light', 2, 3, 1, 0, 1),
  wear('Hide', 'medium', 3, 2, 2, 5, 2),
  wear('Scale Mail', 'medium', 3, 2, 2, 5, 2),
  wear('Chain Mail', 'medium', 4, 1, 2, 5, 3),
  wear('Breastplate', 'medium', 4, 1, 2, 5, 3),
  wear('Splint Mail', 'heavy', 5, 1, 3, 10, 3, 1),
  wear('Half Plate', 'heavy', 5, 1, 3, 10, 3, 1),
  wear('Full Plate', 'heavy', 6, 0, 3, 10, 4, 2, true),
];

/** The heaviest armor a class can wear, raised a step by Armor Proficiency. */
export const armorLimit = (trained: ArmorType, general: readonly string[] = []): ArmorType =>
  general.includes('Armor Proficiency') ? ARMOR_ORDER[Math.min(3, ARMOR_ORDER.indexOf(trained) + 1)] : trained;

export const armorChoices = (limit: ArmorType, level: number): Armor[] =>
  ARMORS.filter(a => ARMOR_ORDER.indexOf(a.type) <= ARMOR_ORDER.indexOf(limit) && a.level <= level);

/** AC, Speed and check penalty in a suit of armor. Enough Strength removes most of the drawbacks. */
export function worn(a: Armor, str: number, dex: number): { ac: number; speed: number; check: number } {
  const strong = str >= a.strength;
  return { ac: a.ac + Math.min(a.dexCap, dex), speed: Math.max(0, a.speed - (strong ? 5 : 0)), check: strong ? 0 : a.check };
}

/** The armor that protects best, then slows least. */
export function bestArmor(limit: ArmorType, level: number, str: number, dex: number): Armor {
  const rate = (a: Armor) => { const w = worn(a, str, dex); return w.ac * 100 - w.speed * 2 - w.check + (a.bulwark ? 1 : 0); };
  return armorChoices(limit, level).reduce((best, a) => (rate(a) > rate(best) ? a : best));
}

// --- Property runes -----------------------------------------------------------------------------

export interface Rune { name: string; level: number; text: string; source: string; fits: (item: Weapon) => boolean }
export interface ArmorRune { name: string; level: number; text: string; source: string; fits: (item: Armor) => boolean }
const any = () => true;
const melee = (w: Weapon) => w.rangeIncrement === 0;

export const VULNERABLE: Record<string, DamageKind> = { acid: 'Acid', cold: 'Cold', electricity: 'Electricity', fire: 'Fire', sonic: 'Sonic' };
/** GM Core pg. 236 to 239, Impossible Magic pg. 204 and Rage of Elements pg. 202. */
export const WEAPON_RUNES: Rune[] = [
  { name: 'Returning', level: 3, source: 'GM Core pg. 238', fits: w => w.thrown > 0, text: 'The weapon flies back after you throw it, so throwing takes one action instead of two.' },
  ...Object.keys(VULNERABLE).map((kind): Rune => ({ name: `Energy Vulnerability (${kind})`, level: 4, source: 'Impossible Magic pg. 204', fits: any, text: `A critical hit gives the target weakness 5 to ${kind} until the end of your next turn.` })),
  { name: 'Fearsome', level: 5, source: 'GM Core pg. 237', fits: any, text: 'A critical hit makes the target frightened 1.' },
  { name: 'Rooting', level: 7, source: 'Rage of Elements pg. 202', fits: melee, text: 'A critical hit immobilizes the target for 1 round (Escape DC 23). It is clumsy 1 meanwhile.' },
  { name: 'Wounding', level: 7, source: 'GM Core pg. 239', fits: w => melee(w) && /[PS]/.test(w.type), text: 'A hit deals 1d6 persistent bleed damage.' },
  { name: 'Astral', level: 8, source: 'GM Core pg. 236', fits: any, text: 'A hit deals 1d6 extra spirit damage.' },
  { name: 'Corrosive', level: 8, source: 'GM Core pg. 237', fits: any, text: 'A hit deals 1d6 extra acid damage. The damage it does to armor is not simulated.' },
  { name: 'Decaying', level: 8, source: 'GM Core pg. 237', fits: any, text: 'A hit deals 1d4 extra void damage. A critical hit also deals 2d4 persistent void damage.' },
  { name: 'Flaming', level: 8, source: 'GM Core pg. 237', fits: any, text: 'A hit deals 1d6 extra fire damage. A critical hit also deals 1d10 persistent fire damage.' },
  { name: 'Frost', level: 8, source: 'GM Core pg. 237', fits: any, text: 'A hit deals 1d6 extra cold damage. After a critical hit the target is slowed 1 unless it succeeds at a DC 24 Fortitude save.' },
  { name: 'Shock', level: 8, source: 'GM Core pg. 238', fits: any, text: 'A hit deals 1d6 extra electricity damage. A critical hit arcs to two more foes within 10 feet of the target.' },
  { name: 'Thundering', level: 8, source: 'GM Core pg. 239', fits: any, text: 'A hit deals 1d6 extra sonic damage. The deafness it can cause is not simulated.' },
  { name: 'Extending', level: 9, source: 'GM Core pg. 237', fits: melee, text: 'Two actions: Strike with a reach of 60 feet.' },
  { name: 'Grievous', level: 9, source: 'GM Core pg. 238', fits: any, text: 'Improves your weapon’s critical specialization effect.' },
  { name: 'Impactful', level: 10, source: 'Impossible Magic pg. 204', fits: any, text: 'A hit deals 1d6 extra force damage. A critical hit also pushes the target 5 feet unless it succeeds at a DC 27 Fortitude save.' },
];
export const RESISTED: Record<string, DamageKind> = { acid: 'Acid', cold: 'Cold', electricity: 'Electricity', fire: 'Fire' };
/** GM Core pg. 226, Impossible Magic pg. 204 and Treasure Vault (Remastered) pg. 12. */
export const ARMOR_RUNES: ArmorRune[] = [
  { name: 'Mobile', level: 5, source: 'Impossible Magic pg. 204', fits: any, text: 'Once per turn you can Step 10 feet instead of 5.' },
  { name: 'Moonweave', level: 5, source: 'Impossible Magic pg. 204', fits: any, text: 'You regain 2 more Hit Points whenever a spell heals you.' },
  { name: 'Aim-Aiding', level: 6, source: 'Treasure Vault (Remastered) pg. 12', fits: any, text: 'You do not give foes cover from your allies’ ranged attacks.' },
  { name: 'Quenching', level: 6, source: 'Treasure Vault (Remastered) pg. 13', fits: any, text: 'The flat check to end persistent acid or fire damage is DC 12, or DC 10 from level 10.' },
  { name: 'Unnerving', level: 7, source: 'Impossible Magic pg. 205', fits: any, text: 'A foe that hits you in melee takes −1 on its next melee Strike against you.' },
  ...Object.keys(RESISTED).map((kind): ArmorRune => ({ name: `Energy-Resistant (${kind})`, level: 8, source: 'GM Core pg. 226', fits: any, text: `Resistance 5 to ${kind}.` })),
  { name: 'Invisibility', level: 8, source: 'GM Core pg. 226', fits: a => a.type === 'light', text: 'One action: become invisible for a minute. Once a battle, or three times from level 10.' },
  { name: 'Advancing', level: 9, source: 'Treasure Vault (Remastered) pg. 12', fits: a => a.type === 'heavy', text: 'After you bring down a foe, Stride 15 feet for free without provoking reactions.' },
];

/** Property runes an item can hold: as many as the hero's potency bonus. */
export const weaponRuneSlots = (level: number): number => (level >= 16 ? 3 : level >= 10 ? 2 : level >= 2 ? 1 : 0);
export const armorRuneSlots = (level: number): number => (level >= 18 ? 3 : level >= 11 ? 2 : level >= 5 ? 1 : 0);

export const weaponRunesFor = (level: number, { weapon, offhand }: Loadout): Rune[] => WEAPON_RUNES.filter(r => r.level <= level && (r.fits(weapon) || (offhand !== null && !offhand.plain && r.fits(offhand))));
export const armorRunesFor = (level: number, armor: Armor): ArmorRune[] => ARMOR_RUNES.filter(r => r.level <= level && r.fits(armor));

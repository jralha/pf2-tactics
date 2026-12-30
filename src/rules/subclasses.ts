/** A choice made at level 1 that changes a class's gear, features and available feats. */
export interface Subclass { name: string; text: string }

/** The weapon a hero fights with. */
export interface Weapon {
  name: string; sides: number;
  /** Melee reach in feet. */
  reach: number;
  /** Range increment in feet, or 0 for a melee weapon. */
  rangeIncrement: number;
  /** Carries a steel shield in the other hand. */
  shield: boolean;
}

export const HARMFUL = '(harmful font)';

/** Subclasses from Player Core pg. 112 and Impossible Magic pg. 14. The first is the default. */
export const SUBCLASSES: Record<string, Subclass[]> = {
  Cleric: [
    { name: 'Cloistered Cleric', text: 'Unarmored spellcaster whose spells improve sooner. Divine font grants extra Heals.' },
    { name: 'Warpriest', text: 'Medium armor, a mace and a shield. Better Fortitude and weapon training, slower spell training.' },
    { name: `Cloistered Cleric ${HARMFUL}`, text: 'As a cloistered cleric, but the font grants extra Harms instead of Heals.' },
    { name: `Warpriest ${HARMFUL}`, text: 'As a warpriest, but the font grants extra Harms instead of Heals.' },
  ],
  Magus: [
    { name: 'Laughing Shadow', text: 'Longsword and a free hand. Arcane Cascade makes you faster and hits off-guard foes harder. Dimensional Assault teleports you into a Strike.' },
    { name: 'Inexorable Iron', text: 'Greatsword. Arcane Cascade grants temporary Hit Points every turn. Thunderous Strike adds a sonic cone.' },
    { name: 'Sparkling Targe', text: 'Longsword and shield. In Arcane Cascade your raised shield helps against magic. Shielding Strike raises it as you attack.' },
    { name: 'Starlit Span', text: 'Shortbow. Spellstrike from up to 60 feet away. Shooting Star cuts through cover.' },
    { name: 'Twisting Tree', text: 'A two-handed staff with 10-foot reach. Spinning Staff strikes two foes.' },
    { name: 'Twofold Tine', text: 'Longsword and shortsword. In Arcane Cascade, striking with one empowers the other. Force Fling throws a Strike 15 feet.' },
  ],
};

const melee = (name: string, sides: number, reach = 5, shield = false): Weapon => ({ name, sides, reach, rangeIncrement: 0, shield });

const WEAPONS: Record<string, Weapon> = {
  Guardian: melee('Longsword', 8, 5, true),
  Investigator: melee('Rapier', 6),
  Cleric: melee('Mace', 6),
  Wizard: melee('Staff', 6),
  Warpriest: melee('Mace', 6, 5, true),
  'Laughing Shadow': melee('Longsword', 8),
  'Inexorable Iron': melee('Greatsword', 12),
  'Sparkling Targe': melee('Longsword', 8, 5, true),
  'Starlit Span': { name: 'Shortbow', sides: 6, reach: 5, rangeIncrement: 60, shield: false },
  'Twisting Tree': melee('Staff', 8, 10),
  'Twofold Tine': melee('Longsword', 8),
};

export const defaultSubclass = (className: string): string => SUBCLASSES[className]?.[0].name ?? '';

/** The part of a subclass that decides statistics and gear, without the font. */
export const baseSubclass = (subclass: string): string => subclass.replace(` ${HARMFUL}`, '');

export const weaponFor = (className: string, subclass: string): Weapon => WEAPONS[baseSubclass(subclass)] ?? WEAPONS[className];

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
  hands: 1 | 2;
  /** Weapon group, which decides the critical specialization effect. */
  group: 'sword' | 'knife' | 'club' | 'bow' | 'polearm' | 'spear';
  agile: boolean; finesse: boolean;
  /** Sides of the deadly die, or 0. */
  deadly: number;
  /** Can be used to Trip or Shove. */
  trip: boolean; shove: boolean;
}

export const HARMFUL = '(harmful font)';

/**
 * Subclasses from Player Core pg. 112, 124 and 166, and Impossible Magic pg. 14. The first is the default.
 * A Fighter has no subclass, so the list offers weapon styles instead.
 */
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
  Fighter: [
    { name: 'Sword and shield', text: 'Longsword and steel shield. Raise the shield for +2 AC and block blows with it.' },
    { name: 'Greatsword', text: 'A two-handed blade with the biggest damage die. Suits Vicious Swing and Slam Down.' },
    { name: 'Twin blades', text: 'Longsword and shortsword. Suits Double Slice and Twin Parry.' },
    { name: 'Free hand', text: 'Longsword and an empty hand, for grabbing, tripping and parrying.' },
    { name: 'Polearm', text: 'A guisarme with 10-foot reach that can trip. Reactive Strikes cover more ground.' },
    { name: 'Archer', text: 'Composite shortbow with a 60-foot range increment. Dexterity comes first.' },
  ],
  Rogue: [
    { name: 'Thief', text: 'Two shortswords. Adds Dexterity to damage with finesse weapons.' },
    { name: 'Scoundrel', text: 'Rapier and dagger. A Feint leaves the foe off-guard until the end of your next turn, and you can Step afterwards.' },
    { name: 'Ruffian', text: 'A mace, a free hand and medium armor. Strength comes first, and any simple weapon can sneak attack.' },
    { name: 'Mastermind', text: 'Shortbow. A successful Recall Knowledge leaves the foe off-guard to you.' },
  ],
  Druid: [
    { name: 'Storm', text: 'Tempest Surge batters one foe with lightning. Starts with Storm Born.' },
    { name: 'Untamed', text: 'Untamed Form turns you into a beast. Untamed Shift grows claws. Starts with both order spells and 2 Focus Points.' },
    { name: 'Leaf', text: 'Cornucopia grows healing fruit. Starts with a leshy familiar, which restores a Focus Point.' },
    { name: 'Flame', text: 'Wildfire sets the ground alight. Starts with Fire Lung.' },
    { name: 'Stone', text: 'Crushing Ground traps and batters one foe. Starts with Steadying Stone.' },
    { name: 'Wave', text: 'Rising Surf carries you 35 feet over rough ground. Starts with Shore Step.' },
  ],
};

const arm = (name: string, sides: number, group: Weapon['group'], more: Partial<Weapon> = {}): Weapon =>
  ({ name, sides, group, reach: 5, rangeIncrement: 0, shield: false, hands: 1, agile: false, finesse: false, deadly: 0, trip: false, shove: false, ...more });
const longsword = arm('Longsword', 8, 'sword'), shieldedSword = arm('Longsword', 8, 'sword', { shield: true });
const greatsword = arm('Greatsword', 12, 'sword', { hands: 2 });
const shortsword = arm('Shortsword', 6, 'sword', { agile: true, finesse: true });
const rapier = arm('Rapier', 6, 'sword', { finesse: true, deadly: 8 });
const dagger = arm('Dagger', 4, 'knife', { agile: true, finesse: true });

const WEAPONS: Record<string, Weapon> = {
  Guardian: shieldedSword,
  Investigator: rapier,
  Cleric: arm('Mace', 6, 'club', { shove: true }),
  Wizard: arm('Staff', 8, 'club', { hands: 2 }),
  Warpriest: arm('Mace', 6, 'club', { shield: true, shove: true }),
  'Laughing Shadow': longsword,
  'Inexorable Iron': greatsword,
  'Sparkling Targe': shieldedSword,
  // The Magus rules add this bow's deadly die themselves.
  'Starlit Span': arm('Shortbow', 6, 'bow', { rangeIncrement: 60, hands: 2 }),
  'Twisting Tree': arm('Staff', 8, 'club', { reach: 10, hands: 2 }),
  'Twofold Tine': longsword,
  'Sword and shield': shieldedSword,
  Greatsword: greatsword,
  'Twin blades': longsword,
  'Free hand': longsword,
  Archer: arm('Composite shortbow', 6, 'bow', { rangeIncrement: 60, hands: 2, deadly: 10 }),
  Polearm: arm('Guisarme', 10, 'polearm', { reach: 10, hands: 2, trip: true }),
  Thief: shortsword,
  Scoundrel: rapier,
  Ruffian: arm('Mace', 6, 'club', { shove: true }),
  Mastermind: arm('Shortbow', 6, 'bow', { rangeIncrement: 60, hands: 2, deadly: 10 }),
  Druid: arm('Spear', 6, 'spear', { shield: true }),
};

const OFFHANDS: Record<string, Weapon> = { 'Twin blades': shortsword, Thief: shortsword, Scoundrel: dagger };
/** The weapon in a hero's other hand, or null. */
export const offhandFor = (subclass: string): Weapon | null => OFFHANDS[subclass] ?? null;

export const defaultSubclass = (className: string): string => SUBCLASSES[className]?.[0].name ?? '';

/** The part of a subclass that decides statistics and gear, without the font. */
export const baseSubclass = (subclass: string): string => subclass.replace(` ${HARMFUL}`, '');

export const weaponFor = (className: string, subclass: string): Weapon => WEAPONS[baseSubclass(subclass)] ?? WEAPONS[className];

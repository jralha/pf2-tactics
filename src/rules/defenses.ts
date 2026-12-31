export type DamageKind = 'Other' | 'Physical' | 'Fire' | 'Cold' | 'Bleed' | 'Poison' | 'Acid' | 'Electricity' | 'Sonic' | 'Mental' | 'Void' | 'Spirit' | 'Force';
export const DAMAGE_KINDS: DamageKind[] = ['Other', 'Physical', 'Fire', 'Cold', 'Bleed', 'Poison', 'Acid', 'Electricity', 'Sonic', 'Mental', 'Void', 'Spirit', 'Force'];

const IMMUNE = 'immune';
/** Immunity, weakness (positive) or resistance (negative) from each creature's stat block. */
const DEFENSES: Record<string, Partial<Record<DamageKind, number | typeof IMMUNE>>> = {
  'Frost Giant': { Cold: IMMUNE, Fire: 10 },
  'Winter Wolf': { Cold: IMMUNE, Fire: 5 },
  'Young Red Dragon': { Fire: IMMUNE, Cold: 10 },
  'Fire Giant': { Fire: IMMUNE, Cold: 10 },
  Salamander: { Fire: IMMUNE, Cold: 10, Poison: IMMUNE, Bleed: IMMUNE },
  Gargoyle: { Bleed: IMMUNE, Physical: -5 },
};

/** Creatures that cannot be paralyzed. */
const NEVER_PARALYZED = new Set(['Young Red Dragon', 'Wyvern', 'Salamander']);
export const canParalyze = (species: string): boolean => !NEVER_PARALYZED.has(species);

const HUGE = new Set(['Cloud Giant']);
const LARGE = new Set(['Owlbear', 'Minotaur', 'Ogre Warrior', 'Hill Giant', 'Frost Giant', 'Fire Giant', 'Stone Giant', 'Dire Wolf', 'Winter Wolf', 'Young Red Dragon', 'Wyvern']);
/** Size in steps above Medium. */
export const sizeOf = (species: string): number => (HUGE.has(species) ? 2 : LARGE.has(species) ? 1 : 0);
const ANIMALS = new Set(['Owlbear', 'Wolf', 'Dire Wolf']);
export const isAnimal = (species: string): boolean => ANIMALS.has(species);

/** Apply a creature's defenses to one damage component, after save and critical multipliers. */
export function resolveDefense(species: string, kind: DamageKind, damage: number): number {
  if (damage <= 0) return 0;
  const entry = DEFENSES[species]?.[kind];
  if (entry === undefined) return damage;
  return entry === IMMUNE ? 0 : Math.max(0, damage + entry);
}

/** The damage category of a spell. */
export function spellKind(spell: string): DamageKind {
  switch (spell) {
    case 'Blazing Bolt': case 'Fireball': case 'Breathe Fire': case 'Ignition': return 'Fire';
    case 'Cone of Cold': case 'Frostbite': return 'Cold';
    case 'Hydraulic Push': case 'Impaling Spike': case 'Weapon Storm': return 'Physical';
    default: return 'Other';
  }
}

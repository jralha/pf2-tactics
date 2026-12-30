export type DamageKind = 'Other' | 'Physical' | 'Fire' | 'Cold' | 'Bleed' | 'Poison';
export const DAMAGE_KINDS: DamageKind[] = ['Other', 'Physical', 'Fire', 'Cold', 'Bleed', 'Poison'];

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

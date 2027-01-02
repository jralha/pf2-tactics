/** Impulses a Kineticist keeps up between battles, because each lasts ten minutes. Rage of Elements pg. 25 to 34. */
export const READY_ARMORS = ['Armor in Earth', 'Metal Carapace', 'Hardwood Armor'] as const;
export const READY_BUFFS = ['Cyclonic Ascent', 'Spike Skin'] as const;

/** What a Kineticist chose to have up when a battle starts. Anything left out follows the default: everything they know. */
export interface Ready {
  aura?: boolean;
  /** The conjured armor, or an empty string for none. Only one can be worn. */
  armor?: string;
  /** Other impulses that stay down. */
  down?: string[];
}

/** The conjured armors and other lasting impulses a hero knows. */
export const readyChoices = (className: string, feats: readonly string[]): { armors: string[]; buffs: string[] } =>
  className === 'Kineticist' ? { armors: READY_ARMORS.filter(n => feats.includes(n)), buffs: READY_BUFFS.filter(n => feats.includes(n)) } : { armors: [], buffs: [] };

/** What is up when a battle starts. */
export function readied(className: string, feats: readonly string[], ready: Ready = {}): { aura: boolean; armor: string; buffs: string[] } {
  const { armors, buffs } = readyChoices(className, feats);
  return {
    aura: className === 'Kineticist' && ready.aura !== false,
    armor: ready.armor === '' ? '' : armors.find(n => n === ready.armor) ?? armors[0] ?? '',
    buffs: buffs.filter(n => !ready.down?.includes(n)),
  };
}

/** The part of a player's choices that fits the impulses a hero knows, and what was wrong with the rest. */
export function fitReady(className: string, feats: readonly string[], ready: Ready): { kept: Ready; errors: string[] } {
  const { armors, buffs } = readyChoices(className, feats), errors: string[] = [], kept: Ready = {};
  if (className !== 'Kineticist') return { kept, errors: [`A ${className} has no impulses to start with.`] };
  if (ready.aura !== undefined) kept.aura = ready.aura;
  if (ready.armor !== undefined) { if (ready.armor === '' || armors.includes(ready.armor)) kept.armor = ready.armor; else errors.push(`You do not know ${ready.armor}.`); }
  if (ready.down) kept.down = ready.down.filter(n => { const known = buffs.includes(n); if (!known) errors.push(`You do not know ${n}.`); return known; });
  return { kept, errors };
}

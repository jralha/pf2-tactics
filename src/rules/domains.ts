/** A deity's domain: a theme with two focus spells that Clerics and Champions can learn. */
export interface Domain { name: string; initial: string; advanced: string; text: string }

/** The domains in the game. Player Core pg. 39, and Lost Omens Divine Mysteries for cold, time and toil. */
export const DOMAINS: readonly Domain[] = [
  { name: 'Healing', initial: "Healer's Blessing", advanced: 'Rebuke Death', text: 'Healer’s Blessing makes healing spells restore more. Later, Rebuke Death heals up to three allies.' },
  { name: 'Cold', initial: 'Winter Bolt', advanced: 'Diamond Dust', text: 'Winter Bolt sticks in a foe and bursts a turn later. Later, Diamond Dust freezes everyone near you.' },
  { name: 'Destruction', initial: 'Cry of Destruction', advanced: 'Destructive Aura', text: 'Cry of Destruction blasts a cone, harder after you hurt a foe. Later, Destructive Aura weakens resistances.' },
  { name: 'Fire', initial: 'Fire Ray', advanced: 'Flame Barrier', text: 'Fire Ray burns a foe and the ground under it. Later, Flame Barrier deflects fire as a reaction.' },
  { name: 'Might', initial: 'Athletic Rush', advanced: 'Enduring Might', text: 'Athletic Rush is a fast Stride that also helps your maneuvers. Later, Enduring Might resists the damage of a blow, as a reaction.' },
  { name: 'Sun', initial: 'Dazzling Flash', advanced: 'Vital Luminance', text: 'Dazzling Flash blinds and dazzles a cone. Later, Vital Luminance stores light that heals when you let it go.' },
  { name: 'Time', initial: 'Delay Consequence', advanced: 'Stasis', text: 'Delay Consequence puts off a hit for a round, as a reaction. Later, Stasis takes a foe out of time.' },
  { name: 'Toil', initial: 'Practice Makes Perfect', advanced: 'Tireless Worker', text: 'Practice Makes Perfect can save a failed skill check, as a reaction. Later, Tireless Worker suppresses a weakening condition.' },
];

/** The feats that teach a domain's first spell, and the ones that teach its second. */
export const initialFeats = (domain: string): string[] => [`Domain Initiate (${domain})`, `Deity's Domain (${domain})`];
export const advancedFeats = (domain: string): string[] => [`Advanced Domain (${domain})`, `Advanced Deity's Domain (${domain})`];

/** Until other domains arrived, these feats had no domain in their names and always meant healing. */
const UNNAMED = /^(Domain Initiate|Advanced Domain|Deity's Domain|Advanced Deity's Domain)$/;
export const nameDomain = (feat: string): string => (UNNAMED.test(feat) ? `${feat} (${DOMAINS[0].name})` : feat);

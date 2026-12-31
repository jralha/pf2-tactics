/** An apparition an Animist attunes to: the Lores it knows, the spells it teaches and the vessel spell it grants as the primary one. */
export interface Apparition {
  name: string; lores: [string, string]; vessel: string;
  /** A cantrip, then a spell of each rank from 1 to 5. */
  spells: [string, string, string, string, string, string];
  text: string;
}

/** Apparitions from War of Immortals pg. 16. The ones from adventures are left out. */
export const APPARITIONS: Apparition[] = [
  { name: 'Steward of Stone and Fire', lores: ['Mountain', 'Volcano'], vessel: 'Earth’s Bile', spells: ['Ignition', 'Interposing Earth', 'Exploding Earth', 'Fireball', 'Wall of Fire', 'Wall of Stone'],
    text: 'Lava and falling rock. Earth’s Bile burns a new spot every turn.' },
  { name: 'Witness to Ancient Battles', lores: ['Battlegrounds', 'Heraldry'], vessel: 'Embodiment of Battle', spells: ['Shield', 'Sure Strike', 'Enlarge', 'Ghostly Weapon', 'Weapon Storm', 'Invoke Spirits'],
    text: 'A dead warrior’s skill. Embodiment of Battle sharpens your Strikes and gives you Reactive Strike.' },
  { name: 'Custodian of Groves and Gardens', lores: ['Farming', 'Herbalism'], vessel: 'Garden of Healing', spells: ['Tangle Vine', 'Protector Tree', 'Gentle Breeze', 'Safe Passage', 'Peaceful Bubble', 'Truespeech'],
    text: 'Growth and rest. Garden of Healing mends everyone near you, foes too.' },
  { name: 'Vanguard of Roaring Waters', lores: ['Mountain', 'River'], vessel: 'River Carving Mountains', spells: ['Rousing Splash', 'Hydraulic Push', 'Mist', 'Crashing Wave', 'Hydraulic Torrent', 'Control Water'],
    text: 'A river in flood. River Carving Mountains carries you along and leaves a torrent behind you.' },
  { name: 'Lurker in Devouring Dark', lores: ['Ocean', 'Sailing'], vessel: 'Devouring Dark Form', spells: ['Caustic Blast', 'Grim Tendrils', 'Acid Grip', 'Aqueous Orb', 'Grasp of the Deep', 'Wall of Ice'],
    text: 'Something from the deep. Devouring Dark Form gives you tentacles that seize, and from level 9 the shape of a wave.' },
  { name: 'Stalker in Darkened Boughs', lores: ['Forest', 'Hunting'], vessel: 'Darkened Forest Form', spells: ['Gouging Claw', 'Runic Body', 'Vomit Swarm', 'Wall of Thorns', 'Bestial Curse', 'Moon Frenzy'],
    text: 'A predator among trees. Darkened Forest Form turns you into beasts from level 3, and elementals from level 9.' },
  { name: 'Reveler in Lost Glee', lores: ['Circus', 'Fortune-Telling'], vessel: 'Trickster’s Mirrors', spells: ['Prestidigitation', 'Dizzying Colors', 'Laughing Fit', 'Hypnotize', 'Confusion', 'Illusory Scene'],
    text: 'A carnival that never ended. Trickster’s Mirrors make foes strike your reflection.' },
  { name: 'Impostor in Hidden Places', lores: ['Fortune-Telling', 'Underworld'], vessel: 'Discomfiting Whisper', spells: ['Telekinetic Hand', 'Ill Omen', 'Invisibility', 'Veil of Privacy', 'Liminal Doorway', 'Strange Geometry'],
    text: 'A voice behind the wall. Discomfiting Whisper spoils the first attack of creatures beside you.' },
  { name: 'Monarch of the Fey Courts', lores: ['Art', 'Fey'], vessel: 'Nymph’s Grace', spells: ['Tangle Vine', 'Charm', 'Create Food', 'Enthrall', 'Suggestion', 'Hallucination'],
    text: 'Beauty that bewilders. Nymph’s Grace confuses foes that come near you.' },
  { name: 'Echo of Lost Moments', lores: ['Fortune-Telling', 'Genealogy'], vessel: 'Store Time', spells: ['Figment', 'Déjà Vu', 'Dispel Magic', 'Curse of Lost Time', 'Vision of Death', 'Illusory Scene'],
    text: 'A memory out of its place. Store Time saves up one more reaction for your Animist reactions.' },
  { name: 'Crafter in the Vault', lores: ['Architecture', 'Engineering'], vessel: 'Traveling Workshop', spells: ['Sigil', 'Mending', 'Knock', 'Ghostly Weapon', 'Creation', 'Impaling Spike'],
    text: 'A builder’s patience. Traveling Workshop and most of its spells have no use in a battle.' },
];

/** Spells and vessel spells that change nothing in a single battle here, and why. The Animist knows them, but they are not offered. */
export const QUIET_SPELLS: Record<string, string> = {
  Sigil: 'it marks an object', Mending: 'it takes ten minutes', Knock: 'nothing here is locked', Creation: 'it takes a minute', 'Create Food': 'it takes an hour', Prestidigitation: 'it only does small tricks',
  Figment: 'its illusions are too simple to fool a foe for long', 'Telekinetic Hand': 'there is nothing to carry', Truespeech: 'nobody here stops to talk', 'Peaceful Bubble': 'it takes ten minutes', 'Liminal Doorway': 'it takes ten minutes', 'Illusory Scene': 'it takes ten minutes',
  'Control Water': 'no foe here is made of water', 'Veil of Privacy': 'nobody here uses divination', 'Traveling Workshop': 'it gives tools for a craft', 'Ghostly Weapon': 'no foe here is incorporeal', 'Gentle Breeze': 'it helps against diseases and with Medicine outside a fight', 'Safe Passage': 'the battlefields have no traps',
  'Dispel Magic': 'foes have no lasting spells', 'Déjà Vu': 'it makes a foe repeat its turn, which the enemies here mostly do anyway', Enthrall: 'it breaks as soon as a fight goes on', Suggestion: 'a foe in the heat of battle has no reasonable course to follow', Hallucination: 'what a foe sees wrongly is up to a Game Master',
};

/** The shapes of Animal Form, Aerial Form and Elemental Form offered here. */
export const ANIMAL_SHAPES = ['Bear', 'Wolf', 'Cat', 'Bull', 'Ape', 'Snake'], AERIAL_SHAPES = ['Bat', 'Eagle'], ELEMENTAL_SHAPES = ['Earth Elemental', 'Fire Elemental', 'Water Elemental', 'Air Elemental'];

export const apparitionNamed = (name: string): Apparition | undefined => APPARITIONS.find(a => a.name === name);

/** The keys of an Animist's apparition choices. The first is the primary one. */
export const APPARITION_KEYS = ['apparition1', 'apparition2', 'apparition3'] as const;
/** What a player reads when choosing an apparition. */
export function apparitionText({ text, spells, vessel, lores }: Apparition): string {
  const idle = [...spells, vessel].filter(s => s in QUIET_SPELLS);
  return `${text} Teaches ${spells.join(', ')}. Knows ${lores.join(' and ')} Lore.${idle.length > 0 ? ` No use in a battle here: ${idle.join(', ')}.` : ''}`;
}

/** The level at which each apparition comes. */
const ATTUNED_AT = [1, 1, 7];
/** The apparitions a build attunes to by a level. One that is missing, unknown or named twice gives way to the next free one. */
export function attunedIn(choices: Readonly<Record<string, string>>, level: number): Apparition[] {
  const keys = APPARITION_KEYS.filter((_, i) => ATTUNED_AT[i] <= level), list: (Apparition | undefined)[] = [];
  for (const key of keys) { const pick = apparitionNamed(choices[key] ?? ''); list.push(pick && !list.includes(pick) ? pick : undefined); }
  return list.map((pick, i) => (list[i] = pick ?? APPARITIONS.find(a => !list.includes(a))!));
}

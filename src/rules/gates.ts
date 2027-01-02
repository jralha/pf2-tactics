import type { Subclass } from './subclasses';

/** The elements a Kineticist can channel. */
export const ELEMENTS = ['Air', 'Earth', 'Fire', 'Metal', 'Water', 'Wood'] as const;
export type KineticElement = (typeof ELEMENTS)[number];

const isElement = (word: string): word is KineticElement => (ELEMENTS as readonly string[]).includes(word);

const FLAVOUR: Record<KineticElement, string> = {
  Air: 'Reach 60 feet with wind and lightning, and stay on the move.', Earth: 'Heavy stone, tremors and a stronger defense.', Fire: 'The most damage, with burning areas and bigger dice.',
  Metal: 'Shards, armor that bites back and strong defenses.', Water: 'Waves that push foes, cold, and some healing.', Wood: 'Healing, temporary Hit Points and thorns.',
};

/** Kinetic gates, from Rage of Elements pg. 13: a single element, or two. */
export const GATES: Subclass[] = [
  ...ELEMENTS.map(element => ({ name: element, text: `Single gate. ${FLAVOUR[element]} Starts with two ${element.toLowerCase()} impulses and the ${element.toLowerCase()} impulse junction.` })),
  ...ELEMENTS.flatMap((first, i) => ELEMENTS.slice(i + 1).map(second => ({ name: `${first} and ${second}`, text: `Dual gate. One impulse from each element to start with, and impulses that mix both later. No impulse junction.` }))),
];

export const JUNCTIONS = ['Impulse', 'Critical Blast', 'Resistance', 'Aura', 'Skill'] as const;
export type Junction = (typeof JUNCTIONS)[number];

const gateOf = (subclass: string): KineticElement[] => subclass.split(' and ').filter(isElement);
const forkOf = (name: string): string | undefined => name.match(/^Fork the Path \((.+)\)$/)?.[1];
const junctionOf = (name: string): RegExpMatchArray | null => name.match(/^Expand the Portal \((\w+) (.+)\)$/);
const isThreshold = (name: string): boolean => /^(Fork the Path|Expand the Portal) \(/.test(name);

/** Every element a Kineticist channels, from the gate and Fork the Path. */
export const channeled = (subclass: string, feats: readonly string[]): KineticElement[] =>
  [...new Set([...gateOf(subclass), ...feats.map(name => forkOf(name) ?? '').filter(isElement)])];

/** Whether a Kineticist has a gate junction. A single gate starts with its impulse junction. */
export const joined = (subclass: string, feats: readonly string[], element: KineticElement, junction: Junction): boolean =>
  (junction === 'Impulse' && subclass === element) || feats.includes(`Expand the Portal (${element} ${junction})`);

/** Features that impulses and class feats ask for. */
export function gateFeatures(subclass: string, feats: readonly string[]): string[] {
  const elements = channeled(subclass, feats);
  return [...elements.map(element => `${element} element`), elements.length === 1 ? 'Exactly one element' : 'Two or more elements'];
}

/** The levels at which a Kineticist gains a feat: two impulses from the gate, class feats, and a choice and an impulse at each threshold. */
export const KINETICIST_SLOTS = [1, 1, 1, 2, 4, 5, 5, 6, 8, 9, 9, 10];
const CLASS_SLOTS = [1, 2, 4, 6, 8, 10], THRESHOLDS = [5, 9];

interface Pick { name: string; level: number; traits: string[] }
/** One place for a feat. */
export interface FeatSlot {
  /** Names the slot for good, whatever fills it. */
  key: string; level: number; label: string;
  /** Whether it is made for this kind of feat. */
  takes: (feat: Pick) => boolean;
  /** Whether it can hold this feat beside the others. */
  fits: (feat: Pick) => boolean;
}

/** A Kineticist's slots in order of level, given the feats chosen so far. Each only holds some kinds of feat. */
export function gateSlots(level: number, subclass: string, names: readonly string[], /** Slots for class feats from Natural Ambition. */ extra: number, impulses: readonly Pick[]): FeatSlot[] {
  // The first threshold choice belongs to level 5 and the next to level 9.
  const gate = gateOf(subclass), choices = names.filter(isThreshold);
  const elementsAt = (at: number) => [...gate, ...choices.filter((_, i) => (THRESHOLDS[i] ?? 99) <= at).map(name => forkOf(name) ?? '').filter(isElement)];
  const elementsOf = (feat: Pick) => feat.traits.filter(isElement);
  const isImpulse = (feat: Pick) => feat.traits.includes('Impulse');
  const ready = (feat: Pick, at: number) => feat.level <= at && elementsOf(feat).every(element => elementsAt(at).includes(element));
  const same = (test: FeatSlot['fits']) => ({ takes: test, fits: test });
  const ordinary = (key: string, label: string, at: number): FeatSlot => ({ key, level: at, label, takes: f => !isThreshold(f.name) && f.level <= at, fits: f => !isThreshold(f.name) && ready(f, at) });
  return [
    ...(gate.length === 1 ? [gate[0], gate[0]] : gate).map((element, i): FeatSlot => ({ key: `gate-${i + 1}`, level: 1, label: `${element} impulse`, ...same(f => isImpulse(f) && f.level === 1 && elementsOf(f).join() === element) })),
    ...Array.from({ length: extra }, (_, i) => ordinary(`ambition-${i + 1}`, 'Natural Ambition', 1)),
    ...CLASS_SLOTS.map(at => ordinary(`class-${at}`, 'Class feat', at)),
    ...THRESHOLDS.flatMap((at, i): FeatSlot[] => {
      const fork = forkOf(choices[i] ?? '');
      const spent = !impulses.some(f => ready(f, at) && !names.includes(f.name));
      return [
        { key: `threshold-${at}`, level: at, label: 'Gate’s threshold', takes: f => isThreshold(f.name), fits: f => f.name === choices[i] },
        // Forking the path grants an impulse of the new element alone.
        fork ? { key: `impulse-${at}`, level: at, label: `${fork} impulse`, ...same(f => isImpulse(f) && f.level <= at && elementsOf(f).join() === fork) }
          : { key: `impulse-${at}`, level: at, label: 'Impulse', takes: f => f.level <= at && !isThreshold(f.name) && (isImpulse(f) || spent), fits: f => ready(f, at) && !isThreshold(f.name) && (isImpulse(f) || spent) },
      ];
    }),
  ].filter(slot => slot.level <= level).sort((a, b) => a.level - b.level);
}

/** Put feats in slots that can hold them, moving earlier ones along when a later feat needs their place. `home` names a feat's own slot, which it gets when it can. Returns the feats without a place. */
export function seatFeats<T extends Pick>(slots: readonly FeatSlot[], feats: readonly T[], home: (feat: T) => string | undefined = () => undefined, /** A feat that must have its own slot. */ fixed?: string): { held: Map<FeatSlot, T>; left: T[] } {
  const held = new Map<FeatSlot, T>(), late: T[] = [];
  for (const feat of feats) {
    const slot = slots.find(s => s.key === home(feat) && s.fits(feat) && !held.has(s));
    if (slot) held.set(slot, feat); else late.push(feat);
  }
  const seat = (feat: T, tried: Set<FeatSlot>): boolean => {
    const open = feat.name === fixed ? [] : slots.filter(s => !tried.has(s) && s.fits(feat) && (!fixed || held.get(s)?.name !== fixed)), free = open.find(s => !held.has(s));
    if (free) { held.set(free, feat); return true; }
    return open.some(slot => {
      if (tried.has(slot)) return false;
      tried.add(slot);
      if (!seat(held.get(slot)!, tried)) return false;
      held.set(slot, feat);
      return true;
    });
  };
  return { held, left: late.filter(feat => !seat(feat, new Set())) };
}

/** Problems with how a Kineticist's feats fill the slots. */
export function gateErrors(level: number, subclass: string, feats: readonly Pick[], extra: number, impulses: readonly Pick[]): string[] {
  const errors: string[] = [], names = feats.map(f => f.name), gate = gateOf(subclass);
  const choices = names.filter(isThreshold), known = [...gate];
  choices.forEach(name => {
    const fork = forkOf(name), junction = junctionOf(name);
    if (fork && known.includes(fork as KineticElement)) errors.push(`${name}: you already channel ${fork.toLowerCase()}.`);
    if (junction && !known.includes(junction[1] as KineticElement)) errors.push(`${name}: you don't channel ${junction[1].toLowerCase()} yet.`);
    if (junction?.[2] === 'Impulse' && junction[1] === subclass) errors.push(`${name}: your gate has this junction already.`);
    if (fork) known.push(fork as KineticElement);
  });
  if (errors.length > 0) return errors;

  const slots = gateSlots(level, subclass, names, extra, impulses), [feat] = seatFeats(slots, feats).left;
  if (feat) {
    if (feats.length > slots.length) errors.push(`No class feat slot is left for ${feat.name}.`);
    else if (isThreshold(feat.name) || choices.some(forkOf)) errors.push(`${feat.name}: a threshold choice only fits at levels 5 and 9, and Fork the Path also needs its impulse slot for an impulse of the new element.`);
    else errors.push(`${feat.name}: the open slots only hold ${choices.length < THRESHOLDS.filter(at => at <= level).length ? 'an impulse or a threshold choice' : 'an impulse'}.`);
  }
  return errors;
}

// --- Suggested builds ---------------------------------------------------------------------------

const expand = (element: KineticElement, junction: Junction): string => `Expand the Portal (${element} ${junction})`;

/** Each list fills the slots in order: two gate impulses, three class feats, a threshold choice and its impulse, two class feats, the second threshold and one last class feat. */
const SINGLE_BUILDS: Record<KineticElement, string[]> = {
  Air: ['Aerial Boomerang', 'Four Winds', 'Versatile Blasts', 'Weapon Infusion', 'Lightning Dash', expand('Air', 'Critical Blast'), 'Air Shroud', 'Flinging Updraft', 'Storm Spiral', expand('Air', 'Aura'), 'Cyclonic Ascent', 'Chain Infusion'],
  Earth: ['Tremor', 'Armor in Earth', 'Versatile Blasts', 'Weapon Infusion', 'Calcifying Sand', expand('Earth', 'Critical Blast'), 'Stepping Stones', 'Weight of Stone', 'Spike Skin', expand('Earth', 'Aura'), 'Sand Snatcher', 'Elemental Transformation'],
  Fire: ['Flying Flame', 'Burning Jet', 'Scorching Column', 'Weapon Infusion', 'Blazing Wave', expand('Fire', 'Aura'), 'Thermal Nimbus', 'Crawling Fire', 'Solar Detonation', expand('Fire', 'Critical Blast'), 'Kindle Inner Flames', 'Aura Shaping'],
  Metal: ['Shard Strike', 'Metal Carapace', 'Magnetic Pinions', 'Versatile Blasts', 'Safe Elements', expand('Metal', 'Critical Blast'), 'Magnetic Field', 'Consume Power', 'Retch Rust', expand('Metal', 'Resistance'), 'Conductive Sphere', 'Chain Infusion'],
  Water: ['Tidal Hands', "Ocean's Balm", "Winter's Clutch", 'Deflecting Wave', 'Safe Elements', expand('Water', 'Critical Blast'), 'Winter Sleet', 'Torrent in the Blood', 'Call the Hurricane', expand('Water', 'Resistance'), 'Driving Rain', 'Aura Shaping'],
  Wood: ['Timber Sentinel', 'Hail of Splinters', 'Fresh Produce', 'Hardwood Armor', 'Safe Elements', expand('Wood', 'Critical Blast'), 'Ravel of Thorns', 'Dash of Herbs', 'Sanguivolent Roots', expand('Wood', 'Aura'), 'Drifting Pollen', 'Aura Shaping'],
};

/** Impulses for a dual gate: two of 1st level, then one for levels 4 or 5, 6, and 8 or 9. */
const PICKS: Record<KineticElement, [first: string, second: string, four: string, six: string, eight: string]> = {
  Air: ['Aerial Boomerang', 'Four Winds', 'Lightning Dash', 'Flinging Updraft', 'Storm Spiral'],
  Earth: ['Tremor', 'Armor in Earth', 'Calcifying Sand', 'Weight of Stone', 'Spike Skin'],
  Fire: ['Flying Flame', 'Burning Jet', 'Blazing Wave', 'Crawling Fire', 'Solar Detonation'],
  Metal: ['Shard Strike', 'Metal Carapace', 'Magnetic Pinions', 'Consume Power', 'Retch Rust'],
  Water: ['Tidal Hands', "Ocean's Balm", "Winter's Clutch", 'Torrent in the Blood', 'Call the Hurricane'],
  Wood: ['Hail of Splinters', 'Timber Sentinel', 'Tumbling Lumber', 'Dash of Herbs', 'Sanguivolent Roots'],
};
/** The impulse that mixes each pair of elements, and its level. */
export const COMPOSITES: Record<string, [name: string, level: number]> = {
  'Air and Earth': ['Desert Wind', 6], 'Air and Fire': ['Ash Strider', 6], 'Air and Metal': ['Lightning Rod', 6], 'Air and Water': ['Rising Hurricane', 6], 'Air and Wood': ['Tree of Duality', 6],
  'Earth and Fire': ['Lava Leap', 4], 'Earth and Metal': ['Whirling Grindstone', 4], 'Earth and Water': ['Roiling Mudslide', 6], 'Earth and Wood': ['Jagged Berms', 6], 'Fire and Metal': ['Molten Wire', 6],
  'Fire and Water': ['Steam Knight', 6], 'Fire and Wood': ['Living Bonfire', 4], 'Metal and Water': ['Rain of Rust', 4], 'Metal and Wood': ['Elemental Artillery', 6], 'Water and Wood': ['Ambush Bladderwort', 4],
};

/** A ready-made list of feats for every gate. */
export const GATE_BUILDS: Record<string, string[]> = Object.fromEntries(GATES.map(({ name }) => {
  const [a, b] = gateOf(name);
  if (!b) return [name, SINGLE_BUILDS[a]];
  const x = PICKS[a], y = PICKS[b], [mix, level] = COMPOSITES[name];
  return [name, [x[0], y[0], x[1], y[1], level === 4 ? mix : x[2], expand(a, 'Impulse'), y[2], level === 6 ? mix : x[3], x[4], expand(b, 'Critical Blast'), y[4], 'Two-Element Infusion']];
}));

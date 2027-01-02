import type { Attribute, Ranks, Skill } from './skills';
import { EXPERT, MASTER, TRAINED } from './skills';

/** A general, ancestry or skill feat. */
export interface OriginFeat {
  name: string; level: number; text: string; source: string;
  /** Feats, attributes and skills it needs. */
  needs?: { feat?: string; attribute?: [Attribute, number]; skill?: [Skill, number]; caster?: boolean; godless?: boolean };
  /** Can be taken more than once. */
  repeat?: boolean;
}

export const HERITAGES = [
  { name: 'Versatile Human', text: 'An extra general feat at level 1.', source: 'Player Core pg. 63' },
  { name: 'Skilled Human', text: 'Trained in one more skill of your choice. It becomes expert at level 5.', source: 'Player Core pg. 63' },
] as const;

const CANNY = 'You are an expert in it, if you were only trained. Changes nothing once your class makes you an expert.';
/** General feats that matter in a battle. */
export const GENERAL_FEATS: OriginFeat[] = [
  { name: 'Armor Proficiency', level: 1, source: 'Player Core pg. 252', text: 'Wear armor one step heavier than your class allows.' },
  { name: 'Canny Acumen (Fortitude)', level: 1, source: 'Player Core pg. 253', text: `Fortitude saves: ${CANNY}` },
  { name: 'Canny Acumen (Reflex)', level: 1, source: 'Player Core pg. 253', text: `Reflex saves: ${CANNY}` },
  { name: 'Canny Acumen (Will)', level: 1, source: 'Player Core pg. 253', text: `Will saves: ${CANNY}` },
  { name: 'Canny Acumen (Perception)', level: 1, source: 'Player Core pg. 253', text: `Perception: ${CANNY}` },
  { name: 'Diehard', level: 1, source: 'Player Core pg. 254', text: 'You die at dying 5 instead of dying 4.' },
  { name: 'Feather Step', level: 1, source: 'Player Core pg. 256', needs: { attribute: ['dex', 2] }, text: 'You can Step into difficult terrain.' },
  { name: 'Fleet', level: 1, source: 'Player Core pg. 256', text: 'Your Speed increases by 5 feet.' },
  { name: 'Incredible Initiative', level: 1, source: 'Player Core pg. 256', text: '+2 to initiative.' },
  { name: 'Shield Block', level: 1, source: 'Player Core pg. 262', text: 'Reaction: use your raised shield to reduce damage by its Hardness. Needs a shield.' },
  { name: 'Toughness', level: 1, source: 'Player Core pg. 263', text: 'More Hit Points, equal to your level. Recovery checks are 1 easier.' },
  { name: 'Weapon Proficiency', level: 1, source: 'Player Core pg. 265', text: 'You can use martial weapons.' },
  { name: 'Ancestral Paragon', level: 3, source: 'Player Core pg. 252', text: 'Gain a 1st-level ancestry feat.' },
  { name: 'Robust Health', level: 3, source: 'Player Core 2 pg. 233', text: 'Battle Medicine heals you for your level more, and works on you again after an hour.' },
  { name: 'Untrained Improvisation', level: 3, source: 'Player Core pg. 264', text: 'Add your level −2 to skills you are not trained in, then your level −1 at level 5 and your full level at level 7.' },
  { name: 'Numb to Death', level: 7, source: 'Player Core 2 pg. 232', needs: { feat: 'Diehard' }, text: 'Once a battle, when you are healed while dying you regain your level more Hit Points and are not wounded.' },
];

/** Human ancestry feats that matter in a battle. */
export const HUMAN_FEATS: OriginFeat[] = [
  { name: 'Adapted Cantrip', level: 1, source: 'Player Core pg. 63', needs: { caster: true }, text: 'One of your cantrips can come from any other tradition.' },
  { name: 'Cooperative Nature', level: 1, source: 'Player Core pg. 64', text: '+4 to your checks to Aid an ally.' },
  { name: 'General Training', level: 1, source: 'Player Core pg. 64', repeat: true, text: 'Gain a 1st-level general feat. You can take this more than once.' },
  { name: 'Natural Ambition', level: 1, source: 'Player Core pg. 64', text: 'Gain a 1st-level class feat.' },
  { name: 'Natural Skill', level: 1, source: 'Player Core pg. 64', text: 'Become trained in two more skills.' },
  { name: 'Clever Improviser', level: 5, source: 'Player Core pg. 64', text: 'Gain Untrained Improvisation. You can also use actions that need training with any skill.' },
  { name: 'Adaptive Adept', level: 5, source: 'Player Core pg. 64', needs: { feat: 'Adapted Cantrip' }, text: 'Another of your cantrips can come from the same tradition as your adapted one.' },
  { name: 'Incredible Improvisation', level: 9, source: 'Player Core pg. 65', text: 'Once a battle, +4 to a check with a skill you are not trained in. Used on the first one.' },
];

/** Skill feats that matter in a battle. Every hero has the ones they qualify for. */
export const SKILL_FEATS: OriginFeat[] = [
  { name: 'Assurance', level: 1, source: 'Player Core pg. 252', needs: { skill: ['Athletics', TRAINED] }, text: 'Use a fixed result of 10 plus proficiency for an Athletics maneuver, ignoring every penalty.' },
  { name: 'Battle Medicine', level: 1, source: 'Player Core pg. 253', needs: { skill: ['Medicine', TRAINED] }, text: 'One action: heal an adjacent ally or yourself with a Medicine check. Once a battle for each hero.' },
  { name: 'Bon Mot', level: 1, source: 'Player Core 2 pg. 228', needs: { skill: ['Diplomacy', TRAINED] }, text: 'One action: Diplomacy against a foe’s Will DC for −2 to its Perception and Will saves, or −3 on a critical success.' },
  { name: 'Dirty Trick', level: 1, source: 'Player Core 2 pg. 229', needs: { skill: ['Thievery', TRAINED] }, text: 'One action, with a free hand: Thievery against a foe’s Reflex DC to make it clumsy 1.' },
  { name: 'Intimidating Glare', level: 1, source: 'Player Core pg. 257', needs: { skill: ['Intimidation', TRAINED] }, text: 'Demoralize without a penalty against foes that do not share your language.' },
  { name: 'Titan Wrestler', level: 1, source: 'Player Core pg. 263', needs: { skill: ['Athletics', TRAINED] }, text: 'Use Athletics maneuvers on creatures up to two sizes larger than you.' },
  { name: 'Automatic Knowledge', level: 2, source: 'Player Core pg. 252', text: 'Once per round, Recall Knowledge for free with a fixed result, in a skill you are an expert in.' },
  { name: 'Distracting Performance', level: 2, source: 'Player Core 2 pg. 229', needs: { skill: ['Performance', EXPERT] }, text: 'One action: Create a Diversion with Performance, for an ally’s benefit.' },
  { name: 'Intimidating Prowess', level: 2, source: 'Player Core pg. 257', needs: { skill: ['Intimidation', EXPERT], attribute: ['str', 3] }, text: '+1 to Demoralize, or +2 for a master with Strength +5.' },
  { name: 'Nimble Crawl', level: 2, source: 'Player Core pg. 259', needs: { skill: ['Acrobatics', EXPERT] }, text: 'Crawl half your Speed, or your full Speed as a master.' },
  { name: 'Slippery Prey', level: 2, source: 'Player Core 2 pg. 234', text: 'Repeated attempts to Escape take a smaller penalty.' },
  { name: 'Tumbling Teamwork', level: 2, source: 'Player Core 2 pg. 234', needs: { skill: ['Acrobatics', EXPERT] }, text: 'After you Tumble Through a foe, an ally beside it can Step as a reaction.' },
  { name: 'Battle Cry', level: 7, source: 'Player Core pg. 252', needs: { skill: ['Intimidation', MASTER] }, text: 'Demoralize the nearest foe as the battle starts.' },
  { name: 'Disturbing Knowledge', level: 7, source: 'Player Core 2 pg. 229', needs: { skill: ['Occultism', MASTER] }, text: 'Two actions: Occultism against a foe’s Will DC to frighten it, and confuse it on a critical success.' },
  { name: 'Evangelize', level: 7, source: 'Player Core 2 pg. 230', needs: { skill: ['Diplomacy', MASTER] }, text: 'One action: Diplomacy against a foe’s Will DC to stupefy it for a round.' },
  { name: 'Kip Up', level: 7, source: 'Player Core pg. 257', needs: { skill: ['Acrobatics', MASTER] }, text: 'Stand up for free, without provoking reactions.' },
  { name: 'Swift Sneak', level: 7, source: 'Player Core pg. 263', needs: { skill: ['Stealth', MASTER] }, text: 'Move your full Speed when you Sneak, instead of half.' },
  { name: 'Terrified Retreat', level: 7, source: 'Player Core pg. 263', needs: { skill: ['Intimidation', MASTER] }, text: 'A lower-level foe you critically Demoralize flees for a round.' },
];

const KNOWLEDGE: Skill[] = ['Arcana', 'Nature', 'Occultism', 'Religion', 'Society'];

/** The skill feats a hero qualifies for. */
export function skillFeats(level: number, ranks: Ranks, attributes: Record<Attribute, number>): string[] {
  return SKILL_FEATS.filter(f => {
    if (level < f.level) return false;
    if (f.name === 'Automatic Knowledge') return KNOWLEDGE.some(s => (ranks[s] ?? 0) >= EXPERT);
    if (f.name === 'Slippery Prey') return (ranks.Athletics ?? 0) >= TRAINED || (ranks.Acrobatics ?? 0) >= TRAINED;
    const { skill, attribute } = f.needs ?? {};
    return (!skill || (ranks[skill[0]] ?? 0) >= skill[1]) && (!attribute || attributes[attribute[0]] >= attribute[1]);
  }).map(f => f.name);
}

/** Levels of the general feat slots. `extra` counts a Commander's Officer's Education. */
export const generalSlots = (level: number, heritage: string, ancestry: readonly string[], extra = 0): number[] =>
  [...Array.from({ length: extra }, () => level), ...(heritage === 'Versatile Human' ? [1] : []), ...ancestry.filter(n => n === 'General Training').map(() => 1), ...[3, 7].filter(at => at <= level)];
/** Levels of the ancestry feat slots. */
export const ancestrySlots = (level: number, general: readonly string[]): number[] => [1, ...(general.includes('Ancestral Paragon') ? [1] : []), ...[5, 9].filter(at => at <= level)].sort((a, b) => a - b);

/** Which feat sits in which slot, with an empty string for an open one. Low-level feats go in the lowest slots that hold them. */
export function placeOrigins(pool: OriginFeat[], names: readonly string[], slots: readonly number[]): string[] {
  const placed = slots.map(() => ''), levelOf = (name: string) => pool.find(f => f.name === name)?.level ?? 0;
  for (const name of [...names].sort((a, b) => levelOf(a) - levelOf(b))) {
    const slot = slots.findIndex((at, i) => !placed[i] && at >= levelOf(name));
    if (slot >= 0) placed[slot] = name;
  }
  return placed;
}

/** Keep the feats that fit their slots and prerequisites, in order, and say why the others do not. */
export function fitOrigins(pool: OriginFeat[], names: readonly string[], slots: number[], attributes: Record<Attribute, number>, ranks: Ranks, caster: boolean): { kept: string[]; errors: string[] } {
  const errors: string[] = [], kept: string[] = [], free = [...slots].sort((a, b) => a - b);
  // Place low-level feats first, so that they do not take a slot a higher one needs.
  const order = names.map((name, i) => ({ name, i, feat: pool.find(f => f.name === name) })).sort((a, b) => (a.feat?.level ?? 0) - (b.feat?.level ?? 0) || a.i - b.i);
  for (const { name, feat } of order) {
    const why = !feat ? `'${name}' is not a feat you can take.` : kept.includes(name) && !feat.repeat ? `${name} is already taken.` : unmetNeed(feat, kept, attributes, ranks, caster);
    const slot = why ? -1 : free.findIndex(at => at >= feat!.level);
    if (why) errors.push(why);
    else if (slot < 0) errors.push(`No slot is left for ${name}.`);
    else { free.splice(slot, 1); kept.push(name); }
  }
  return { kept: names.filter((n, i) => kept.includes(n) && (names.indexOf(n) === i || pool.find(f => f.name === n)?.repeat)).slice(0, kept.length), errors };
}

function unmetNeed({ name, needs }: OriginFeat, taken: readonly string[], attributes: Record<Attribute, number>, ranks: Ranks, caster: boolean): string | null {
  if (!needs) return null;
  if (needs.feat && !taken.includes(needs.feat)) return `${name} needs ${needs.feat}.`;
  if (needs.attribute && attributes[needs.attribute[0]] < needs.attribute[1]) return `${name} needs ${needs.attribute[0].toUpperCase()} +${needs.attribute[1]}.`;
  if (needs.skill && (ranks[needs.skill[0]] ?? 0) < needs.skill[1]) return `${name} needs training in ${needs.skill[0]}.`;
  if (needs.caster && !caster) return `${name} needs a class that prepares spells.`;
  return null;
}

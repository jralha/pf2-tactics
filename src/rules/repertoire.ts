import { ANIMAL_SHAPES } from './apparitions';
import type { Build } from './character';
import { slotList, slotsFor, spellNamed, spellsFor } from './spells';

// The Bard's spell repertoire, Player Core pg. 96. A Bard knows a few spells of each rank and casts any of them with any slot of that rank.
// A signature spell can be cast with slots of other ranks too.

export const isSpontaneous = (className: string): boolean => className === 'Bard';

/** The 1st-rank spell each muse teaches, on top of the ones a Bard chooses. */
const MUSE_SPELLS: Record<string, string> = {
  Maestro: 'Soothe', Warrior: 'Fear', Enigma: 'Sure Strike', Polymath: 'Phantasmal Minion', Trickster: 'Biting Words', Zoophonia: 'Summon Animal',
};
/** The spell a muse teaches, or an empty string for other classes. Two of them do nothing in battle, so the game leaves them out. */
export const museSpell = (className: string, subclass: string): string => (isSpontaneous(className) ? MUSE_SPELLS[subclass] ?? '' : '');

/** The choices that make up a repertoire. */
type Plan = Partial<Pick<Build, 'feats' | 'spells' | 'signatures' | 'studied'>>;

export const SIGNATURES_AT = 3, POLYMATH = 'Esoteric Polymath', FACELESS = 'Faceless Trickster';
/** Spells worth casting at many ranks, best first. */
const WORTHY = ['Soothe', 'Biting Words', 'Blistering Invective', 'Phantom Pain', 'Fear', 'Slow', 'Agonizing Despair', 'Vision of Death', 'Synaptic Pulse'];

/** The spells known at each rank, with the muse's own first. */
export function knownSpells(className: string, level: number, subclass: string, plan: Plan): Record<number, string[]> {
  const taught = museSpell(className, subclass);
  return Object.fromEntries(Object.entries(slotsFor(className, level, subclass)).map(([key, slots]) => {
    const rank = Number(key), list = slotList(className, rank, slots, plan.spells?.[rank], subclass);
    return [rank, rank === 1 && spellNamed(taught) ? [taught, ...list] : list];
  }));
}

/** The signature spell of each rank: the player's choice, or one that gains from higher slots. */
export function signaturesOf(className: string, level: number, subclass: string, plan: Plan): Record<number, string> {
  if (!isSpontaneous(className) || level < SIGNATURES_AT) return {};
  return Object.fromEntries(Object.entries(knownSpells(className, level, subclass, plan)).map(([rank, known]) => {
    const wanted = plan.signatures?.[rank];
    return [rank, wanted && known.includes(wanted) ? wanted : WORTHY.find(name => known.includes(name)) ?? known.find(name => spellNamed(name)!.heightenDice > 0) ?? known[0]];
  }));
}

/** Every spell a Bard can study for the day with Esoteric Polymath. */
export const studies = (className: string, level: number): string[] => spellsFor(className, Math.trunc((level + 1) / 2)).map(s => s.name).sort();

/** What is wrong with the signature and studied spells, and the ones that are fine. */
export function fitRepertoire(className: string, level: number, subclass: string, plan: Plan): { kept: Pick<Build, 'signatures' | 'studied'>; errors: string[] } {
  const kept: Pick<Build, 'signatures' | 'studied'> = {}, errors: string[] = [];
  if (plan.signatures) {
    const known = isSpontaneous(className) && level >= SIGNATURES_AT ? knownSpells(className, level, subclass, plan) : {};
    for (const [rank, name] of Object.entries(plan.signatures)) {
      if (known[Number(rank)]?.includes(name)) (kept.signatures ??= {})[rank] = name;
      else errors.push(`'${name}' cannot be the signature spell of rank ${rank}.`);
    }
  }
  if (plan.studied) {
    if (plan.feats?.includes(POLYMATH) && studies(className, level).includes(plan.studied)) kept.studied = plan.studied;
    else errors.push(`'${plan.studied}' cannot be studied for the day.`);
  }
  return { kept, errors };
}

/** Every spell a Bard can cast and the rank of slot it takes, each once. */
export function repertoire(className: string, level: number, subclass: string, plan: Plan): { name: string; rank: number }[] {
  const known = knownSpells(className, level, subclass, plan), ranks = Object.keys(known).map(Number), top = Math.max(...ranks);
  const pairs = new Map<string, { name: string; rank: number }>();
  const add = (name: string, rank: number) => { if (rank <= top) pairs.set(`${name} ${rank}`, { name, rank }); };
  /** A signature spell can be cast at every rank from its lowest. */
  const sign = (name: string) => { for (const rank of ranks) if (rank >= spellNamed(name)!.baseRank) add(name, rank); };
  for (const rank of ranks) for (const name of known[rank]) add(name, rank);
  Object.values(signaturesOf(className, level, subclass, plan)).forEach(sign);
  const { studied } = plan;
  if (studied && plan.feats?.includes(POLYMATH)) { if (ranks.some(rank => known[rank].includes(studied))) sign(studied); else add(studied, spellNamed(studied)!.baseRank); }
  if (plan.feats?.includes(FACELESS)) for (const shape of ANIMAL_SHAPES) sign(`Animal Form (${shape})`);
  return [...pairs.values()];
}
